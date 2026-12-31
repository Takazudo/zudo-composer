// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseLike } from "../../hosted-content/d1";
import { createHostedContentConformanceSeed, createMemoryHostedStorage } from "../../hosted-content/testing";
import { sqliteD1 } from "./sqlite-d1";
import { createTeamsConsole } from "../console/console";
import { applyTeamsMigrations } from "../migrations";
import { prepareSession } from "../session";
import { contentRecordsFromHostedProvider, hostedProviderFromContentRecords } from "../../hosted-authoring/content-records";
import { createHostedAuthoringMcpSession } from "../../hosted-authoring/mcp";
import { AUTHORING_SCOPES, existingAuthoringWorkspace, type AuthoringGrant, type AuthoringOptions } from "../../hosted-authoring/mcp-access";
import { AUTHORING_LEDGER_SCHEMA, createD1AuthoringLedger } from "../../hosted-authoring/mcp-ledger";
import { createHostedAuthoringReviewHandler } from "../../hosted-authoring/mcp-review";
import { workspaceContent } from "../../hosted-authoring/publish";
import { createD1HostedAuthoringStore, recordDigest } from "../../hosted-authoring/store";

const issuer = "https://cms.test";
const target = { issuer, resource: issuer + "/mcp/authoring", projectId: "sample", environment: "Test", workspaceId: "demo" };
const edit = { kind: "set-fields", modelId: "lesson", recordId: "lesson-entry", generation: 1, values: { title: "A new title" } };
async function fixture(count = 0) {
  const db = sqliteD1(), privateDb = sqliteD1();
  privateDb.raw.exec(AUTHORING_LEDGER_SCHEMA);
  const ledger = createD1AuthoringLedger(privateDb as unknown as D1DatabaseLike);
  const store = createD1HostedAuthoringStore(db as unknown as D1DatabaseLike, { domains: ["content"] });
  const provider = createHostedContentConformanceSeed().baselineProviders[0]!;
  for (let i = 0; i < count; i++) provider.entries.push({ ...provider.entries[1]!, id: "faq-" + i });
  await store.initialize(async () => ({ content: await contentRecordsFromHostedProvider(provider) }));
  const grant: AuthoringGrant = { ...target, kind: "app", userId: "editor", grantId: "grant", clientId: "author", role: "member", scopes: AUTHORING_SCOPES };
  const options: AuthoringOptions = {
    target, ledger, workspace: existingAuthoringWorkspace(store, "demo"), authorize: async () => grant, published: async () => null,
    reviewOrigin: issuer, reviewerAllowed: async () => true, usage: async () => ({ complete: true, paths: [] }),
    policy: async () => ({ revision: "v1", scopes: AUTHORING_SCOPES, model: () => true, entry: () => true, field: () => true, path: () => true }),
  };
  const call = async (tool: string, input = {}) => {
    const response = await createHostedAuthoringMcpSession(options).call("composer_" + tool, input);
    if (!response.ok) throw new Error(response.error.code);
    return response.data as Record<string, unknown>;
  };
  const source = (await call("guide")).source;
  const plan = (operations = [edit]) => call("content_plan", { source, selection: { kind: "operations", operations } });
  const apply = ({ operationId, digest }: Record<string, unknown>, idempotencyKey = "save") => call("content_apply", { operationId, digest, idempotencyKey });
  return { options, call, grant, db, privateDb, store, source, plan, apply, ledger };
}
async function signedInReview(f: Awaited<ReturnType<typeof fixture>>) {
  const db = sqliteD1();
  const env = { DB: db, MAIL: { fetch: async () => new Response(null) }, AUTH_ORIGIN: issuer, AUTH_SECRET: "unit-secret-0123456789abcdefghijklmnop" };
  await applyTeamsMigrations(db);
  const user = "a".repeat(32);
  db.raw.exec(`INSERT INTO user VALUES('${user}','Reviewer','review@cms.test',1,NULL,datetime('now'),datetime('now'));
    INSERT INTO team_installation(singleton,founder,project_creation) VALUES(1,'${user}','bootstrap-only');
    INSERT INTO team_projects(id,name,created_by) VALUES('sample','Example','${user}')`);
  const session = await prepareSession(env, { from: "user", where: "id=?", userColumn: "id", params: [user] });
  await db.batch([session.statement]);
  const cookie = session.cookie.split(";")[0]!;
  const handler = createHostedAuthoringReviewHandler({ ...f.options, console: createTeamsConsole({ bootstrapProject: { id: "sample", name: "Example" } }),
    current: () => f.options.authorize(), permits: async actor => actor.userId === user });
  return { handler, env, cookie, user };
}
describe("private authoring operations", () => {
  it("commits an ordinary edit and its private receipt once even after a lost response", async () => {
    const f = await fixture();
    const plan = await f.plan();
    expect(plan).toMatchObject({ state: "ready", counts: { changed: 1 } });
    const commit = f.options.workspace.commit!;
    f.options.workspace.commit = async (...args) => { await commit(...args); throw new Error("lost"); };
    const result = await f.apply(plan);
    expect(result).toMatchObject({ state: "succeeded", outcome: "saved" });
    expect(await f.apply(plan)).toEqual(result);
    await expect(f.apply(plan, "other")).rejects.toThrow("key_reuse");
    expect((await f.store.head("content")).generation).toBe(1);
    await f.store.verifyExisting!();
    await expect(f.store.snapshot("_mcp")).rejects.toMatchObject({ code: "not-found" });
    expect(JSON.stringify(await f.store.snapshot("content"))).not.toContain(plan.digest);
    f.options.audit = f.ledger;
    await expect(f.call("audit_list")).rejects.toThrow("access_denied");
    f.grant.role = "admin";
    const audit = await f.call("audit_list");
    expect(audit).toMatchObject({ items: [{ state: "succeeded", digest: plan.digest, affected: 1 }] });
    expect(JSON.stringify(audit)).not.toMatch(/editor|grant|A new title|reviewer/);
    expect(await f.ledger.list({ ...target, issuer: "https://other.test" })).toEqual([]);
  });
  it.each([false, true])("recovers only an exact receipt after claim interruption, batch committed = %s", async committed => {
    const f = await fixture();
    const plan = await f.plan();
    const id = String(plan.operationId);
    const commit = vi.fn(f.options.workspace.commit!);
    f.options.workspace.commit = commit;
    const write = f.ledger.write;
    // Simulate termination after the claim or after the batch, before the final ledger update.
    f.ledger.write = async (...args) => {
      if (committed && (args[2] as { state: string }).state === "succeeded") throw new Error("interrupted");
      const written = await write(...args);
      if (!committed && written && args[4]) throw new Error("interrupted");
      return written;
    };
    await expect(f.apply(plan)).rejects.toThrow("unsupported");
    f.ledger.write = write;
    const claimed = await f.ledger.read(id);
    expect(claimed?.value).toMatchObject({ state: "applying" });
    expect(await f.options.workspace.receipt!(id)).toBe(committed ? plan.digest : null);
    const { handler, env, cookie } = await signedInReview(f);
    const getReview = () => handler(new Request(issuer + "/projects/sample/mcp/reviews/" + id, { headers: { cookie } }), env);
    const workspace = await f.store.snapshot("content");
    const assertStatus = async (expected: { state: string; outcome?: string }, label: string) => {
      expect(await f.call("operation_get", { operationId: id })).toMatchObject(expected);
      const response = await getReview();
      expect(response?.status).toBe(200);
      const html = await response!.text();
      expect(html).toContain(label);
      expect(html).not.toContain('name="decision"');
      expect(await f.ledger.read(id)).toEqual(claimed);
      expect(await f.store.snapshot("content")).toEqual(workspace);
      expect(commit).toHaveBeenCalledTimes(committed ? 1 : 0);
    };
    const saved = { state: "succeeded", outcome: "saved" };
    await assertStatus(committed ? saved : { state: "applying" }, committed ? "Saved as drafts" : "Applying changes");
    if (!committed) expect(await f.apply(plan)).toMatchObject({ state: "applying" });
    f.options.maxBytes = 1;
    const clock = vi.spyOn(Date, "now").mockReturnValue(Number(plan.expires) + 1);
    try {
      const receipt = vi.fn(f.options.workspace.receipt!);
      f.options.workspace.receipt = receipt;
      f.options.authorize = async () => null;
      await expect(f.apply(plan)).rejects.toThrow("access_denied");
      f.options.authorize = async () => ({ ...f.grant, scopes: ["mcp:read"] });
      await expect(f.apply(plan)).rejects.toThrow("access_denied");
      f.options.authorize = async () => ({ ...f.grant, grantId: "other" });
      await expect(f.apply(plan)).rejects.toThrow("not_found");
      expect((await getReview())?.status).toBe(403);
      f.options.authorize = async () => f.grant;
      await expect(f.apply(plan, "other")).rejects.toThrow("key_reuse");
      await expect(f.apply({ ...plan, digest: "0".repeat(64) })).rejects.toThrow("not_found");
      expect(receipt).not.toHaveBeenCalled();
      const uncertain = { state: "unknown", outcome: "check_receipt" };
      receipt.mockRejectedValueOnce(new Error("unavailable"));
      expect(await f.call("operation_get", { operationId: id })).toMatchObject(uncertain);
      receipt.mockResolvedValueOnce("different");
      expect(await f.call("operation_get", { operationId: id })).toMatchObject(uncertain);
      const expected = committed ? saved : uncertain;
      await assertStatus(expected, committed ? "Saved as drafts" : "Outcome unknown. Check the receipt before retrying.");
      const result = await f.apply(plan);
      expect(result).toMatchObject(expected);
      expect(await f.apply(plan)).toEqual(result);
      expect((await f.ledger.read(id))?.value).toMatchObject({ ...expected, expires: plan.expires });
      expect(commit).toHaveBeenCalledTimes(committed ? 1 : 0);
      expect((await f.store.head("content")).generation).toBe(committed ? 1 : 0);
    } finally { clock.mockRestore(); }
  });
  it("keeps size and expiry gates on unclaimed operations", async () => {
    const f = await fixture();
    const plan = await f.plan();
    f.options.maxBytes = 1;
    await expect(f.apply(plan)).rejects.toThrow("too_large");
    delete f.options.maxBytes;
    const clock = vi.spyOn(Date, "now").mockReturnValue(Number(plan.expires));
    try {
      await expect(f.apply(plan)).rejects.toThrow("review_required");
      expect((await f.ledger.read(String(plan.operationId)))?.value).not.toHaveProperty("key");
      expect((await f.store.head("content")).generation).toBe(0);
    } finally { clock.mockRestore(); }
  });
  it("refuses duplicate targets, a different grant, revoked membership and stale state with no domain write", async () => {
    const f = await fixture();
    const before = await f.store.snapshot("content");
    await expect(f.plan([edit, edit])).rejects.toThrow("validation");
    const plan = await f.plan();
    f.options.authorize = async () => ({ ...f.grant, grantId: "other" });
    await expect(f.apply(plan)).rejects.toThrow("not_found");
    f.options.authorize = async () => null;
    await expect(f.apply(plan)).rejects.toThrow("access_denied");
    expect(await f.store.snapshot("content")).toEqual(before);
    f.options.authorize = async () => f.grant;
    await f.store.commit("content", { expectedMutationToken: before.mutationToken, upserts: [], deletes: [] });
    await expect(f.apply(plan)).rejects.toThrow("stale_source");
    expect((await f.store.head("content")).generation).toBe(1);
  });
  it("requires a fresh same-origin signed-in POST for a reviewed AI proposal", async () => {
    const f = await fixture();
    const proposal = await f.call("proposal_create", { source: f.source, modelId: edit.modelId, recordId: edit.recordId, values: edit.values, summary: "Title", idempotencyKey: "proposal" });
    const plan = await f.call("content_plan", { source: f.source, selection: { kind: "proposal", proposalId: proposal.proposalId, digest: proposal.digest } });
    const { operationId, digest } = plan;
    const { reviewUrl } = await f.call("review_request", { operationId, digest });
    const { handler, env, cookie, user } = await signedInReview(f);
    const get = await handler(new Request(String(reviewUrl), { headers: { cookie } }), env);
    expect(get?.status).toBe(200);
    const html = await get!.text();
    expect(html).toContain("A new title");
    await expect(f.apply(plan)).rejects.toThrow("review_required");
    const csrf = html.match(/name="csrf" value="([^"]+)"/)![1]!;
    const post = (origin: string, token: string) => handler(new Request(String(reviewUrl), { method: "POST", headers: { cookie, origin },
      body: new URLSearchParams({ csrf: token, decision: "approve" }) }), env);
    expect((await post("https://other.test", csrf))?.status).toBe(403);
    expect((await post(issuer, "invalid"))?.status).toBe(403);
    expect((await post(issuer, csrf))?.status).toBe(303);
    expect((await post(issuer, csrf))?.status).toBe(409);
    f.options.reviewerAllowed = async () => false;
    await expect(f.apply(plan)).rejects.toThrow("access_denied");
    expect((await f.store.head("content")).generation).toBe(0);
    f.options.reviewerAllowed = async id => id === user;
    expect(await f.apply(plan)).toMatchObject({ outcome: "saved" });
  });
  it("stages 194 records in ordered parts and commits the reviewed group in one batch", async () => {
    const f = await fixture(194);
    const batch = { batchId: crypto.randomUUID(), parts: 8 };
    const ops = Array.from({ length: 194 }, (_, i) => ({ ...edit, modelId: "faq", recordId: "faq-" + i, values: { question: "Question " + i } }));
    const stage = (index: number) => f.call("bulk_stage", { ...batch, index, source: f.source, operations: ops.slice(index * 25, index * 25 + 25) });
    await expect(stage(1)).rejects.toThrow("stale_source");
    let fingerprint;
    for (let i = 0; i < batch.parts; i++) fingerprint = (await stage(i)).fingerprint;
    const plan = await f.call("content_plan", { source: f.source, selection: { ...batch, kind: "batch", fingerprint } });
    expect(plan).toMatchObject({ state: "pending", counts: { changed: 194 }, diff: { nextOffset: 25 } });
    await expect(f.apply(plan)).rejects.toThrow("review_required");
    const row = (await f.ledger.read(String(plan.operationId)))!;
    const value = row.value as { expires: number };
    await f.ledger.write(String(plan.operationId), row.version, { ...value, state: "approved", reviewer: "owner" }, value.expires);
    expect(await f.apply(plan)).toMatchObject({ outcome: "saved" });
    expect((await f.store.head("content")).generation).toBe(1);
  }, 30000);
});

