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
/** `read` hears how many rows each statement answered with. */
function sqliteD1(read: (rows: number) => void = () => undefined): D1DatabaseLike {
  const raw = new DatabaseSync(":memory:");
  const counted = (result: ReturnType<typeof run>) => { read(result.results.length); return result; };
  const statement = (sql: string, values: unknown[] = []) => ({
    sql, values,
    bind: (...next: unknown[]) => statement(sql, next),
    first: async () => counted(run(raw, { sql, values })).results[0] ?? null,
    all: async () => counted(run(raw, { sql, values })),
    run: async () => run(raw, { sql, values }),
  });
  return { prepare: (sql: string) => statement(sql), async batch(statements: Bound[]) {
    raw.exec("BEGIN");
    try { const results = statements.map(item => counted(run(raw, item))); raw.exec("COMMIT"); return results; } catch (error) { raw.exec("ROLLBACK"); throw error; }
  } } as unknown as D1DatabaseLike;
}

const BASE = "/projects/demo/api/authoring";
const WORKSPACE = "hosted-demo";
const config = (domain: string) => ({
  endpoint: `${BASE}/providers/${domain}`, capability: "session", capabilityHeader: FILE_PROVIDER_CAPABILITY_HEADER,
  operationHeader: FILE_PROVIDER_OPERATION_HEADER, workspaceHeader: FILE_PROVIDER_WORKSPACE_HEADER, maxBodyBytes: 2 * 1024 * 1024,
});

