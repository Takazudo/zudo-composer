// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { D1DatabaseLike } from "../../hosted-content/d1";
import { createHostedContentConformanceSeed, createMemoryHostedStorage } from "../../hosted-content/testing";
import { FileProviderContentStore } from "../../content/storage/file-provider/store";
import { FileProviderMappingStore } from "../../mapping/storage/file-provider/store";
import { FILE_PROVIDER_CAPABILITY_HEADER, FILE_PROVIDER_OPERATION_HEADER, FILE_PROVIDER_WORKSPACE_HEADER } from "../../shared/file-provider/protocol";
import { createHostedAuthoringServer } from "../server";
import { contentRecordsFromHostedProvider } from "../content-records";
import { authoringRecordTransactions, hostedProviderAction } from "../providers";

type Bound = { sql: string; values: unknown[] };
const run = (raw: DatabaseSync, { sql, values }: Bound) => {
  const prepared = raw.prepare(sql);
  const params = values.map(value => value === undefined ? null : value) as never[];
  return prepared.columns().length ? { results: prepared.all(...params) } : { results: [], meta: { changes: Number(prepared.run(...params).changes) } };
};
function sqliteD1(): D1DatabaseLike {
  const raw = new DatabaseSync(":memory:");
  const statement = (sql: string, values: unknown[] = []) => ({
    sql, values,
    bind: (...next: unknown[]) => statement(sql, next),
    first: async () => run(raw, { sql, values }).results[0] ?? null,
    all: async () => run(raw, { sql, values }),
    run: async () => run(raw, { sql, values }),
  });
  return { prepare: (sql: string) => statement(sql), async batch(statements: Bound[]) {
    raw.exec("BEGIN");
    try { const results = statements.map(item => run(raw, item)); raw.exec("COMMIT"); return results; } catch (error) { raw.exec("ROLLBACK"); throw error; }
  } } as unknown as D1DatabaseLike;
}

const BASE = "/projects/demo/api/authoring";
const WORKSPACE = "hosted-demo";
const config = (domain: string) => ({
  endpoint: `${BASE}/providers/${domain}`, capability: "session", capabilityHeader: FILE_PROVIDER_CAPABILITY_HEADER,
  operationHeader: FILE_PROVIDER_OPERATION_HEADER, workspaceHeader: FILE_PROVIDER_WORKSPACE_HEADER, maxBodyBytes: 2 * 1024 * 1024,
});

async function fixture() {
  const db = sqliteD1();
  const hosted = createMemoryHostedStorage(createHostedContentConformanceSeed());
  const published = (await hosted.storage.readHead()).baselineProviders[0]!;
  const server = createHostedAuthoringServer({
    db, basePath: BASE,
    async seed() { return { content: await contentRecordsFromHostedProvider(published) }; },
    async authorize(request) {
      const who = request.headers.get("x-test-actor");
      return who ? { actorId: who } : new Response(JSON.stringify({ code: "unauthenticated" }), { status: 401 });
    },
    providers: { workspaceId: WORKSPACE, readPublished: async () => ({ release: "release-1", entries: published.entries }) },
  });
  const fetchAs = (actor: string | null) => (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(new URL(String(input), "https://cms.example"), init);
    if (actor) request.headers.set("x-test-actor", actor);
    return (await server.handle(request)) ?? new Response("outside", { status: 599 });
  }) as typeof fetch;
  const content = (actor: string) => new FileProviderContentStore({ config: config("content") as never, fetchImpl: fetchAs(actor), workspace: () => WORKSPACE });
  return { server, fetchAs, content };
}
const lesson = (store: FileProviderContentStore) => ({ providerId: store.provider.id, modelId: "lesson", recordId: "lesson-entry" });