describe("independent publisher receipts", () => {
  it("checks unchanged fields at plan and fresh apply without a separate projection validator", async () => {
    const f = await fixture();
    const published = createMemoryHostedStorage(createHostedContentConformanceSeed());
    const before = published.dump();
    f.options.publish = {
      destination: "cms", providerId: "content", storage: published.storage, now: () => new Date().toISOString(), createId: () => crypto.randomUUID(),
      digest: recordDigest, source: async read => ({ origin: { id: "demo", kind: "workspace", captureDigest: "test" },
        gitSha: "1".repeat(40), definition: "definition-v1", providers: [await hostedProviderFromContentRecords(await read("content"), "content")] }),
      async record() { throw new Error("lost after CMS commit"); },
    };
    let reject = true;
    f.options.validateContentField = ({ purpose, field, value }) =>
      reject && purpose === "publish" && field.key === "price" && value === 100 ? [{ code: "price", message: "Change the price." }] : [];
    await f.apply(await f.plan());
    f.grant.role = "admin";
    const { source } = await f.call("guide");
    await expect(f.call("publish_plan", { source })).rejects.toThrow("validation");
    expect(published.dump()).toEqual(before);
    reject = false;
    const { operationId, digest } = await f.call("publish_plan", { source });
    const row = (await f.ledger.read(String(operationId)))!;
    const value = row.value as { expires: number };
    await f.ledger.write(String(operationId), row.version, { ...value, state: "approved", reviewer: "owner" }, value.expires);
    const apply = () => f.call("publish_apply", { operationId, digest, idempotencyKey: "publish-price" });
    reject = true;
    await expect(apply()).rejects.toThrow("validation");
    expect(published.dump()).toEqual(before);
    expect((await f.ledger.read(String(operationId)))?.value).toMatchObject({ state: "approved" });
    reject = false;
    expect(await apply()).toMatchObject({ state: "reconciliation-needed" });
    const once = published.dump();
    expect(once.receipts).toHaveLength(1);
    reject = true;
    f.options.publish.record = async () => {};
    expect(await apply()).toMatchObject({ state: "succeeded", outcome: "applied-to-CMS" });
    expect(published.dump()).toEqual(once);
  });
  it.each([false, true])("recovers an interrupted lifecycle update without republishing, concurrent edit = %s", async concurrent => {
    const f = await fixture();
    const published = createMemoryHostedStorage(createHostedContentConformanceSeed());
    let audits = 0;
    f.options.publish = {
      destination: "cms", providerId: "content", storage: published.storage, now: () => new Date().toISOString(), createId: () => crypto.randomUUID(),
      digest: recordDigest, source: async read => ({ origin: { id: "demo", kind: "workspace", captureDigest: "test" },
        gitSha: "1".repeat(40), definition: "definition-v1", providers: [await hostedProviderFromContentRecords(await read("content"), "content")] }),
      async record(event) { expect(event.actorId).toBe("editor"); if (!audits++) throw new Error("interruption"); },
    };
    const editor = await workspaceContent(f.store);
    const initial = await editor.readAll();
    const faq = initial.entries.find(row => row.id === "faq-initial")!;
    await editor.transact({ expectedMutationToken: initial.mutationToken, operations: [
      { kind: "put-entry", record: { ...faq, id: "new", lifecycle: "draft" } }, { kind: "unpublish-entry", id: "lesson-entry" },
    ] });
    await expect(f.call("publish_plan", { source: f.source })).rejects.toThrow("access_denied");
    f.grant.role = "admin";
    const { source } = await f.call("guide");
    const plan = await f.call("publish_plan", { source });
    expect(plan).toMatchObject({ state: "pending", counts: { changed: 1, added: 1 } });
    expect(plan.diff).toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ change: "added", before: null, after: expect.objectContaining({ lifecycle: "published" }) }),
      expect.objectContaining({ change: "changed", before: { lifecycle: "published", values: {} }, after: { lifecycle: "draft", values: {} } }),
    ]) });
    const { operationId, digest } = plan;
    const apply = () => f.call("publish_apply", { operationId, digest, idempotencyKey: "publication" });
    await expect(apply()).rejects.toThrow("access_denied");
    const row = (await f.ledger.read(String(operationId)))!;
    const value = row.value as { expires: number };
    await f.ledger.write(String(operationId), row.version, { ...value, state: "approved", reviewer: "owner" }, value.expires);
    expect(await apply()).toMatchObject({ state: "reconciliation-needed", outcome: "applied-to-CMS" });
    const once = published.dump();
    expect(once.receipts).toHaveLength(1);
    if (concurrent) {
      const current = await editor.readAll();
      const entry = current.entries.find(e => e.id === "new")!;
      await editor.transact({ expectedMutationToken: current.mutationToken, operations: [
        { kind: "put-entry", record: { ...entry, values: { ...entry.values, question: "Concurrent" } } },
      ] });
    }
    const recovered = await apply();
    expect(recovered).toMatchObject({ state: concurrent ? "reconciliation-needed" : "succeeded", outcome: "applied-to-CMS" });
    expect(published.dump()).toEqual(once);
    const current = (await editor.readAll()).entries.find(e => e.id === "new")!;
    expect(current.lifecycle).toBe(concurrent ? "draft" : "published");
    if (concurrent) expect(current.values.question).toBe("Concurrent");
    else expect(await apply()).toEqual(recovered);
  });
});

