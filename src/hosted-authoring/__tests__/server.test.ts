// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseLike } from "../../hosted-content/d1";
import { createHostedContentConformanceSeed, createMemoryHostedStorage } from "../../hosted-content/testing";
import { TransactionalContentStore } from "../../content/storage/filesystem/transactional-store";
import { createHostedAuthoringServer, type HostedAuthoringServerOptions, type R2BucketLike } from "../server";
import { createD1HostedAuthoringStore } from "../store";
import { createRemoteRecordTransactions } from "../remote";
import { contentRecordsFromHostedProvider, hostedProviderFromContentRecords } from "../content-records";
import { markWorkspaceEntriesPublished } from "../publish";
import { hostedAssets } from "../app/assets";
import { FileProviderContentStore } from "../../content/storage/file-provider/store";
import { FILE_PROVIDER_CAPABILITY_HEADER, FILE_PROVIDER_OPERATION_HEADER, FILE_PROVIDER_WORKSPACE_HEADER } from "../../shared/file-provider/protocol";

type Bound = { sql: string; values: unknown[] };
const run = (raw: DatabaseSync, { sql, values }: Bound) => {
  const prepared = raw.prepare(sql);
  const params = values.map(value => value === undefined ? null : value) as never[];
  return prepared.columns().length ? { results: prepared.all(...params) } : { results: [], meta: { changes: Number(prepared.run(...params).changes) } };
};
/** A D1 stand-in over node:sqlite: bound statements and one transaction per batch. */
function sqliteD1() {
  const raw = new DatabaseSync(":memory:");
  const statement = (sql: string, values: unknown[] = []) => ({
    sql, values,
    bind: (...next: unknown[]) => statement(sql, next),
    first: async () => run(raw, { sql, values }).results[0] ?? null,
    all: async () => run(raw, { sql, values }),
    run: async () => run(raw, { sql, values }),
  });
  return { raw, db: { prepare: (sql: string) => statement(sql), async batch(statements: Bound[]) {
    raw.exec("BEGIN");
    try { const results = statements.map(item => run(raw, item)); raw.exec("COMMIT"); return results; } catch (error) { raw.exec("ROLLBACK"); throw error; }
  } } as unknown as D1DatabaseLike };
}
function memoryBucket(): R2BucketLike & { objects: Map<string, { bytes: Uint8Array; contentType?: string }> } {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  return {
    objects,
    async head(key) { return objects.has(key) ? {} : null; },
    async get(key) { const object = objects.get(key); return object ? { body: new Blob([Uint8Array.from(object.bytes)]).stream(), httpMetadata: { contentType: object.contentType } } : null; },
    async put(key, value, options) { objects.set(key, { bytes: new Uint8Array(value as ArrayBuffer), contentType: options?.httpMetadata?.contentType }); return {}; },
  };
}
const BASE = "/projects/demo/api/authoring";
const digest = async (value: string) => createHash("sha256").update(value).digest("hex");

type Validate = NonNullable<HostedAuthoringServerOptions["publish"]>["validate"];
async function fixture({ validate, ...overrides }: Partial<HostedAuthoringServerOptions> & { validate?: Validate } = {}) {
  const { raw, db } = sqliteD1();
  const hosted = createMemoryHostedStorage(createHostedContentConformanceSeed());
  const published = (await hosted.storage.readHead()).baselineProviders[0]!;
  let seeded = 0, id = 0;
  const bucket = memoryBucket();
  const server = createHostedAuthoringServer({
    db, basePath: BASE, bucket,
    async seed() { seeded++; return { content: await contentRecordsFromHostedProvider(published) }; },
    async authorize(request, action) {
      const who = request.headers.get("x-test-actor");
      if (!who) return new Response("sign in", { status: 401 });
      if (action === "publish" && who !== "admin") return new Response("admins publish", { status: 403 });
      return { actorId: who };
    },
    async pages({ pathname, entries, read }) { return pathname === "/missing" ? null : `<body>${pathname}:${(await read("content")).length}:${entries.length}</body>`; },
    publish: {
      storage: async () => hosted.storage, digest, createId: () => `id-${++id}`, now: () => "2026-02-01T00:00:00.000Z", ...(validate ? { validate } : {}),
      async source(read) {
        return { origin: { kind: "hosted-authoring", id: "demo", captureDigest: "-" }, gitSha: "1".repeat(40), definition: "definition-v1", basedOn: (await hosted.storage.readHead()).state.baseline,
          providers: [await hostedProviderFromContentRecords(await read("content"), published.providerId)] };
      },
    },
    ...overrides,
  });
  const fetchAs = (actor: string | null) => (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(new URL(String(input), "https://cms.example"), init);
    if (actor) request.headers.set("x-test-actor", actor);
    return (await server.handle(request)) ?? new Response("outside", { status: 599 });
  }) as typeof fetch;
  const contentStore = (actor: string) => TransactionalContentStore.fromRecords(createRemoteRecordTransactions({ base: BASE, domain: "content", fetch: fetchAs(actor) }));
  return { raw, db, server, hosted, published, bucket, fetchAs, contentStore, seeded: () => seeded };
}
const edit = (store: TransactionalContentStore, recordId: string, title: string, expectedMutationToken: number, key: string) => store.editEntry({
  entry: { providerId: store.provider.id, modelId: "lesson", recordId }, expectedMutationToken, operation: { kind: "set-fields", key },
  provenance: { actor: { id: key }, source: "test" }, fingerprint: key, values: (current) => ({ ...current.values, title }),
});