describe("hosted file-provider routes", () => {
  it("serve the app's own Content provider over the workspace records", async () => {
    const f = await fixture();
    const snapshot = await f.content("alice").readAll();
    expect(snapshot.entries.map(entry => entry.id)).toContain("lesson-entry");
    expect((await f.content("alice").listModels()).map(model => model.id)).toEqual(expect.arrayContaining(["lesson"]));
  });

  it("saves a draft through the editorial boundary, records who saved it and refuses a stale save of the same Entry", async () => {
    const f = await fixture();
    const alice = f.content("alice"), bob = f.content("bob");
    const view = await alice.editorial.readEntry({ entry: lesson(alice), perspective: "working" });
    const saved = await alice.editorial.saveFields({ entry: lesson(alice), expected: view.expected, values: { title: "Hosted title" }, clear: [], operationKey: "alice-1" });
    expect(saved.revisionId).not.toBeNull();
    const revision = await bob.editorial.readRevision({ entry: lesson(bob), revisionId: saved.revisionId! });
    expect(revision).toMatchObject({ actor: { id: "alice" }, source: "hosted-authoring", values: { title: "Hosted title" } });
    await expect(bob.editorial.saveFields({ entry: lesson(bob), expected: view.expected, values: { title: "Stale" }, clear: [], operationKey: "bob-1" }))
      .rejects.toMatchObject({ code: "revision-conflict" });
    expect((await bob.readAll()).entries.find(entry => entry.id === "lesson-entry")!.values.title).toBe("Hosted title");
    expect(await alice.editorial.publicationStatus()).toMatchObject({ activated: { release: "release-1" } });
  });

  it("keeps models, Mapping and Sitemap code-owned: their writes are refused before anything runs", async () => {
    const f = await fixture();
    const send = (domain: string, operation: string, body: unknown = {}, headers: Record<string, string> = {}) => f.fetchAs("alice")(`${BASE}/providers/${domain}`, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", [FILE_PROVIDER_OPERATION_HEADER]: operation, [FILE_PROVIDER_WORKSPACE_HEADER]: WORKSPACE, ...headers },
    });
    for (const [domain, operation] of [["content", "put-model"], ["content", "seed"], ["content", "start-fresh"], ["mapping", "put"], ["sitemapper", "seed"], ["content", "content-ai-apply"]] as const) {
      const response = await send(domain, operation);
      expect(response.status, `${domain} ${operation}`).toBe(403);
      expect(await response.json()).toMatchObject({ ok: false, error: { code: "blocked" } });
    }
    expect((await send("content", "read-all", {}, { [FILE_PROVIDER_WORKSPACE_HEADER]: "another" })).status).toBe(400);
    expect((await send("workspace", "list")).status).toBe(404);
    const mapping = new FileProviderMappingStore({ config: config("mapping") as never, fetchImpl: f.fetchAs("alice"), workspace: () => WORKSPACE });
    expect(await mapping.list()).toEqual([]);
    expect(await (await send("content", "content-ai-status")).json()).toEqual({ ok: true, result: { ok: true, value: { configured: false } } });
    expect(hostedProviderAction("content", "editorial-save")).toBe("write");
    expect(hostedProviderAction("mapping", "get")).toBe("read");
    expect(hostedProviderAction("mapping", "put")).toBeUndefined();
  });

  it("leaves sign-in to the host and needs a JSON body", async () => {
    const f = await fixture();
    await expect(f.content("").readAll()).rejects.toBeTruthy();
    const response = await f.fetchAs(null)(`${BASE}/providers/content`, { method: "POST", headers: { "content-type": "application/json", [FILE_PROVIDER_OPERATION_HEADER]: "read-all" }, body: "{}" });
    expect(response.status).toBe(401);
    const form = await f.fetchAs("alice")(`${BASE}/providers/content`, { method: "POST", headers: { "content-type": "text/plain", [FILE_PROVIDER_OPERATION_HEADER]: "read-all", [FILE_PROVIDER_WORKSPACE_HEADER]: WORKSPACE }, body: "{}" });
    expect(form.status).toBe(400);
  });

  it("retries a commit when another write lands in between, but never past an explicit expected token", async () => {
    const f = await fixture();
    const store = f.server.store;
    await store.initialize(() => ({}));
    const records = authoringRecordTransactions(store, "mapping");
    let interleaved = false;
    const result = await records.commit(async context => {
      if (!interleaved) {
        interleaved = true;
        await store.commit("mapping", { expectedMutationToken: context.mutationToken, upserts: [{ id: "other", json: "{}" }], deletes: [] });
      }
      return { records: [...context.records, { id: "mine", json: "{}" }], result: "ok" };
    });
    expect(result).toBe("ok");
    expect((await store.snapshot("mapping")).records.map(record => record.id).sort()).toEqual(["mine", "other"]);
    const stale = (await store.head("mapping")).mutationToken;
    await store.commit("mapping", { expectedMutationToken: stale, upserts: [{ id: "third", json: "{}" }], deletes: [] });
    await expect(records.commit(context => ({ records: context.records, result: null }), { expectedMutationToken: stale })).rejects.toMatchObject({ code: "conflict" });
  });
});