describe("operation isolation", () => {
  it("rejects a foreign project sharing record IDs, an idempotency collision and a failed transaction", async () => {
    const f = await fixture();
    const other = await fixture();
    const foreign = { issuer: "https://second.test", resource: "https://second.test/mcp/authoring", projectId: "other" };
    other.options.target = { ...target, ...foreign };
    other.options.ledger = f.ledger;
    Object.assign(other.grant, foreign);
    const plan = await f.plan();
    await expect(other.apply(plan)).rejects.toThrow("not_found");
    expect((await other.store.head("content")).generation).toBe(0);
    const before = await f.store.snapshot("content");
    f.db.raw.exec("CREATE TEMP TRIGGER abort_test BEFORE INSERT ON authoring_record WHEN new.domain='_mcp' BEGIN SELECT RAISE(ABORT,'fault'); END");
    expect(await f.apply(plan)).toMatchObject({ state: "unknown" });
    expect(await f.store.snapshot("content")).toEqual(before);
    expect(await f.options.workspace.receipt!(String(plan.operationId))).toBeNull();
    const collision = await f.plan([{ ...edit, values: { title: "Other" } }]);
    await expect(f.apply(collision)).rejects.toThrow("conflict");
    expect(await f.store.snapshot("content")).toEqual(before);
  });
  it("checks the live grant immediately before the workspace batch", async () => {
    const f = await fixture();
    const plan = await f.plan();
    const commit = f.options.workspace.commit!;
    f.options.workspace.commit = async (...args) => {
      f.options.authorize = async () => null;
      return commit(...args);
    };
    await expect(f.apply(plan)).rejects.toThrow("access_denied");
    expect((await f.store.head("content")).generation).toBe(0);
  });
  it("only stages bounded decoded private uploads in authorized folders and fails closed on vault faults", async () => {
    const f = await fixture();
    const policy = await f.options.policy(f.grant);
    f.options.policy = async () => ({ ...policy, folder: id => id === "allowed", asset: () => false });
    const calls: string[] = [];
    f.options.assets = { list: async () => [], maxBytes: 1024, decode: async () => "image/jpeg", stage: async row => {
      calls.push(row.id);
      expect(row.expires).toBeGreaterThan(Date.now());
      if (calls.length === 1) throw new Error("private bucket name");
    } };
    const input = { source: f.source, mime: "image/png", folderId: "allowed",
      base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" };
    await expect(f.call("asset_stage", input)).rejects.toThrow("validation");
    f.options.assets.decode = async () => "image/png";
    await expect(f.call("asset_stage", { ...input, folderId: "hidden" })).rejects.toThrow("access_denied");
    await expect(f.call("asset_stage", { ...input, base64: "data:" + input.base64 })).rejects.toThrow("validation");
    expect(calls).toHaveLength(0);
    await expect(f.call("asset_stage", input)).rejects.toThrow("unsupported");
    expect(await f.call("asset_stage", input)).toMatchObject({ state: "private" });
    expect(new Set(calls).size).toBe(2);
    expect((await f.store.head("content")).generation).toBe(0);
  });
});

describe("content plan boundaries", () => {
  it("accepts 250 explicit selections, refuses tighter limits and never stages a partial group", async () => {
    const f = await fixture(250);
    const operations = Array.from({ length: 250 }, (_, i) => ({
      ...edit, modelId: "faq", recordId: "faq-" + i, values: { answer: "Answer " + i },
    }));
    const send = () => f.call("content_plan", { source: f.source, selection: { kind: "operations", operations } });
    f.options.maxOperations = 249;
    await expect(send()).rejects.toThrow("too_large");
    f.options.maxOperations = 250;
    f.options.maxBytes = 100;
    await expect(send()).rejects.toThrow("too_large");
    delete f.options.maxBytes;
    expect(await send()).toMatchObject({ state: "pending", counts: { changed: 250 } });
    operations.push(operations[0]!);
    await expect(send()).rejects.toThrow("validation");
    expect((await f.store.head("content")).generation).toBe(0);
  }, 30000);
  it("requires host capacity, placement, required values and current graph before creating a draft", async () => {
    const f = await fixture();
    const create = (values: Record<string, string>) => f.call("content_plan", { source: f.source, selection: { kind: "operations",
      operations: [{ kind: "create-entry", modelId: "faq", recordId: "second", values }] } });
    const fields = { question: "Question?", answer: "Answer" };
    f.options.sourceProject = () => ({ providers: { content: [], compositions: [], mappings: [], sitemaps: [] }, collectionAttachments: [] } as never);
    f.options.createLimits = () => ({ faq: 1 });
    f.options.validatePlacement = async () => undefined;
    await expect(create(fields)).rejects.toThrow("access_denied");
    f.options.createLimits = () => ({ faq: 2 });
    await expect(create({ question: "Missing answer" })).rejects.toThrow("validation");
    f.options.validatePlacement = async () => { throw new Error("missing parent"); };
    await expect(create(fields)).rejects.toThrow("unsupported");
    expect((await f.store.head("content")).generation).toBe(0);
    f.options.validatePlacement = async () => undefined;
    const plan = await create(fields);
    expect(plan).toMatchObject({ state: "ready", counts: { added: 1 } });
    expect(await f.apply(plan)).toMatchObject({ outcome: "saved" });
    const next = await (await workspaceContent(f.store)).readAll();
    expect(next.entries.find(e => e.id === "second")).toMatchObject({ lifecycle: "draft" });
  });
  it("requires lifecycle authority and complete usage before offering an unpublish review", async () => {
    const f = await fixture();
    f.options.sourceProject = () => ({ providers: { content: [], compositions: [], mappings: [], sitemaps: [] }, collectionAttachments: [] } as never);
    f.options.validatePlacement = async () => undefined;
    const request = async () => f.call("content_plan", { source: (await f.call("guide")).source, selection: { kind: "operations",
      operations: [{ kind: "unpublish-entry", modelId: edit.modelId, recordId: edit.recordId, generation: 1 }] } });
    f.grant.scopes = ["mcp:read", "mcp:edit"];
    await expect(request()).rejects.toThrow("access_denied");
    f.grant.scopes = AUTHORING_SCOPES;
    f.options.usage = async () => ({ complete: false, paths: [] });
    await expect(request()).rejects.toThrow("access_denied");
    f.options.usage = async () => ({ complete: true, paths: [] });
    expect(await request()).toMatchObject({ state: "pending", counts: { changed: 1 } });
    expect((await f.store.head("content")).generation).toBe(0);
  });
});
