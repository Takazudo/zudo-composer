// The hosted authoring workspace on its own D1 database: one row per record, one head per domain.
// Portable: it talks to D1 only through the structural `D1DatabaseLike` interface, so the same module runs inside workerd
// and through Miniflare's binding proxy from Node. No Cloudflare types or SDK are required.
import type { D1DatabaseLike, D1PreparedStatementLike } from "../hosted-content/d1";
import type { RecordEnvelope, RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";

export const AUTHORING_SCHEMA_VERSION = 1;
/** One record's stored size limit, kept under D1's 2 MB row and bound-value limit with room for the other columns. */
export const AUTHORING_MAX_RECORD_BYTES = 1_900_000;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,255}$/;
const DOMAIN_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

// The exact table definitions; sqlite_schema keeps this text verbatim, so classification compares it character for character.
const TABLES: [string, string][] = [
  ["authoring_head", "CREATE TABLE authoring_head (domain TEXT PRIMARY KEY, generation INTEGER NOT NULL CHECK (generation >= 0), token TEXT NOT NULL)"],
  ["authoring_record", "CREATE TABLE authoring_record (domain TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL CHECK (json_valid(json)), digest TEXT NOT NULL, PRIMARY KEY (domain, id))"],
  // Never holds a row: inserting NULL aborts the whole batch when a precondition fails.
  ["authoring_guard", "CREATE TABLE authoring_guard (ok INTEGER NOT NULL)"],
];
export const AUTHORING_TABLE_DEFINITIONS = Object.freeze(Object.fromEntries(TABLES));
const D1_INTERNAL_PREFIX = "_cf_";
const REFUSAL = /NOT NULL constraint failed: authoring_guard\.ok\b/;

/**
 * `conflict`: a precondition refused the batch, so nothing was written; re-read and retry.
 * `incompatible`: the database holds tables this store does not own; nothing was created or changed.
 * `invalid`: the request was refused before anything was sent. `failed`: D1 failed; the write may or may not have committed.
 */
export class HostedAuthoringError extends Error {
  constructor(readonly code: "conflict" | "incompatible" | "invalid" | "not-found" | "failed" | "unsupported-capability", message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "HostedAuthoringError";
  }
}
export interface AuthoringHead { generation: number; mutationToken: string }
export interface AuthoringCommit { expectedMutationToken: string; upserts: readonly RecordEnvelope[]; deletes: readonly string[] }
export type AuthoringSeed = Readonly<Record<string, readonly RecordEnvelope[]>>;
export interface HostedAuthoringStore {
  /** Verify the exact schema and heads without running any initialization or seed logic. */
  verifyExisting?(): Promise<void>;
  /** Server-only. A private receipt is never accepted in a public domain commit body. */
  commitReviewed?(change: AuthoringCommit, receipt: { id: string; digest: string }, recheck: () => Promise<void>): Promise<AuthoringHead>;
  reviewedDigest?(id: string): Promise<string | null>;
  readonly domains: readonly string[];
  /** Creates the tables and writes `seed()` once, in one batch. A workspace that exists is never reseeded. */
  initialize(seed: () => Promise<AuthoringSeed> | AuthoringSeed): Promise<"created" | "existing">;
  head(domain: string): Promise<AuthoringHead>;
  snapshot(domain: string): Promise<RecordTransactionSnapshot>;
  /** One record on its own, for a question that does not need the others. */
  record(domain: string, id: string): Promise<RecordEnvelope | undefined>;
  /** Applies the changes only when the domain is still at `expectedMutationToken`; otherwise `conflict` and nothing is written. */
  commit(domain: string, change: AuthoringCommit): Promise<AuthoringHead>;
}

type Row = Record<string, unknown>;
const encoder = new TextEncoder();
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, "0")).join("");
export async function recordDigest(json: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(json)))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
const invalid = (message: string): never => { throw new HostedAuthoringError("invalid", message); };
export function assertAuthoringRecord(record: RecordEnvelope): void {
  if (!record || typeof record.id !== "string" || !ID_PATTERN.test(record.id)) invalid("A record needs a safe id of at most 256 characters.");
  if (typeof record.json !== "string" || encoder.encode(record.json).length > AUTHORING_MAX_RECORD_BYTES) invalid(`Record ${String(record?.id)} is missing or larger than ${AUTHORING_MAX_RECORD_BYTES} bytes.`);
  try { JSON.parse(record.json); } catch { invalid(`Record ${record.id} is not valid JSON.`); }
}

