// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { D1DatabaseLike } from "../../hosted-content/d1";
import { createHostedContentConformanceSeed } from "../../hosted-content/testing";
import { sqliteD1 } from "../../hosted-teams/__tests__/sqlite-d1";
import { createTeamsConsole } from "../../hosted-teams/console/console";
import { applyTeamsMigrations } from "../../hosted-teams/migrations";
import { prepareSession } from "../../hosted-teams/session";
import { contentRecordsFromHostedProvider } from "../content-records";
import { createHostedAuthoringMcpSession } from "../mcp";
import { AUTHORING_SCOPES, existingAuthoringWorkspace, type AuthoringGrant, type AuthoringOptions } from "../mcp-access";
import { AUTHORING_LEDGER_SCHEMA, createD1AuthoringLedger } from "../mcp-ledger";
import { createHostedAuthoringReviewHandler } from "../mcp-review";
import { createD1HostedAuthoringStore } from "../store";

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
    reviewOrigin: issuer, usage: async () => ({ complete: true, paths: [] }),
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
      current: async () => f.grant, permits: async actor => actor.userId === user });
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