describe("hosted authoring server", () => {
  it("seeds the workspace once from published Content and never reseeds it", async () => {
    const f = await fixture();
    const first = await (await f.fetchAs("editor")(`${BASE}/domains/content`)).json();
    expect(first.records.some((record: { id: string }) => record.id === "entry-lesson-entry")).toBe(true);
    expect(await f.server.store.initialize(() => { throw new Error("must not reseed"); })).toBe("existing");
    const again = createHostedAuthoringServer({ db: f.db, basePath: BASE, seed: () => { throw new Error("must not reseed"); }, authorize: async () => ({ actorId: "editor" }) });
    expect((await again.handle(new Request(`https://cms.example${BASE}/domains/content/head`)))!.status).toBe(200);
    expect(f.seeded()).toBe(1);
  });

  it("refuses a database that holds other tables, creating nothing", async () => {
    const { raw, db } = sqliteD1();
    raw.exec("CREATE TABLE hosted_head (id INTEGER PRIMARY KEY)");
    await expect(createD1HostedAuthoringStore(db, { domains: ["content"] }).initialize(() => ({}))).rejects.toMatchObject({ code: "incompatible" });
    expect(raw.prepare("SELECT name FROM sqlite_schema").all().map(row => row.name)).toEqual(["hosted_head"]);
  });

  it("commits only on top of the expected token and writes nothing otherwise", async () => {
    const f = await fixture();
    await f.server.store.initialize(() => ({}));
    const head = await f.server.store.head("mapping");
    await f.server.store.commit("mapping", { expectedMutationToken: head.mutationToken, upserts: [{ id: "a", json: "{\"v\":1}" }], deletes: [] });
    await expect(f.server.store.commit("mapping", { expectedMutationToken: head.mutationToken, upserts: [{ id: "b", json: "{}" }], deletes: [] })).rejects.toMatchObject({ code: "conflict" });
    expect((await f.server.store.snapshot("mapping")).records).toEqual([{ id: "a", json: "{\"v\":1}" }]);
    await expect(f.server.store.commit("mapping", { expectedMutationToken: (await f.server.store.head("mapping")).mutationToken, upserts: [{ id: "c", json: "not json" }], deletes: [] })).rejects.toMatchObject({ code: "invalid" });
  });

  function mappingClient(fetch: typeof globalThis.fetch) {
    return createRemoteRecordTransactions({ base: BASE, domain: "mapping", fetch });
  }
  const mappingSeed = () => ({ mapping: [{ id: "a", json: "1" }, { id: "b", json: "0" }, { id: "meta", json: "0" }] });

  it.each([15, 16, 128])("keeps a draft valid across %i unrelated snapshots and preserves fresh bookkeeping", async count => {
    const f = await fixture({ seed: mappingSeed });
    const editor = mappingClient(f.fetchAs("editor")), other = mappingClient(f.fetchAs("other"));
    const draft = await editor.snapshot();
    expect(await editor.mutationToken()).toBe(draft.mutationToken);
    expect((await editor.snapshot()).mutationToken).toBe(draft.mutationToken);
    for (let i = 1; i <= count; i++) {
      await other.commit(({ records }) => ({ records: records.map(row => row.id === "a" ? row : { ...row, json: String(i) }), result: null }));
      await editor.snapshot();
    }
    const current = await editor.mutationToken();
    expect(current.length).toBe(draft.mutationToken.length); // No history accumulates in a snapshot token.
    expect(current).not.toBe(draft.mutationToken);
    await editor.commit(({ records, mutationToken }) => {
      expect(mutationToken).toBe(current);
      return { records: records.map(row => row.id === "b" ? row : { ...row, json: String(Number(row.json) + 1) }), result: null };
    }, { expectedMutationToken: draft.mutationToken });
    expect((await other.snapshot()).records).toEqual([
      { id: "a", json: "2" }, { id: "b", json: String(count) }, { id: "meta", json: String(count + 1) },
    ]);
  });

  it("refuses a stale edit of the same record after churn, then saves an explicit retry on a new read", async () => {
    const f = await fixture({ seed: mappingSeed });
    const editor = mappingClient(f.fetchAs("editor")), other = mappingClient(f.fetchAs("other"));
    const original = await editor.snapshot();
    const editA = (expectedMutationToken: string) => editor.commit(({ records }) => ({
      records: records.map(row => row.id === "a" ? { ...row, json: "3" } : row), result: true,
    }), { expectedMutationToken });
    for (let i = 1; i <= 32; i++) {
      await other.commit(() => ({ records: [{ id: "a", json: "2" }, { id: "b", json: String(i) }], result: null }));
      await editor.snapshot();
    }
    await expect(editA(original.mutationToken)).rejects.toMatchObject({ code: "conflict", records: ["a"] });
    const fresh = await editor.snapshot();
    expect(fresh.records).toEqual([{ id: "a", json: "2" }, { id: "b", json: "32" }]);
    expect(await editA(fresh.mutationToken)).toBe(true);
    expect((await other.snapshot()).records).toEqual([{ id: "a", json: "3" }, { id: "b", json: "32" }]);
  });

  it("replans a raced save against the latest server head without replacing the other writer's record", async () => {
    const f = await fixture({ seed: mappingSeed });
    const editor = mappingClient(f.fetchAs("editor")), other = mappingClient(f.fetchAs("other"));
    const original = await editor.snapshot();
    let attempts = 0;
    await editor.commit(async ({ records }) => {
      if (++attempts === 1) {
        await other.commit(() => ({ records: [{ id: "a", json: "1" }, { id: "b", json: "4" }], result: null }));
      }
      return { records: records.filter(row => row.id !== "a"), result: null };
    }, { expectedMutationToken: original.mutationToken });
    expect(attempts).toBe(2);
    expect((await f.server.store.snapshot("mapping")).records).toEqual([{ id: "b", json: "4" }]);
  });

  it("keeps the original baseline across CAS retries and reports edits, deletes and concurrent creations", async () => {
    const f = await fixture({ seed: mappingSeed });
    const editor = mappingClient(f.fetchAs("editor")), other = mappingClient(f.fetchAs("other"));
    const { mutationToken } = await editor.snapshot();
    const draft = [{ id: "b", json: "1" }, { id: "new", json: "1" }];
    let attempts = 0;
    await expect(editor.commit(async ({ records }) => {
      if (++attempts === 1) {
        await other.commit(() => ({ records: [{ id: "a", json: "3" }, { id: "new", json: "2" }], result: null }));
        for (let i = 0; i < 20; i++) {
          await other.commit(({ records }) => ({ records: [...records, { id: `row-${i}`, json: "0" }], result: null }));
          await editor.snapshot();
        }
      }
      return { records: [...draft, ...records.filter(row => row.id.startsWith("row-"))], result: null };
    }, { expectedMutationToken: mutationToken })).rejects.toMatchObject({ code: "conflict", records: ["b", "new", "a"] });
    expect(attempts).toBe(2);
    const latest = await editor.snapshot();
    expect(latest.records).toHaveLength(22);
    expect(latest.records.slice(0, 2)).toEqual([{ id: "a", json: "3" }, { id: "new", json: "2" }]);
    await editor.commit(({ records }) => ({ records: records.filter(row => row.id !== "a"), result: null }), { expectedMutationToken: latest.mutationToken });
    expect((await other.snapshot()).records.some(row => row.id === "a")).toBe(false);
  });

  it("rejects stale unknown, malformed and altered baselines without posting and still requires write authorization", async () => {
    let writes = 0;
    const f = await fixture({ seed: mappingSeed, async authorize(request, action) {
      if (action === "write") {
        writes++;
        if (request.headers.get("x-test-actor") === "reader") return new Response(null, { status: 403 });
      }
      return { actorId: "member" };
    } });
    const editor = mappingClient(f.fetchAs("editor")), reader = mappingClient(f.fetchAs("reader"));
    const { mutationToken, records } = await editor.snapshot();
    const denied = await reader.snapshot();
    await editor.commit(() => ({ records: records.filter(row => row.id !== "b"), result: null }));
    const save = (client: typeof editor, expectedMutationToken: string) => client.commit(({ records }) => ({
      records: records.filter(row => row.id !== "a"), result: null,
    }), { expectedMutationToken });
    const altered = (mutationToken[0] === "0" ? "1" : "0") + mutationToken.slice(1);
    for (const token of ["", "0".repeat(64), mutationToken.slice(1), mutationToken + "x", altered, "x".repeat(100_000)]) {
      await expect(save(editor, token)).rejects.toMatchObject({ code: "conflict", records: [] });
    }
    const reopened = mappingClient(f.fetchAs("editor"));
    expect(await reopened.mutationToken()).toBe((await reopened.snapshot()).mutationToken);
    await expect(save(reopened, await editor.mutationToken())).rejects.toMatchObject({ code: "conflict", records: [] });
    await expect(save(reopened, mutationToken)).rejects.toMatchObject({ code: "conflict", records: [] });
    expect(writes).toBe(1);
    await expect(save(reader, denied.mutationToken)).rejects.toThrow("403");
    expect(writes).toBe(2);
    expect((await editor.snapshot()).records[0]).toEqual({ id: "a", json: "1" });
  });

  it("saves two people's edits to different Entries and refuses only a stale edit of the same Entry", async () => {
    const f = await fixture();
    const a = await f.contentStore("a"), b = await f.contentStore("b");
    const token = (await a.readAll()).mutationToken;
    expect((await b.readAll()).mutationToken).toBe(token);
    await edit(a, "lesson-entry", "Title by A", token, "a-1");
    // B prepared its edit before A saved; another Entry changing never blocks it.
    await b.editEntry({ entry: { providerId: b.provider.id, modelId: "faq", recordId: "faq-initial" }, expectedMutationToken: token, operation: { kind: "set-fields", key: "b-1" },
      provenance: { actor: { id: "b" }, source: "test" }, fingerprint: "b-1", values: current => ({ ...current.values, question: "Question by B" }) });
    const after = await (await f.contentStore("reader")).readAll();
    expect(after.entries.find(entry => entry.id === "lesson-entry")!.values.title).toBe("Title by A");
    expect(after.entries.find(entry => entry.id === "faq-initial")!.values.question).toBe("Question by B");
    await expect(edit(b, "lesson-entry", "Stale title by B", token, "b-2")).rejects.toMatchObject({ code: "conflict" });
    expect((await (await f.contentStore("reader")).readAll()).entries.find(entry => entry.id === "lesson-entry")!.values.title).toBe("Title by A");
  });

  it("plans and applies a reviewed publish into the hosted store; only a publisher applies", async () => {
    const f = await fixture();
    const post = (actor: string, path: string, body?: unknown) => f.fetchAs(actor)(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    // Seeding from the published Content and converting back loses nothing: no Entry or model differs.
    const initial = await (await post("editor", "/publish/plan")).json();
    expect([initial.entries, initial.models]).toEqual([[], { added: [], changed: [], removed: [] }]);
    const store = await f.contentStore("editor");
    await edit(store, "lesson-entry", "Published title", (await store.readAll()).mutationToken, "publish-edit");
    const plan = await (await post("editor", "/publish/plan")).json();
    expect(plan.entries.map((item: { entry: { recordId: string }; fields: string[] }) => [item.entry.recordId, item.fields])).toEqual([["lesson-entry", ["title"]]]);
    expect((await post("editor", "/publish/apply", { digest: plan.digest })).status).toBe(403);
    const applied = await (await post("admin", "/publish/apply", { digest: plan.digest })).json();
    expect([applied.status, applied.publishedBy]).toEqual(["applied", "admin"]);
    expect(f.hosted.dump().baselineProviders[0]!.entries.find(entry => entry.id === "lesson-entry")!.values.title).toBe("Published title");
  });

  it("tells the editor why the host refuses to publish, and leaves any other failure to the host", async () => {
    // An installed package holds this class once per bundle, so what a host throws is never an instance of the server's copy.
    class HostedContentError extends Error {
      readonly name = "HostedContentError";
      constructor(readonly code: string, message: string) { super(message); }
    }
    const refusal = "Lesson “Hosted title” · Title: Write another title.";
    const plan = async (validate: Validate) => (await fixture({ validate })).fetchAs("admin")(`${BASE}/publish/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const refused = await plan(() => { throw new HostedContentError("invalid-value", refusal); });
    expect([refused.status, await refused.json()]).toEqual([422, { code: "invalid-value", message: refusal }]);
    await expect(plan(() => { throw new Error("The host's own bug"); })).rejects.toThrow("The host's own bug");
  });

  it("publishes a draft Entry the store never held and marks it published in the workspace; an unpublished one stays a draft", async () => {
    const f = await fixture();
    const post = (actor: string, path: string, body?: unknown) => f.fetchAs(actor)(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    expect(await (await f.fetchAs("editor")(`${BASE}/publish/access`)).json()).toEqual({ canPublish: false });
    expect(await (await f.fetchAs("admin")(`${BASE}/publish/access`)).json()).toEqual({ canPublish: true });
    const store = await f.contentStore("editor");
    const before = await store.readAll();
    const lesson = before.entries.find(entry => entry.id === "lesson-entry")!;
    const faq = before.entries.find(entry => entry.id === "faq-initial")!;
    expect([lesson.lifecycle, faq.lifecycle]).toEqual(["published", "published"]);
    await store.transact({ expectedMutationToken: before.mutationToken, operations: [
      { kind: "put-entry", record: { ...faq, id: "faq-new", lifecycle: "draft", values: { ...faq.values, question: "Made in the editor" } } },
      { kind: "unpublish-entry", id: "lesson-entry" },
    ] });
    const plan = await (await post("admin", "/publish/plan")).json();
    const changes = Object.fromEntries(plan.entries.map((item: { entry: { recordId: string }; change: string; lifecycle?: { to: string } }) => [item.entry.recordId, [item.change, item.lifecycle?.to]]));
    expect(changes).toEqual({ "faq-new": ["added", "published"], "lesson-entry": ["changed", "draft"] });
    expect((await (await post("admin", "/publish/apply", { digest: plan.digest })).json()).status).toBe("applied");
    const stored = f.hosted.dump().baselineProviders[0]!.entries;
    expect([stored.find(entry => entry.id === "faq-new")!.lifecycle, stored.find(entry => entry.id === "lesson-entry")!.lifecycle]).toEqual(["published", "draft"]);
    const workspace = (await (await f.contentStore("reader")).readAll()).entries;
    expect([workspace.find(entry => entry.id === "faq-new")!.lifecycle, workspace.find(entry => entry.id === "lesson-entry")!.lifecycle]).toEqual(["published", "draft"]);
    // Nothing is left to publish: the workspace and the store agree.
    expect(JSON.stringify((await (await post("admin", "/publish/plan")).json()).entries)).toBe("[]");
  });

  it("marks a new Entry published although it was saved again, or something else was published, at the same moment", async () => {
    const f = await fixture();
    const store = await f.contentStore("editor");
    const { entries, mutationToken } = await store.readAll();
    const faq = entries.find(entry => entry.id === "faq-initial")!;
    await store.transact({ expectedMutationToken: mutationToken, operations: ["faq-a", "faq-b"].map(id => ({ kind: "put-entry", record: { ...faq, id, lifecycle: "draft" } }) as const) });
    const readAll = store.readAll.bind(store), activationFence = store.activationFence.bind(store);
    const saved = { ...faq, id: "faq-a", lifecycle: "draft" as const, values: { ...faq.values, question: "Saved meanwhile" } };
    vi.spyOn(store, "readAll").mockImplementationOnce(async () => { const all = await readAll(); await store.putEntry(saved); return all; });
    vi.spyOn(store, "activationFence").mockImplementationOnce(async () => { const fence = await activationFence(); await store.reconcilePublication([], fence + 1); return fence; });
    await markWorkspaceEntriesPublished(store, ["faq-a", "faq-b"]);
    const now = (await readAll()).entries;
    expect(["faq-a", "faq-b"].map(id => now.find(entry => entry.id === id)!.lifecycle)).toEqual(["published", "published"]);
    expect(now.find(entry => entry.id === "faq-a")!.values.question).toBe("Saved meanwhile");
  });

  it("brings a later code structure into an existing workspace, keeping values and drafts", async () => {
    const f = await fixture();
    const editor = await f.contentStore("editor");
    await edit(editor, "lesson-entry", "Saved before the code changed", (await editor.readAll()).mutationToken, "before");
    const current = await editor.readAll();
    const faqModel = current.models.find(model => model.id === "faq")!;
    const lessonModel = current.models.find(model => model.id === "lesson")!;
    const faq = current.entries.find(entry => entry.id === "faq-initial")!;
    const note = { ...faqModel.document.fields.find(field => field.key === "question")!, id: "note", key: "note", label: "Note" };
    const structure = {
      models: [
        { ...faqModel, createdAt: "2030-01-01T00:00:00.000Z", document: { ...faqModel.document, fields: [...faqModel.document.fields.filter(field => field.key !== "answer"), note] } },
        lessonModel,
      ],
      entries: [{ ...faq, id: "faq-named", values: { question: "Named by the code" }, lifecycle: "published" as const }, faq],
    };
    // A new server instance on the same database: the seed is not applied again, the structure is.
    const next = createHostedAuthoringServer({ db: f.db, basePath: BASE, seed: () => { throw new Error("never reseeded"); }, structure: () => structure,
      authorize: async request => request.headers.get("x-test-actor") ? { actorId: "x" } : new Response("sign in", { status: 401 }) });
    const response = await next.handle(new Request(`https://cms.example${BASE}/domains/content/head`, { headers: { "x-test-actor": "editor" } }));
    expect(response!.status).toBe(200);
    const after = await editor.readAll();
    const model = after.models.find(item => item.id === "faq")!;
    expect(model.document.fields.map(field => field.key)).toEqual(["question", "note"]);
    expect(model.createdAt).toBe(faqModel.createdAt);
    expect(after.entries.find(entry => entry.id === "faq-initial")!.values).toEqual({ question: faq.values.question });
    expect(after.entries.find(entry => entry.id === "faq-named")).toMatchObject({ lifecycle: "published", values: { question: "Named by the code" } });
    expect(after.entries.find(entry => entry.id === "lesson-entry")!.values.title).toBe("Saved before the code changed");
    // Applying again changes nothing.
    const token = after.mutationToken;
    await createHostedAuthoringServer({ db: f.db, basePath: BASE, seed: () => ({}), structure: () => structure, authorize: async () => ({ actorId: "x" }) })
      .handle(new Request(`https://cms.example${BASE}/domains/content/head`));
    expect((await editor.readAll()).mutationToken).toBe(token);
  });

  it("refuses a structure that changes a content type's kind", async () => {
    const f = await fixture();
    const current = await (await f.contentStore("editor")).readAll();
    const faqModel = current.models.find(model => model.id === "faq")!;
    const structure = { models: [{ ...faqModel, document: { ...faqModel.document, kind: faqModel.document.kind === "single" ? "collection" : "single" } as typeof faqModel.document }], entries: [] };
    await f.fetchAs("editor")(`${BASE}/domains/content/head`);
    const next = createHostedAuthoringServer({ db: f.db, basePath: BASE, seed: () => ({}), structure: () => structure, authorize: async () => ({ actorId: "x" }) });
    const response = await next.handle(new Request(`https://cms.example${BASE}/domains/content/head`));
    expect([response!.status, (await response!.json()).message]).toEqual([503, expect.stringContaining('content type "faq"')]);
  });

  it("publishes an Entry taken offline, then its removal from the trash", async () => {
    const f = await fixture({ providers: { workspaceId: "ws" } });
    const post = (path: string, body?: unknown) => f.fetchAs("admin")(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const editor = new FileProviderContentStore({ config: { endpoint: `${BASE}/providers/content`, capability: "session", capabilityHeader: FILE_PROVIDER_CAPABILITY_HEADER,
      operationHeader: FILE_PROVIDER_OPERATION_HEADER, workspaceHeader: FILE_PROVIDER_WORKSPACE_HEADER, maxBodyBytes: 2 * 1024 * 1024 } as never, fetchImpl: f.fetchAs("editor"), workspace: () => "ws" });
    const step = async () => {
      const record = (await editor.readAll()).entries.find(entry => entry.id === "lesson-entry")!;
      return { entry: { providerId: editor.provider.id, modelId: "lesson", recordId: "lesson-entry" }, expectedGeneration: record.generation };
    };
    const publish = async () => {
      const plan = await (await post("/publish/plan")).json();
      expect((await (await post("/publish/apply", { digest: plan.digest })).json()).status).toBe("applied");
      return plan.entries.find((entry: { entry: { recordId: string } }) => entry.entry.recordId === "lesson-entry");
    };
    await editor.unpublishSourceEntry(await step());
    expect(await publish()).toMatchObject({ lifecycle: { from: "published", to: "draft" } });
    expect(f.hosted.dump().baselineProviders[0]!.entries.find(entry => entry.id === "lesson-entry")!.lifecycle).toBe("draft");
    await editor.trashSourceEntry(await step());
    expect(await publish()).toMatchObject({ change: "removed" });
    expect(f.hosted.dump().baselineProviders[0]!.entries.some(entry => entry.id === "lesson-entry")).toBe(false);
  });

  it("keeps the Assets library: the app's own asset client uploads, edits and trashes, and members read the bytes", async () => {
    const f = await fixture();
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const siteFiles = { files: [{ path: "assets/logo.png", url: "/assets/logo.png", mimeType: "image/png", byteLength: 4, updatedAt: "2026-01-01T00:00:00.000Z" }], truncated: false };
    const provider = (await hostedAssets(BASE, siteFiles, f.fetchAs("editor")))!;
    expect(await provider.initialization.initialize()).toEqual({ status: "ready", summaries: [] });
    expect(await provider.siteFiles!()).toEqual(siteFiles);
    const file = Object.assign(new Blob([Uint8Array.from(png)], { type: "image/png" }), { name: "hero.png" });
    const record = await provider.store.upload(file);
    const checksum = createHash("sha256").update(png).digest("hex");
    expect([record.document.fileName, record.document.versions[0]!.url]).toEqual(["hero.png", `/uploaded-assets/sha256-${checksum}.png`]);
    expect([...f.bucket.objects.keys()]).toEqual([`assets/${checksum}`]);
    // The same bytes again are stored once; a renamed asset keeps them.
    const again = await provider.store.upload(Object.assign(new Blob([Uint8Array.from(png)], { type: "image/png" }), { name: "copy.png" }));
    expect(f.bucket.objects.size).toBe(1);
    const renamed = await provider.store.updateMetadata(record.id, { fileName: "cover.png" }, { expectedRevision: record.revision });
    expect(renamed.document.fileName).toBe("cover.png");
    await expect(provider.store.updateMetadata(record.id, { fileName: "late.png" }, { expectedRevision: record.revision })).rejects.toMatchObject({ code: "conflict" });
    await provider.store.trash(again.id, { expectedRevision: again.revision });
    expect((await provider.store.list()).map(item => item.fileName)).toEqual(["cover.png"]);
    // Another member sees the same catalog; it is one workspace record.
    expect((await (await hostedAssets(BASE, siteFiles, f.fetchAs("reader")))!.store.list({ state: "all" })).length).toBe(2);
    expect((await f.server.store.snapshot("assets")).records.map(item => item.id)).toEqual(["catalog"]);

    const serve = (path: string, actor: string | null = "editor") => {
      const request = new Request(`https://cms.example${path}`);
      if (actor) request.headers.set("x-test-actor", actor);
      return f.server.serveAsset(request);
    };
    const served = (await serve(`/uploaded-assets/sha256-${checksum}.png`))!;
    expect([served.status, served.headers.get("content-type"), served.headers.get("content-security-policy"), served.headers.get("cache-control")])
      .toEqual([200, "image/png", "default-src 'none'; sandbox", "private, max-age=31536000, immutable"]);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
    const current = (await serve(`/uploaded-assets/asset-${record.id}`))!;
    expect([current.status, current.headers.get("location")]).toEqual([307, `/uploaded-assets/sha256-${checksum}.png`]);
    expect((await serve(`/uploaded-assets/asset-${again.id}`))!.status).toBe(404);
    expect((await serve(`/uploaded-assets/sha256-${checksum}.png`, null))!.status).toBe(401);
    expect((await serve(`/uploaded-assets/sha256-${"0".repeat(64)}.png`))!.status).toBe(404);
    expect(await serve("/assets/logo.png")).toBeNull();
  });

  it("keeps every file when members upload at the same moment", async () => {
    const f = await fixture();
    const names = ["a.png", "b.png", "c.png"];
    const stores = await Promise.all(names.map(async (name) => (await hostedAssets(BASE, { files: [], truncated: false }, f.fetchAs(name)))!.store));
    await Promise.all(stores.map((store, index) => store.upload(Object.assign(new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, index])], { type: "image/png" }), { name: names[index]! }))));
    expect((await stores[0]!.list()).map(({ fileName }) => fileName).sort()).toEqual(names);
  });

  it("asks with the browser's own fetch, which works only as a plain function", async () => {
    const member = (await fixture()).fetchAs("editor");
    vi.stubGlobal("fetch", async function (this: unknown, ...request: Parameters<typeof fetch>) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return member(...request);
    });
    try {
      const provider = (await hostedAssets(BASE, { files: [], truncated: false }))!;
      expect(await provider.initialization.initialize()).toEqual({ status: "ready", summaries: [] });
    } finally { vi.unstubAllGlobals(); }
  });

  it("refuses what is not an image or document, cross-site requests and purges, and has no library without a bucket", async () => {
    const f = await fixture();
    const call = (operation: string, init: RequestInit = {}, actor = "editor") => f.fetchAs(actor)(`${BASE}/providers/assets`, { method: "POST", ...init, headers: { "x-zudo-composer-asset-operation": operation, ...init.headers as Record<string, string> } });
    const script = await call("upload", { body: "<script>alert(1)</script>", headers: { "content-type": "text/html", "x-zudo-composer-asset-file-name": "x.html" } });
    expect([script.status, (await script.json()).error.code]).toEqual([400, "validation"]);
    expect(f.bucket.objects.size).toBe(0);
    expect((await call("list", { body: "{}", headers: { "content-type": "application/x-www-form-urlencoded" } })).status).toBe(415);
    expect((await call("clear", { body: "{}", headers: { "content-type": "application/json" } })).status).toBe(403);
    expect((await call("nope", { body: "{}", headers: { "content-type": "application/json" } })).status).toBe(400);
    const without = await fixture({ bucket: undefined });
    expect(await hostedAssets(BASE, { files: [], truncated: false }, without.fetchAs("editor"))).toBeNull();
    expect(await without.server.serveAsset(new Request("https://cms.example/uploaded-assets/asset-x"))).toBeNull();
  });

  it("leaves sign-in to the host, requires JSON for writes and ignores other paths", async () => {
    const f = await fixture();
    expect((await f.fetchAs(null)(`${BASE}/domains/content`)).status).toBe(401);
    const head = await (await f.fetchAs("editor")(`${BASE}/domains/mapping/head`)).json();
    const form = await f.fetchAs("editor")(`${BASE}/domains/mapping/commit`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: JSON.stringify({ expectedMutationToken: head.mutationToken, upserts: [], deletes: [] }) });
    expect(form.status).toBe(400);
    expect(await f.server.handle(new Request("https://cms.example/projects/demo/other"))).toBeNull();
    const page = (pathname: string, body: Record<string, unknown> = {}) => f.fetchAs("editor")(`${BASE}/pages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pathname, entries: [], without: [], ...body }) });
    expect((await (await page("/about/team")).json()).html).toMatch(/^<body>\/about\/team:\d+:0<\/body>$/);
    expect(await (await page("/missing")).json()).toEqual({ html: null });
    expect((await page("about")).status).toBe(400);
    expect((await page("/x", { extra: 1 })).status).toBe(400);
    expect((await f.fetchAs(null)(`${BASE}/pages`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(401);
    expect((await f.fetchAs("editor")(`${BASE}/domains/unknown`)).status).toBe(404);
  });
});
