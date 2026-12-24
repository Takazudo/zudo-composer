// @vitest-environment node
import { createContentEntryRecord, createContentModelRecord, type ContentSnapshot } from "../../../content";
import { describe, expect, it, vi } from "vitest";
import { createContentAuthoringController, CONTENT_ENTRY_PAGE_SIZE } from "../controller";
import { createMemoryContentProvider } from "../fixtures";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }

describe("ContentAuthoringController", () => {
  it("starts clean as pristine and resets that state for another Entry and model", async () => {
    const articles = createContentModelRecord({ name: "Articles", kind: "collection", fields: [{ id: "title", key: "title", label: "Title", required: true, kind: "text" }] }, { id: "articles", timestamp: "2026-01-01T00:00:00.000Z" });
    const settings = createContentModelRecord({ name: "Settings", kind: "single", fields: [] }, { id: "settings", timestamp: "2026-01-01T00:00:00.000Z" });
    const secondEntry = createContentEntryRecord(articles.id, { title: "Second" }, { id: "entry-2", timestamp: "2026-01-01T00:00:00.000Z" });
    const provider = createMemoryContentProvider({ models: [articles, settings], entries: [secondEntry] });
    const controller = createContentAuthoringController(provider);

    expect(controller.state.saveStatus).toBe("pristine");
    await controller.initialize();
    expect(controller.state.saveStatus).toBe("pristine");
    await controller.openModel(articles.id);
    expect(controller.state.saveStatus).toBe("pristine");
    await controller.openEntry("entry-2");
    expect(controller.state.saveStatus).toBe("pristine");
    await controller.openModel(settings.id);
    expect(controller.state.saveStatus).toBe("pristine");
  });

  it("transitions the first Entry edit through saving to saved", async () => {
    const controller = createContentAuthoringController(createMemoryContentProvider());
    await controller.initialize();
    await controller.openModel("articles");
    await controller.openEntry("entry-1");
    expect(controller.state.saveStatus).toBe("pristine");

    controller.updateEntryValue("title", "First edit");
    expect(controller.state.saveStatus).toBe("saving");
    await controller.flushSessions();
    expect(controller.state.saveStatus).toBe("saved");
  });

  it("requests bounded pages and loads the next page", async () => {
    const provider = createMemoryContentProvider(); const original = provider.store.pageEntries;
    const pageEntries = vi.spyOn(provider.store, "pageEntries").mockImplementation(async (id, options) => {
      if (!options?.cursor) { const page = await original(id, options); return { ...page, nextCursor: "1" }; }
      return { entries: [] };
    });
    const controller = createContentAuthoringController(provider); await controller.initialize(); await controller.openModel("articles");
    expect(pageEntries).toHaveBeenCalledWith("articles", { limit: CONTENT_ENTRY_PAGE_SIZE });
    await controller.loadMoreEntries(); expect(pageEntries).toHaveBeenLastCalledWith("articles", { limit: CONTENT_ENTRY_PAGE_SIZE, cursor: "1" });
  });

  it("ignores delayed pagination and reload results after another model opens", async () => {
    const a = createContentModelRecord({ name: "A", kind: "collection", fields: [] }, { id: "model-a", timestamp: "2026-01-01T00:00:00.000Z" });
    const b = createContentModelRecord({ name: "B", kind: "collection", fields: [] }, { id: "model-b", timestamp: "2026-01-01T00:00:00.000Z" });
    const entries = [...Array.from({ length: 26 }, (_, index) => createContentEntryRecord("model-a", {}, { id: `a-${index}`, timestamp: "2026-01-01T00:00:00.000Z" })), createContentEntryRecord("model-b", {}, { id: "b-entry", timestamp: "2026-01-01T00:00:00.000Z" })];
    const provider = createMemoryContentProvider({ models: [a, b], entries }); const controller = createContentAuthoringController(provider); await controller.initialize(); await controller.openModel("model-a");
    const originalPage = provider.store.pageEntries; const delayedPage = deferred<Awaited<ReturnType<typeof originalPage>>>();
    vi.spyOn(provider.store, "pageEntries").mockImplementation((modelId, options) => modelId === "model-a" && options?.cursor ? delayedPage.promise : originalPage(modelId, options));
    const more = controller.loadMoreEntries(); await tick(); await controller.openModel("model-b"); delayedPage.resolve({ entries: [entries[25]!] }); await more;
    expect(controller.state.model?.id).toBe("model-b"); expect(controller.state.entries.map((entry) => entry.id)).toEqual(["b-entry"]);

    await controller.openModel("model-a");
    const delayedReloadPage = deferred<Awaited<ReturnType<typeof originalPage>>>(), originalScan = provider.store.scanEntries, delayedScan = deferred<Awaited<ReturnType<typeof originalScan>>>();
    vi.mocked(provider.store.pageEntries).mockImplementation((modelId, options) => modelId === "model-a" && !options?.cursor ? delayedReloadPage.promise : originalPage(modelId, options));
    vi.spyOn(provider.store, "scanEntries").mockImplementation((modelId) => modelId === "model-a" ? delayedScan.promise : originalScan(modelId));
    const reload = controller.reloadEntries(); await tick(); await controller.openModel("model-b"); delayedReloadPage.resolve({ entries: [] }); delayedScan.resolve(await originalScan("model-a")); await reload;
    expect(controller.state.model?.id).toBe("model-b"); expect(controller.state.entries.map((entry) => entry.id)).toEqual(["b-entry"]);
  });

  it("invalidates delayed pagination on every same-model reload even when the cursor is unchanged", async () => {
    const model = createContentModelRecord({ name: "Many", kind: "collection", fields: [] }, { id: "many", timestamp: "2026-01-01T00:00:00.000Z" });
    const entries = Array.from({ length: 26 }, (_, index) => createContentEntryRecord("many", {}, { id: `entry-${index}`, timestamp: "2026-01-01T00:00:00.000Z" }));
    const provider = createMemoryContentProvider({ models: [model], entries });
    const controller = createContentAuthoringController(provider); await controller.initialize(); await controller.openModel("many");
    const originalPage = provider.store.pageEntries, delayed = deferred<Awaited<ReturnType<typeof originalPage>>>();
    vi.spyOn(provider.store, "pageEntries").mockImplementation((modelId, options) => options?.cursor ? delayed.promise : originalPage(modelId, options));
    const more = controller.loadMoreEntries(); await tick();
    await controller.reloadEntries();
    expect(controller.state.nextCursor).toBe("25");
    delayed.resolve({ entries: [entries[25]!] }); await more;
    expect(controller.state.entries).toHaveLength(25);
    expect(controller.state.entries.some((entry) => entry.id === "entry-25")).toBe(false);
  });

  it.each([
    ["create", async (controller: ReturnType<typeof createContentAuthoringController>) => controller.createEntry()],
    ["Entry edit", async (controller: ReturnType<typeof createContentAuthoringController>) => { await controller.openEntry("entry-0"); controller.updateEntryValue("title", "Edited"); await controller.flushSessions(); }],
  ])("invalidates delayed pagination after a committed %s mutation", async (_label, mutate) => {
    const model = createContentModelRecord({ name: "Many", kind: "collection", fields: [{ id: "title", key: "title", label: "Title", required: false, kind: "text" }] }, { id: "many", timestamp: "2026-01-01T00:00:00.000Z" });
    const entries = Array.from({ length: 26 }, (_, index) => createContentEntryRecord("many", { title: `Title ${index}` }, { id: `entry-${index}`, timestamp: "2026-01-01T00:00:00.000Z" }));
    const provider = createMemoryContentProvider({ models: [model], entries });
    const controller = createContentAuthoringController(provider); await controller.initialize(); await controller.openModel("many");
    const originalPage = provider.store.pageEntries, delayed = deferred<Awaited<ReturnType<typeof originalPage>>>();
    vi.spyOn(provider.store, "pageEntries").mockImplementation((modelId, options) => options?.cursor ? delayed.promise : originalPage(modelId, options));
    const more = controller.loadMoreEntries(); await tick(); await mutate(controller);
    delayed.resolve({ entries: [entries[25]!] }); await more;
    expect(controller.state.entries.filter((entry) => entry.id === "entry-25")).toHaveLength(0);
  });

  it("rejects an Entry whose stored model identity does not match the open model", async () => {
    const a = createContentModelRecord({ name: "A", kind: "collection", fields: [] }, { id: "model-a", timestamp: "2026-01-01T00:00:00.000Z" });
    const b = createContentModelRecord({ name: "B", kind: "collection", fields: [] }, { id: "model-b", timestamp: "2026-01-01T00:00:00.000Z" });
    const foreign = createContentEntryRecord("model-b", {}, { id: "foreign", timestamp: "2026-01-01T00:00:00.000Z" });
    const controller = createContentAuthoringController(createMemoryContentProvider({ models: [a, b], entries: [foreign] })); await controller.initialize(); await controller.openModel("model-a");
    await expect(controller.openEntry("foreign")).rejects.toThrow("does not belong to the open Content model");
    expect(controller.state.entry).toBeNull();
  });

  it("surfaces latest-wins save failure and retries the retained draft", async () => {
    const provider = createMemoryContentProvider(); const original = provider.store.putEntry; let fail = true;
    vi.spyOn(provider.store, "putEntry").mockImplementation(async (record) => { if (fail) { fail = false; throw new Error("offline"); } await original(record); });
    const controller = createContentAuthoringController(provider); await controller.initialize(); await controller.openModel("articles"); await controller.openEntry("entry-1");
    controller.updateEntryValue("title", "Latest"); await tick(); expect(controller.state.saveStatus).toBe("error");
    controller.retrySave(); await controller.flushSessions(); expect(controller.state.saveStatus).toBe("saved");
    const saved = await provider.store.getEntry("entry-1"); expect(saved.status === "loaded" && saved.record.values.title).toBe("Latest");
  });

  it("reports pending published edits only by comparing the activated baseline", async () => {
    const model = createContentModelRecord({ name: "Articles", kind: "collection", fields: [{ id: "title", key: "title", label: "Title", required: true, kind: "text" }] }, { id: "articles", timestamp: "2026-01-01T00:00:00.000Z" });
    const published = { ...createContentEntryRecord("articles", { title: "Activated" }, { id: "published", timestamp: "2026-01-01T00:00:00.000Z" }), lifecycle: "published" as const };
    const provider = createMemoryContentProvider({ models: [model], entries: [published] });
    const controller = createContentAuthoringController(provider, { loadActivatedBaseline: async () => [{ providerId: provider.descriptor.id, mutationToken: 1, models: [model], entries: [published] }] });
    await controller.initialize(); await controller.openModel("articles"); await controller.openEntry("published"); await tick();
    expect(controller.state.publicationState).toBe("published");
    controller.updateEntryValue("title", "Working change");
    expect(controller.state.publicationState).toBe("published-pending");
  });

  it("does not let an earlier A baseline read overwrite an A→B→A selection", async () => {
    const model = createContentModelRecord({ name: "Articles", kind: "collection", fields: [{ id: "title", key: "title", label: "Title", required: true, kind: "text" }] }, { id: "articles", timestamp: "2026-01-01T00:00:00.000Z" });
    const a = { ...createContentEntryRecord("articles", { title: "A" }, { id: "a", timestamp: "2026-01-01T00:00:00.000Z" }), lifecycle: "published" as const }, b = { ...createContentEntryRecord("articles", { title: "B" }, { id: "b", timestamp: "2026-01-01T00:00:00.000Z" }), lifecycle: "published" as const };
    const provider = createMemoryContentProvider({ models: [model], entries: [a, b] });
    const reads = [deferred<readonly ContentSnapshot[]>(), deferred<readonly ContentSnapshot[]>(), deferred<readonly ContentSnapshot[]>()]; let call = 0;
    const controller = createContentAuthoringController(provider, { loadActivatedBaseline: () => reads[call++]!.promise }); await controller.initialize(); await controller.openModel("articles");
    await controller.openEntry("a"); await controller.openEntry("b"); await controller.openEntry("a");
    reads[2]!.resolve([{ providerId: provider.descriptor.id, mutationToken: 1, models: [model], entries: [a] }]); await tick(); expect(controller.state.publicationState).toBe("published");
    reads[0]!.resolve([{ providerId: provider.descriptor.id, mutationToken: 1, models: [model], entries: [] }]); reads[1]!.resolve([{ providerId: provider.descriptor.id, mutationToken: 1, models: [model], entries: [b] }]); await tick();
    expect(controller.state.entry?.id).toBe("a"); expect(controller.state.publicationState).toBe("published");
  });

  it("does not let an earlier A graph read overwrite an A→B→A selection", async () => {
    const people = createContentModelRecord({ name: "People", kind: "collection", fields: [] }, { id: "people", timestamp: "2026-01-01T00:00:00.000Z" });
    const owners = createContentModelRecord({ name: "Owners", kind: "collection", fields: [{ id: "person", key: "person", label: "Person", required: false, kind: "reference", target: { providerId: "content-filesystem", recordId: "people" } }] }, { id: "owners", timestamp: "2026-01-01T00:00:00.000Z" });
    const a = createContentEntryRecord("people", {}, { id: "a", timestamp: "2026-01-01T00:00:00.000Z" }), b = createContentEntryRecord("people", {}, { id: "b", timestamp: "2026-01-01T00:00:00.000Z" }), owner = createContentEntryRecord("owners", { person: { providerId: "content-filesystem", modelId: "people", recordId: "a" } }, { id: "owner", timestamp: "2026-01-01T00:00:00.000Z" });
    const provider = createMemoryContentProvider({ models: [people, owners], entries: [a, b, owner] }); const controller = createContentAuthoringController(provider); await controller.initialize(); await controller.openModel("people");
    const readAll = provider.store.readAll, stale = deferred<Awaited<ReturnType<typeof readAll>>>(); let first = true;
    vi.spyOn(provider.store, "readAll").mockImplementation(() => { if (first) { first = false; return stale.promise; } return readAll(); });
    await controller.openEntry("a"); await controller.openEntry("b"); await controller.openEntry("a");
    await vi.waitFor(() => expect(controller.state.incoming).toHaveLength(1));
    const old = await readAll(); stale.resolve({ ...old, entries: old.entries.filter((entry) => entry.id !== "owner") }); await tick();
    expect(controller.state.entry?.id).toBe("a"); expect(controller.state.incoming).toHaveLength(1);
  });

  it("does not claim whether a published Entry is pending without an activated baseline", async () => {
    const model = createContentModelRecord({ name: "Articles", kind: "collection", fields: [] }, { id: "articles", timestamp: "2026-01-01T00:00:00.000Z" });
    const published = { ...createContentEntryRecord("articles", {}, { id: "published", timestamp: "2026-01-01T00:00:00.000Z" }), lifecycle: "published" as const };
    const controller = createContentAuthoringController(createMemoryContentProvider({ models: [model], entries: [published] }));
    await controller.initialize(); await controller.openModel("articles"); await controller.openEntry("published");
    expect(controller.state.publicationState).toBe("published-baseline-unavailable");
  });

  it("ignores stale out-of-order model and Entry reads", async () => {
    const one = createContentModelRecord({ name: "One", kind: "collection", fields: [] }, { id: "one", timestamp: "2026-01-01T00:00:00.000Z" });
    const two = createContentModelRecord({ name: "Two", kind: "collection", fields: [] }, { id: "two", timestamp: "2026-01-01T00:00:00.000Z" });
    const first = createContentEntryRecord("two", {}, { id: "first", timestamp: "2026-01-01T00:00:00.000Z" });
    const second = createContentEntryRecord("two", {}, { id: "second", timestamp: "2026-01-01T00:00:00.000Z" });
    const provider = createMemoryContentProvider({ models: [one, two], entries: [first, second] });
    const controller = createContentAuthoringController(provider); await controller.initialize();
    const getModel = provider.store.getModel; const oneRead = deferred<Awaited<ReturnType<typeof getModel>>>(), twoRead = deferred<Awaited<ReturnType<typeof getModel>>>();
    const modelSpy = vi.spyOn(provider.store, "getModel").mockImplementation((id) => id === "one" ? oneRead.promise : id === "two" ? twoRead.promise : getModel(id));
    const openOne = controller.openModel("one"); await tick(); const openTwo = controller.openModel("two"); await tick();
    twoRead.resolve({ status: "loaded", record: two }); await openTwo; oneRead.resolve({ status: "loaded", record: one }); await openOne;
    expect(controller.state.model?.id).toBe("two");
    const lateModel = deferred<Awaited<ReturnType<typeof getModel>>>(); modelSpy.mockImplementation((id) => id === "one" ? lateModel.promise : getModel(id));
    const openLateModel = controller.openModel("one"); await tick(); await controller.openModel("two"); lateModel.resolve({ status: "loaded", record: one }); await openLateModel;
    expect(controller.state.model?.id).toBe("two");
    vi.restoreAllMocks();
    const getEntry = provider.store.getEntry; const firstRead = deferred<Awaited<ReturnType<typeof getEntry>>>(), secondRead = deferred<Awaited<ReturnType<typeof getEntry>>>();
    const entrySpy = vi.spyOn(provider.store, "getEntry").mockImplementation((id) => id === "first" ? firstRead.promise : id === "second" ? secondRead.promise : getEntry(id));
    const openFirst = controller.openEntry("first"); await tick(); const openSecond = controller.openEntry("second"); await tick();
    secondRead.resolve({ status: "loaded", record: second }); await openSecond; firstRead.resolve({ status: "loaded", record: first }); await openFirst;
    expect(controller.state.entry?.id).toBe("second");
    const lateEntry = deferred<Awaited<ReturnType<typeof getEntry>>>(); entrySpy.mockImplementation((id) => id === "first" ? lateEntry.promise : getEntry(id));
    const openLateEntry = controller.openEntry("first"); await tick(); await controller.openEntry("second"); lateEntry.resolve({ status: "loaded", record: first }); await openLateEntry;
    expect(controller.state.entry?.id).toBe("second");
  });

  it("keeps quarantine explicit and starts fresh only on request", async () => {
    const provider = createMemoryContentProvider({ initialization: { status: "recovery-required", models: [], recovery: { kind: "quarantined", reason: "invalid", sourcePreserved: true, affectedRecordIds: ["broken"], message: "Malformed data preserved." } } });
    const controller = createContentAuthoringController(provider); await controller.initialize();
    expect(controller.state.phase).toBe("recovery"); expect(controller.state.recoveryMessage).toContain("preserved");
    await controller.startFresh(); expect(controller.state.phase).toBe("ready");
  });

  it("transitions library snapshot failures into the recoverable error UI state", async () => {
    const provider = createMemoryContentProvider(); vi.spyOn(provider.store, "readAll").mockRejectedValue(new Error("snapshot failed"));
    const controller = createContentAuthoringController(provider); await controller.initialize();
    expect(controller.state.phase).toBe("error"); expect(controller.state.message).toBe("snapshot failed");
  });
});