export function createD1HostedAuthoringStore(db: D1DatabaseLike, options: { domains: readonly string[] }): HostedAuthoringStore {
  const domains = Object.freeze([...options.domains]);
  if (!domains.length || new Set(domains).size !== domains.length || domains.some(domain => !DOMAIN_PATTERN.test(domain))) invalid("Name each authoring domain once, in lower-case letters, digits and dashes.");
  const known = (domain: string) => { if (!domains.includes(domain)) throw new HostedAuthoringError("not-found", `Unknown authoring domain ${JSON.stringify(domain)}.`); };
  const prepare = (sql: string, ...values: unknown[]): D1PreparedStatementLike => values.length ? db.prepare(sql).bind(...values) : db.prepare(sql);
  async function batch(statements: D1PreparedStatementLike[]): Promise<void> {
    try { await db.batch(statements); } catch (error) {
      const message = [error, (error as { cause?: unknown })?.cause].map(item => (item as { message?: unknown })?.message).filter(item => typeof item === "string").join(" ");
      if (REFUSAL.test(message)) throw new HostedAuthoringError("conflict", "The workspace changed; nothing was written. Re-read and retry.", { cause: error });
      throw new HostedAuthoringError("failed", "D1 did not confirm the write; it may or may not have committed. Re-read before retrying.", { cause: error });
    }
  }
  async function classify(): Promise<"empty" | "current"> {
    const objects = (await prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all<Row>()).results ?? [];
    const own = objects.filter(object => !String(object.tbl_name).startsWith(D1_INTERNAL_PREFIX));
    if (!own.length) return "empty";
    const expected = new Map(TABLES);
    const foreign = own.filter(object => !(object.type === "table" && expected.get(String(object.name)) === object.sql) && !(object.type === "index" && expected.has(String(object.tbl_name)) && object.sql === null));
    if (foreign.length || own.filter(object => object.type === "table").length !== TABLES.length) {
      throw new HostedAuthoringError("incompatible", `This database is not a hosted authoring workspace (${foreign.map(object => object.name).join(", ") || "tables missing"}); nothing was created or changed. Give the authoring workspace its own D1 database.`);
    }
    return "current";
  }
  async function readHead(domain: string): Promise<AuthoringHead> {
    const row = await prepare("SELECT generation, token FROM authoring_head WHERE domain = ?", domain).first<Row>();
    if (!row) throw new HostedAuthoringError("not-found", `The authoring workspace has no ${domain} domain; initialize it first.`);
    return { generation: Number(row.generation), mutationToken: String(row.token) };
  }
  async function verifyExisting() {
    if (await classify() !== "current") throw new HostedAuthoringError("incompatible", "Initialize the workspace through the editor first.");
    await verifyHeads();
  }
  async function verifyHeads() {
        const heads = (await prepare("SELECT domain FROM authoring_head").all<Row>()).results ?? [];
        const missing = domains.filter(domain => !heads.some(row => row.domain === domain));
        if (missing.length === domains.length) throw new HostedAuthoringError("incompatible", "The authoring tables exist but hold no workspace; nothing was changed.");
        if (missing.length) throw new HostedAuthoringError("incompatible", `The authoring workspace has no ${missing.join(", ")} domain; it is never reseeded. Recover it from its own records.`);
  }
  async function commit(domain: string, change: AuthoringCommit, receipt?: { id: string; digest: string }, recheck?: () => Promise<void>) {
      known(domain);
      if (typeof change?.expectedMutationToken !== "string" || !Array.isArray(change.upserts) || !Array.isArray(change.deletes)) invalid("A commit needs the expected token, upserts and deletes.");
      const ids = [...change.upserts.map(record => record.id), ...change.deletes];
      if (new Set(ids).size !== ids.length) invalid("A commit names a record twice.");
      for (const record of change.upserts) assertAuthoringRecord(record);
      for (const id of change.deletes) if (typeof id !== "string" || !ID_PATTERN.test(id)) invalid("A deleted record needs a safe id.");
      const current = await readHead(domain);
      if (current.mutationToken !== change.expectedMutationToken) throw new HostedAuthoringError("conflict", "The workspace changed; nothing was written. Re-read and retry.");
      const token = randomToken();
      const statements = [
        prepare("UPDATE authoring_head SET generation = generation + 1, token = ? WHERE domain = ? AND token = ?", token, domain, change.expectedMutationToken),
        // Postcondition: the head moved from exactly the expected token. changes() counts the statement just completed.
        prepare("INSERT INTO authoring_guard (ok) SELECT NULL WHERE changes() <> 1"),
      ];
      for (const record of change.upserts) statements.push(prepare("INSERT INTO authoring_record (domain, id, json, digest) VALUES (?, ?, ?, ?) ON CONFLICT (domain, id) DO UPDATE SET json = excluded.json, digest = excluded.digest",
        domain, record.id, record.json, await recordDigest(record.json)));
      for (const id of change.deletes) statements.push(prepare("DELETE FROM authoring_record WHERE domain = ? AND id = ?", domain, id));
      // The leading underscore cannot be registered as a domain. No additional table or head.
      if (receipt) statements.push(prepare("INSERT INTO authoring_record(domain,id,json,digest) VALUES('_mcp',?,?,?)",
        receipt.id, JSON.stringify(receipt), receipt.digest));
      await recheck?.();
      await batch(statements);
      return { generation: current.generation + 1, mutationToken: token };
  }
  return {
    domains,
    async initialize(seed) {
      if (await classify() === "current") {
        await verifyHeads();
        return "existing";
      }
      const records = await seed();
      const statements = TABLES.map(([, sql]) => prepare(sql));
      for (const domain of domains) {
        const list = records[domain] ?? [];
        if (new Set(list.map(record => record.id)).size !== list.length) invalid(`The ${domain} seed names a record twice.`);
        statements.push(prepare("INSERT INTO authoring_head (domain, generation, token) VALUES (?, 0, ?)", domain, randomToken()));
        for (const record of list) {
          assertAuthoringRecord(record);
          statements.push(prepare("INSERT INTO authoring_record (domain, id, json, digest) VALUES (?, ?, ?, ?)", domain, record.id, record.json, await recordDigest(record.json)));
        }
      }
      for (const domain of Object.keys(records)) known(domain);
      try { await batch(statements); } catch (error) {
        // Another initializer won the race: its tables and seed are the workspace. Never write a second seed.
        if (await classify() === "current") return "existing";
        throw error;
      }
      return "created";
    },
    async head(domain) { known(domain); return readHead(domain); },
    async snapshot(domain) {
      known(domain);
      // One batch is one consistent read: the head and its records come from the same database state.
      const [head, rows] = await db.batch([
        prepare("SELECT generation, token FROM authoring_head WHERE domain = ?", domain),
        prepare("SELECT id, json FROM authoring_record WHERE domain = ? ORDER BY id", domain),
      ]);
      const row = head?.results?.[0];
      if (!row) throw new HostedAuthoringError("not-found", `The authoring workspace has no ${domain} domain; initialize it first.`);
      return { schemaVersion: AUTHORING_SCHEMA_VERSION, generation: Number(row.generation), mutationToken: String(row.token), records: (rows?.results ?? []).map(item => ({ id: String(item.id), json: String(item.json) })) };
    },
    async record(domain, id) {
      known(domain);
      const row = await prepare("SELECT json FROM authoring_record WHERE domain = ? AND id = ?", domain, id).first<Row>();
      return row ? { id, json: String(row.json) } : undefined;
    },
    verifyExisting,
    commit: (domain, change) => commit(domain, change),
    commitReviewed: (change, receipt, recheck) => commit("content", change, receipt, recheck),
    async reviewedDigest(id) {
      const row = await prepare("SELECT digest FROM authoring_record WHERE domain='_mcp' AND id=?", id).first<Row>();
      return row ? String(row.digest) : null;
    },
  };
}
