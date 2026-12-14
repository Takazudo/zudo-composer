import { createHash, randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const writes = new Set(["composer_draft_open", "composer_draft_patch", "composer_draft_asset_upload"]);
const day = 86_400_000;
function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)).digest("hex");
}

// Host provides an isolated private directory, synchronous policy and validated JSON inputs.
// The transaction never calls a provider writer. A rejected proposal cannot advance its generation.
export function proposals(directory, binding, authorize, clock = Date.now) {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) || stat.uid !== process.getuid()) throw new Error("access_denied");
  const path = join(directory, "proposals.sqlite");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && (!file.isFile() || file.nlink !== 1)) throw new Error("access_denied");
  const db = new DatabaseSync(path, { timeout: 1000 });
  db.exec(`CREATE TABLE IF NOT EXISTS drafts (
    scope TEXT, id TEXT, policy TEXT, expires INTEGER, body TEXT, PRIMARY KEY(scope,id));
    CREATE TABLE IF NOT EXISTS receipts (
    scope TEXT, op TEXT, policy TEXT, expires INTEGER, digest TEXT, result TEXT, PRIMARY KEY(scope,op));`);
  const { principal, workspaceId, grantId } = binding;
  if (![principal, workspaceId, grantId, binding.permissionRevision].every(x => typeof x === "string" && x)) {
    db.close();
    throw new Error("access_denied");
  }
  const scope = fingerprint([principal, workspaceId, grantId]);
  const policy = fingerprint(binding);
  function check() {
    if (authorize() !== true) throw new Error("access_denied");
  }
  function transaction(action) {
    check();
    db.exec("BEGIN IMMEDIATE");
    try {
      const now = clock();
      const response = action(now);
      check();
      db.prepare("DELETE FROM drafts WHERE expires <= ? AND json_extract(body, '$.review.state') IS NOT 'pending'").run(now);
      db.prepare("DELETE FROM receipts WHERE expires <= ?").run(now);
      db.exec("COMMIT");
      return response;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  function lookup(key, now) {
    const row = db.prepare("SELECT * FROM receipts WHERE scope=? AND op=? AND expires>?").get(scope, key, now);
    if (row && row.policy !== policy) throw new Error("access_denied");
    return row;
  }
  function read(id, now, reconcile = false) {
    const row = db.prepare("SELECT * FROM drafts WHERE scope=? AND id=? AND policy=?").get(scope, id, policy);
    if (!row) throw new Error("not_found");
    const body = JSON.parse(row.body);
    if (now >= row.expires && !(reconcile && body.review?.state === "pending")) throw new Error("expired");
    return body;
  }
  function update(body) {
    db.prepare("UPDATE drafts SET body=? WHERE scope=? AND id=? AND policy=?")
      .run(JSON.stringify(body), scope, body.draftId, policy);
    return body;
  }
  return {
    close: () => db.close(),
    get: id => transaction(now => read(id, now)),
    preview(id) {
      check();
      const body = read(id, clock());
      check();
      return body;
    },
    // Server-only. The stdio session exposes neither review method.
    decide: (id, generation, revision, actor, decision) => transaction(now => {
      if (!actor || typeof actor !== "string" || !["accept", "reject"].includes(decision)) throw new Error("access_denied");
      const body = read(id, now);
      if (body.generation !== generation || body.review) throw new Error("conflict");
      if (decision === "accept" && body.baseRevision !== revision) throw new Error("stale_source");
      body.review = { state: decision === "reject" ? "closed" : "pending", actor, operationKey: randomUUID(), at: now };
      return update(body);
    }),
    pending: id => transaction(now => {
      const body = read(id, now, true);
      if (body.review?.state !== "pending") throw new Error("conflict");
      return body;
    }),
    resolve: (id, operationKey, outcome) => transaction(now => {
      const body = read(id, now, true);
      if (body.review?.state !== "pending" || body.review.operationKey !== operationKey ||
          !["applied", "rejected"].includes(outcome)) throw new Error("conflict");
      body.review.state = outcome === "applied" ? "accepted" : "closed";
      return update(body).review;
    }),
    receipt: key => transaction(now => {
      const row = lookup(key, now);
      return row ? JSON.parse(row.result) : { status: "unknown" };
    }),
    stage: (method, input, currentRevision, prepare) => transaction(now => {
      if (!writes.has(method)) throw new Error("unsupported");
      const digest = fingerprint([method, input]);
      const prior = lookup(input.operationKey, now);
      if (prior) {
        if (digest !== prior.digest) throw new Error("key_reused");
        return JSON.parse(prior.result);
      }
      const opening = method === "composer_draft_open";
      const previous = opening ? null : read(input.draftId, now);
      if (previous && (previous.review || previous.generation !== input.expectedGeneration)) throw new Error("conflict");
      const baseRevision = previous?.baseRevision ?? input.baseRevision;
      if (!baseRevision || baseRevision !== currentRevision) throw new Error("stale_source");
      const draftId = previous?.draftId ?? randomUUID();
      const expires = previous?.expires ?? now + day;
      const generation = previous ? previous.generation + 1 : 0;
      const prepared = prepare(previous?.overlay, draftId);
      if (!prepared || !Object.hasOwn(prepared, "overlay")) throw new Error("validation");
      const body = { draftId, baseRevision, generation, expires, overlay: prepared.overlay };
      const receipt = { status: "applied", draftId, baseRevision, generation, expires,
        created: prepared.created, staged: prepared.staged };
      db.prepare("INSERT OR REPLACE INTO drafts VALUES(?,?,?,?,?)").run(scope, draftId, policy, expires, JSON.stringify(body));
      const result = JSON.stringify(receipt);
      if (Buffer.byteLength(result) > 64 * 1024) throw new Error("too_large");
      db.prepare("INSERT INTO receipts VALUES(?,?,?,?,?,?)").run(scope, input.operationKey, policy, now + 7 * day, digest, result);
      return JSON.parse(result);
    }),
  };
}
