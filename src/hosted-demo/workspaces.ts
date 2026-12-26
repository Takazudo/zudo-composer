import type { WorkspaceProviderSet } from "../app/provider-integration";
import type { WorkspaceStorage } from "../app/workspace-storage";
import { projectFromWorkspace, workspaceProjectMetadata, type WorkspaceRecord } from "../app/workspace-record";
import { WorkspaceRegistryError } from "../app/workspace-filesystem/types";
import { TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import { TransactionalMappingStore } from "../mapping/storage/filesystem/transactional-store";
import { TransactionalSitemapStore } from "../sitemapper/storage/filesystem/transactional-store";
import { CONTENT_PROVIDERS, type ContentMutation } from "../content/library";
import { MAPPING_PROVIDERS, MappingPersistenceError } from "../mapping/model";
import { SITEMAP_PROVIDERS, SitemapPersistenceError } from "../sitemapper/library";
import { memoryTransactions } from "./transactions";
import type { KeptWorkspace } from "./kept";
import { memoryCompositions } from "./compositions";
import { notifyPersistenceChange } from "../shared/persistence-generation";
import { createNativeContentEditorial } from "../content/editorial/native";
import type { ContentEntryRecord } from "../content/model";
import { hostPresentation } from "../app/host-presentation";
import type { EntryLifecycle } from "../app/studio/entry-actions";
import type { SiteProject } from "../site-project/model/types";
import type { RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";
import { republishableEntry, restoredEntry, trashableEntry, unpublishableEntry } from "../site-project/source-entries";

/** What an earlier build of the editor kept may no longer fit the records of this one. */
async function readableContent(snapshot: RecordTransactionSnapshot): Promise<boolean> {
  try {
    const store = await TransactionalContentStore.fromRecords({
      root: "kept", snapshot: async () => snapshot, mutationToken: async () => snapshot.mutationToken,
      commit: async () => { throw new Error("Only read."); },
    });
    await store.readAll();
    return true;
  } catch {
    return false;
  }
}

/** With `kept`, what a visitor saves outlives the tab. Structure is the demo's source code and starts from it every time. */
export function createDemoWorkspaceProviders(kept?: KeptWorkspace): (workspace: () => string) => WorkspaceProviderSet {
  const records = new Map<string, WorkspaceRecord>();
  const domains = new Map<string, ReturnType<typeof createDomains>>();
  let selected: string | null = null;
  let generation = 0;
  const changed = () => { generation++; notifyPersistenceChange("workspace"); };
  const fail = (message: string): never => { throw new WorkspaceRegistryError("update", "conflict", message, true); };
  const required = (id: string) => records.get(id) ?? fail("Demo workspace does not exist.");
  async function createDomains() {
    const contentRecords = memoryTransactions("content");
    const content = await TransactionalContentStore.fromRecords(contentRecords);
    /** Takes over what this browser kept, once the demo's own content is in place under it. */
    const keep = async () => {
      if (!kept) return;
      const stored = await kept.content.read();
      if (stored && !await readableContent(stored)) await kept.clear();
      contentRecords.keepIn(kept.content);
    };
    // Revision history, compare, restore and source-owned field saves, all in this browser.
    const editorial = createNativeContentEditorial({ store: content, readPublished: async () => null, provenance: { actor: { id: "demo-visitor" }, source: "content-editor" } });
    return { compositions: memoryCompositions(), content, keep, editorial, mappings: await TransactionalMappingStore.fromRecords(memoryTransactions("mapping", () => new MappingPersistenceError("transact", "conflict", "Mapping changed. Refresh and retry.", true))), sitemaps: await TransactionalSitemapStore.fromRecords(memoryTransactions("sitemapper", () => new SitemapPersistenceError("transact", "conflict", "Sitemap changed. Refresh and retry.", true))) };
  }
  const domainsOf = async (id: string) => await (domains.get(id) ?? fail("Demo workspace storage is missing."));
  const projectNow = async (id: string): Promise<SiteProject> => {
    const { compositions, content, mappings, sitemaps } = await domainsOf(id);
    const project = projectFromWorkspace(required(id));
    for (const provider of project.providers.compositions) provider.records = [...await compositions.readAll()];
    for (const provider of project.providers.content) { const { models, entries } = await content.readAll(); provider.models = [...models]; provider.entries = [...entries]; }
    for (const provider of project.providers.mappings) provider.records = [...(await mappings.snapshot()).records];
    for (const provider of project.providers.sitemaps) provider.records = [...(await sitemaps.snapshot()).records];
    return project;
  };
  /** Taking Entries offline and away follows the rules a project on disk has. */
  const lifecycleFor = (workspace: () => string): EntryLifecycle => {
    const change = async (decide: (project: SiteProject, content: TransactionalContentStore) => ContentMutation["operations"][number] | Promise<ContentMutation["operations"][number]>) => {
      const id = workspace();
      const { content } = await domainsOf(id);
      const { mutationToken } = await content.readAll();
      await content.transact({ expectedMutationToken: mutationToken, operations: [await decide(await projectNow(id), content)] });
    };
    return {
      unpublishSourceEntry: (input) => change((project) => ({ kind: "unpublish-entry", id: unpublishableEntry(project, input).id })),
      republishSourceEntry: (input) => change((project) => ({ kind: "publish-entry", id: republishableEntry(project, input).id })),
      trashSourceEntry: (input) => change((project) => ({ kind: "delete-entry", id: trashableEntry(project, input).id })),
      restoreSourceEntry: (input) => change(async (project, content) => ({ kind: "put-entry", record: restoredEntry(project, input, await content.listRemovedEntries(input.entry.modelId), hostPresentation.createLimits) })),
      listSourceTrash: async (modelId) => (await (await domainsOf(workspace())).content.listRemovedEntries(modelId))
        .map((revision) => ({ recordId: revision.entry.recordId, revisionId: revision.id, values: revision.values as ContentEntryRecord["values"], editedAt: revision.createdAt })),
    };
  };
  const storage: WorkspaceStorage = {
    async list() { return structuredClone([...records.values()]); },
    async selection() { return selected; },
    async generation() { return generation; },
    async open(id) { return structuredClone(records.get(id ?? selected ?? "") ?? null); },
    async findSeeding(project, revision) { return structuredClone([...records.values()].find((r) => r.status === "seeding" && r.metadata.id === project.id && r.baselineRevision === revision) ?? null); },
    async create(project, baselineRevision, id = crypto.randomUUID(), requiresBeforeComplete = false) {
      const existing = records.get(id);
      if (existing) { if (existing.status !== "seeding" || existing.baselineRevision !== baselineRevision || JSON.stringify(existing.seed) !== JSON.stringify(project)) fail("Creation attempt conflicts with an existing workspace."); return structuredClone(existing); }
      const record: WorkspaceRecord = { schemaVersion: 1, id, mutationToken: 0, status: "seeding", metadata: workspaceProjectMetadata(project), baselineRevision, seed: structuredClone(project), ...(requiresBeforeComplete ? { requiresBeforeComplete: true } : {}) };
      domains.set(id, createDomains()); records.set(id, record); changed(); return structuredClone(record);
    },
    async markSeedCleanup(id, revision) { const r = required(id); if (r.status !== "seeding" || r.baselineRevision !== revision) fail("Cannot clean a completed or different seed."); r.seedCleanupPending = true; r.mutationToken++; changed(); },
    async discardSeeding(id, revision) { const r = required(id); if (r.status !== "seeding" || r.baselineRevision !== revision) fail("Cannot discard a completed or different seed."); records.delete(id); domains.delete(id); changed(); },
    async complete(id, validated = false) { const r = required(id); if (r.seedCleanupPending || (r.requiresBeforeComplete && !validated)) fail("Workspace creation must finish validation."); await (await domainsOf(id)).keep(); r.status = "ready"; delete r.seed; delete r.requiresBeforeComplete; r.mutationToken++; selected = id; changed(); return structuredClone(r); },
    async update(id, expectedToken, patch) { const r = required(id); if (r.mutationToken !== expectedToken) fail("Workspace changed. Refresh and retry."); const { baselineRevision, ...metadata } = structuredClone(patch); Object.assign(r.metadata, metadata); if (baselineRevision !== undefined) r.baselineRevision = baselineRevision; r.mutationToken++; changed(); return structuredClone(r); },
    async deleteDirectories(id) { domains.delete(id); },
    async missingDirectories(id) { return domains.has(id) ? [] : ["compositions", "content", "mappings", "sitemaps"]; },
  };
  const editorialFor = (workspace: () => string) => new Proxy({}, {
    get(_target, property) {
      if (property === "then") return undefined;
      return async (...args: unknown[]) => { const pending = domains.get(workspace()); if (!pending) fail("Demo workspace storage is missing."); const editorial = (await pending!).editorial; return Reflect.apply(Reflect.get(editorial, property) as (...values: unknown[]) => unknown, editorial, args); };
    },
  });
  return (workspace) => {
    const lifecycle = lifecycleFor(workspace);
    const domain = <K extends keyof Awaited<ReturnType<typeof createDomains>>>(key: K): Awaited<ReturnType<typeof createDomains>>[K] => new Proxy({}, {
      get(_target, property) {
        if (property === "then") return undefined;
        if (property === "transactionScope") return "provider";
        if (key === "content") {
          if (property === "editorial") return editorialFor(workspace);
          if (Object.hasOwn(lifecycle, property)) return lifecycle[property as keyof EntryLifecycle];
          // No model answers in a visitor's browser.
          if (property === "contentAi") return undefined;
        }
        if (property === "provider") return key === "compositions" ? { id: "files", label: "Disposable demo", storageLabel: "This tab's memory" } : { id: key === "content" ? "content-filesystem" : key === "mappings" ? "mapping-filesystem" : "sitemap-filesystem", label: "Disposable demo" };
        return async (...args: unknown[]) => { const pending = domains.get(workspace()); if (!pending) fail("Demo workspace storage is missing."); const store = (await pending!)[key]; const method = Reflect.get(store, property); if (typeof method !== "function") throw new Error(`Unsupported demo operation: ${String(property)}`); return Reflect.apply(method, store, args); };
      },
      has(_target, property) { return ["seed", "readAll", "snapshot", "mutationToken", "deleteWithDependencyCheck", "unpublishWithDependencyCheck", "saveLifecycleRecord"].includes(String(property)); },
    }) as Awaited<ReturnType<typeof createDomains>>[K];
    const compositions = domain("compositions"); const content = domain("content"); const mappings = domain("mappings"); const sitemaps = domain("sitemaps");
    const initialize = async () => ({ status: "ready" as const, summaries: await compositions.list() });
    const initializer = <T>(fn: () => Promise<T>) => ({ initialize: fn, retry: fn, startFresh: fn });
    return { storage, compositions: { descriptor: compositions.provider, store: compositions, initialization: initializer(initialize) }, content: { descriptor: { ...CONTENT_PROVIDERS.filesystem, label: "Disposable demo" }, store: content, initialization: initializer(() => content.initialize()) }, mappings: { descriptor: { ...MAPPING_PROVIDERS.filesystem, label: "Disposable demo" }, store: mappings, initialization: initializer(() => mappings.initialize()) }, sitemaps: { descriptor: { ...SITEMAP_PROVIDERS.filesystem, label: "Disposable demo" }, store: sitemaps, initialization: initializer(() => sitemaps.initialize()) } };
  };
}