async function fixture(extra: Partial<Parameters<typeof createHostedAuthoringServer>[0]["providers"] & object> = {}) {
  const rows = { read: 0 };
  const db = sqliteD1(count => { rows.read += count; });
  const hosted = createMemoryHostedStorage(createHostedContentConformanceSeed());
  const published = (await hosted.storage.readHead()).baselineProviders[0]!;
  const server = createHostedAuthoringServer({
    db, basePath: BASE,
    async seed() { return { content: await contentRecordsFromHostedProvider(published) }; },
    async authorize(request) {
      const who = request.headers.get("x-test-actor");
      return who ? { actorId: who } : new Response(JSON.stringify({ code: "unauthenticated" }), { status: 401 });
    },
    providers: { workspaceId: WORKSPACE, readPublished: async () => ({ release: "release-1", entries: published.entries }), ...extra },
  });
  const fetchAs = (actor: string | null) => (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(new URL(String(input), "https://cms.example"), init);
    if (actor) request.headers.set("x-test-actor", actor);
    return (await server.handle(request)) ?? new Response("outside", { status: 599 });
  }) as typeof fetch;
  const content = (actor: string) => new FileProviderContentStore({ config: config("content") as never, fetchImpl: fetchAs(actor), workspace: () => WORKSPACE });
  return { server, fetchAs, content, rows };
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

  it("reads the workspace once for a question about its Content, and one record to say whether that changed", async () => {
    const f = await fixture();
    const alice = f.content("alice");
    const rowsFor = async (ask: () => Promise<unknown>) => { const before = f.rows.read; await ask(); return f.rows.read - before; };
    const { mutationToken, models, entries } = await alice.readAll();
    // Every record and the head of their domain; the marker record is the one that is neither model nor Entry.
    const everything = models.length + entries.length + 2;
    expect(await rowsFor(() => alice.readAll())).toBe(everything);
    expect(await rowsFor(() => alice.initialize())).toBe(everything);
    let token = -1;
    expect(await rowsFor(async () => { token = await alice.mutationToken(); })).toBe(1);
    expect(token).toBe(mutationToken);
    const entry = structuredClone(entries.find(({ id }) => id === "lesson-entry")!);
    await f.content("bob").putEntry({ ...entry, values: { ...entry.values, title: "Changed by Bob" } });
    expect(await alice.mutationToken()).toBe((await alice.readAll()).mutationToken);
    expect(await alice.mutationToken()).toBeGreaterThan(mutationToken);
    expect(hostedProviderAction("content", "mutation-token")).toBe("read");
  });

  it("takes an Entry offline, into the trash and back, with the local editor's rules", async () => {
    const f = await fixture();
    const alice = f.content("alice");
    const step = async (recordId = "lesson-entry") => {
      const record = (await alice.readAll()).entries.find(entry => entry.id === recordId)!;
      return { entry: { providerId: alice.provider.id, modelId: record.modelId, recordId }, expectedGeneration: record.generation };
    };
    expect((await alice.readAll()).entries.find(entry => entry.id === "lesson-entry")!.lifecycle).toBe("published");
    await expect(alice.trashSourceEntry(await step())).rejects.toMatchObject({ code: "invalid-request" });
    const stale = await step();
    expect(await alice.unpublishSourceEntry(stale)).toEqual({ id: "lesson-entry", lifecycle: "draft" });
    await expect(alice.trashSourceEntry(stale)).rejects.toMatchObject({ code: "revision-conflict" });
    await expect(alice.republishSourceEntry(stale)).rejects.toMatchObject({ code: "revision-conflict" });
    expect(await alice.republishSourceEntry(await step())).toEqual({ id: "lesson-entry", lifecycle: "published" });
    await expect(alice.republishSourceEntry(await step())).rejects.toMatchObject({ code: "invalid-request" });
    await alice.unpublishSourceEntry(await step());
    expect(await alice.trashSourceEntry(await step())).toEqual({ id: "lesson-entry" });
    expect((await alice.readAll()).entries.some(entry => entry.id === "lesson-entry")).toBe(false);
    const [trashed] = await alice.listSourceTrash("lesson");
    expect(trashed).toMatchObject({ recordId: "lesson-entry" });
    expect(await alice.restoreSourceEntry({ entry: { providerId: alice.provider.id, modelId: "lesson", recordId: "lesson-entry" }, revisionId: trashed!.revisionId }))
      .toEqual({ id: "lesson-entry", lifecycle: "draft" });
    expect((await alice.readAll()).entries.find(entry => entry.id === "lesson-entry")!.lifecycle).toBe("draft");
    expect(hostedProviderAction("content", "editorial-republish")).toBe("write");
    expect(hostedProviderAction("content", "editorial-trash")).toBe("write");
    expect(hostedProviderAction("content", "editorial-trash-list")).toBe("read");
  });

  it("looks again when another member's save lands while an Entry is taken offline", async () => {
    let meanwhile: () => Promise<unknown> = async () => undefined;
    const f = await fixture({ sourceProject: async () => { const write = meanwhile; meanwhile = async () => undefined; await write(); return { providers: { compositions: [], content: [], mappings: [], sitemaps: [] }, collectionAttachments: [] } as never; } });
    const alice = f.content("alice"), bob = f.content("bob");
    const { entries } = await alice.readAll();
    const entry = structuredClone(entries.find(({ id }) => id === "lesson-entry")!), other = structuredClone(entries.find(({ id }) => id !== "lesson-entry")!);
    const ask = { entry: { providerId: alice.provider.id, modelId: "lesson", recordId: "lesson-entry" }, expectedGeneration: entry.generation };
    meanwhile = () => bob.putEntry(other);
    expect(await alice.unpublishSourceEntry(ask)).toEqual({ id: "lesson-entry", lifecycle: "draft" });
    const now = (await alice.readAll()).entries.find(({ id }) => id === "lesson-entry")!;
    meanwhile = () => bob.putEntry({ ...now, values: { ...now.values, title: "Changed by Bob" } });
    await expect(alice.trashSourceEntry({ ...ask, expectedGeneration: now.generation })).rejects.toMatchObject({ code: "revision-conflict" });
  });

  it("keeps a restore within the host's creation limit", async () => {
    let limit = 0;
    const f = await fixture({ createLimits: () => ({ lesson: limit }) });
    const alice = f.content("alice");
    const ref = { providerId: alice.provider.id, modelId: "lesson", recordId: "lesson-entry" };
    const generation = async () => (await alice.readAll()).entries.find(entry => entry.id === "lesson-entry")!.generation;
    await alice.unpublishSourceEntry({ entry: ref, expectedGeneration: await generation() });
    await alice.trashSourceEntry({ entry: ref, expectedGeneration: await generation() });
    const [trashed] = await alice.listSourceTrash("lesson");
    limit = (await alice.readAll()).entries.filter(entry => entry.modelId === "lesson").length;
    await expect(alice.restoreSourceEntry({ entry: ref, revisionId: trashed!.revisionId })).rejects.toMatchObject({ code: "forbidden" });
    limit += 1;
    expect(await alice.restoreSourceEntry({ entry: ref, revisionId: trashed!.revisionId })).toEqual({ id: "lesson-entry", lifecycle: "draft" });
  });

  it("refuses to take away an Entry the site's code still names", async () => {
    const codeProvider = "content-code";
    const f = await fixture({ sourceProject: () => ({
      providers: { compositions: [], content: [{ id: codeProvider, models: [], entries: [] }], sitemaps: [],
        mappings: [{ id: "mappings", records: [{ id: "home", document: { name: "Home", pin: { providerId: codeProvider, modelId: "lesson", recordId: "lesson-entry" } } }] }] },
      collectionAttachments: [],
    }) as never });
    const alice = f.content("alice");
    const record = (await alice.readAll()).entries.find(entry => entry.id === "lesson-entry")!;
    await expect(alice.unpublishSourceEntry({ entry: { providerId: alice.provider.id, modelId: "lesson", recordId: "lesson-entry" }, expectedGeneration: record.generation }))
      .rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining('Content rule "Home"') });
  });

  it("checks every value with the site's own rules and names the fields they refuse", async () => {
    let strict = false;
    const f = await fixture({ validateContentField: ({ field, value }) => strict && field.key === "title" && String(value).includes("TODO") ? [{ code: "todo", message: "Write the title." }] : [] });
    const alice = f.content("alice"), entry = lesson(alice);
    const record = async () => (await alice.readAll()).entries.find(({ id }) => id === "lesson-entry")!;
    const save = async (title: string, operationKey: string) => alice.editorial.saveFields({ entry, expected: (await alice.editorial.readEntry({ entry, perspective: "working" })).expected, values: { title }, clear: [], operationKey });
    await save("TODO: lesson", "before-the-rule");
    await alice.unpublishSourceEntry({ entry, expectedGeneration: (await record()).generation });
    strict = true;
    const before = await record();
    const refused = { code: "invalid-value", message: "The site's rules refused this change. Nothing was saved.", diagnostics: [{ fieldId: "title", code: "invalid-value", message: "Write the title." }] };
    expect(await alice.editorial.checkValues!({ entry, values: { ...before.values, title: "Another TODO" } })).toEqual(refused.diagnostics);
    expect(await alice.editorial.checkValues!({ entry, values: before.values })).toEqual([]);
    await expect(save("Another TODO", "after-the-rule")).rejects.toMatchObject(refused);
    // Going back to visitors checks the whole Entry, also what was saved before there was a rule.
    await expect(alice.republishSourceEntry({ entry, expectedGeneration: before.generation })).rejects.toMatchObject(refused);
    expect(await record()).toEqual(before);
    expect(hostedProviderAction("content", "editorial-check")).toBe("read");
    const free = (await fixture()).content("alice");
    expect(await free.editorial.checkValues!({ entry: lesson(free), values: { title: "TODO" } })).toBeNull();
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
