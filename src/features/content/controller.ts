import { sourceFieldWriter } from "./source-save";
import { createContentEntryRecord, diagnoseContentEntryCompleteness, applyContentInverseMutation, contentEntryDigest, readContentGraph, summarizeContentModel, compareContentModelsNewestFirst, contentEntrySemanticIssue, type ContentEntryRecord, type ContentInitializationOutcome, type ContentModelRecord, type ContentModelSummary, type ContentEntryRef, type ContentGraphLocation, type ContentRecordRef, type ContentSnapshot, type ContentProvider, type ContentStore } from "../../content";
import { EditorialError, sameEditorialValue, type ContentAiPrepareResult, type ContentAiProposal, type ContentEditorialBoundary, type EditorialReceipt, type RemoteContentAi } from "../../content/editorial";
import { createUuidIdFactory, type IdFactory } from "../../shared";
import { createSaveQueue, type SaveQueue } from "../../shared/persistence";
import { assetAuthoringUrl, type AssetSummary, type AssetProvider } from "../../assets";

export interface SourceTrashedEntry { recordId: string; revisionId: string; values: ContentEntryRecord["values"]; editedAt: string }
interface SourceEntryLifecycle {
  unpublishSourceEntry(request: { entry: ContentEntryRef; expectedGeneration: number }): Promise<unknown>;
  trashSourceEntry(request: { entry: ContentEntryRef; expectedGeneration: number }): Promise<unknown>;
  listSourceTrash(modelId: string): Promise<SourceTrashedEntry[]>;
  restoreSourceEntry(request: { entry: ContentEntryRef; revisionId: string }): Promise<unknown>;
}

export const CONTENT_ENTRY_PAGE_SIZE = 25;
export type ContentSaveStatus = "pristine" | "saved" | "dirty" | "saving" | "error";
type ContentAssetSummary = Partial<Pick<AssetSummary, "versionId">> & Pick<AssetSummary, "id" | "fileName" | "mimeType" | "byteLength" | "url" | "authoringUrl" | "createdAt" | "state">;
export type ContentAssetCatalogItem = Omit<ContentAssetSummary, "id"> & { providerId: string; assetId: string; label: string };
export interface ContentAssetCatalogSource { descriptor: { id: string; label: string }; store: { list(): Promise<readonly ContentAssetSummary[]>; get?: AssetProvider["store"]["get"] } }

export interface ContentAuthoringState {
  viewId: string | null;
  phase: "idle" | "loading" | "ready" | "recovery" | "error";
  models: readonly ContentModelSummary[];
  providerId: string;
  providerLabel: string;
  modelDescriptions: Readonly<Record<string, string>>;
  entryCounts: Readonly<Record<string, number>>;
  /**
   * Entries missing a required value, per model — what the navigator's warn
   * dots read. A model is absent until it has been scanned, and stays absent
   * when its scan fails: the dot is a claim about the whole model, so an
   * unknown model shows none rather than an invented "complete".
   */
  incompleteCounts: Readonly<Record<string, number>>;
  modelSelectionPending: boolean;
  entryCreationPending: boolean;
  model: ContentModelRecord | null;
  entries: readonly ContentEntryRecord[];
  usedFieldIds: readonly string[];
  entry: ContentEntryRecord | null;
  nextCursor?: string;
  saveStatus: ContentSaveStatus;
  message: string;
  recoveryMessage: string | null;
  graphStatus: "idle" | "ready" | "unavailable";
  graphMessage: string;
  snapshots: readonly ContentSnapshot[];
  incoming: readonly { owner: ContentGraphLocation; ordered: boolean }[];
  publicationState: "draft" | "published" | "published-pending" | "published-baseline-unavailable";
  /** The outcome of the last history action, kept across the Entry reload it causes. */
  historyNotice: { entryId: string; text: string } | null;
  /** The open Entry's latest AI proposal and what became of it. */
  aiSession: ContentAiSession | null;
}

/**
 * One Entry's AI proposal as the editor sees it. `applied` and `undone` come
 * from the backend's receipts, so a reload or restart reads them back rather
 * than trusting memory. `render` is the rendered-candidate approval: only an
 * acknowledgement for the current token and the proposal's exact digest
 * makes a fresh Apply available.
 */
export interface ContentAiSession {
  entryId: string;
  result: ContentAiPrepareResult;
  applied: EditorialReceipt | null;
  undone: EditorialReceipt | null;
  /** Which outcome was found already committed rather than performed now. */
  recovered: "apply" | "undo" | null;
  /** Restored from the browser's proposal reference after a reload. */
  restored: boolean;
  render: { token: number; status: "rendering" | "ready" | "failed" | "blocked"; digest: string | null; message: string };
  pending: "applying" | "undoing" | null;
}

const initialState: ContentAuthoringState = {
  viewId: null,
  phase: "idle", modelSelectionPending: false, entryCreationPending: false, models: [], providerId: "", providerLabel: "", modelDescriptions: {}, entryCounts: {}, incompleteCounts: {}, model: null, entries: [], usedFieldIds: [], entry: null,
  saveStatus: "pristine", message: "", recoveryMessage: null, graphStatus: "idle", graphMessage: "", snapshots: [], incoming: [], publicationState: "draft", historyNotice: null, aiSession: null,
};

function queueStatus(state: { status: Exclude<ContentSaveStatus, "pristine"> }): Exclude<ContentSaveStatus, "pristine"> {
  return state.status;
}

export class ContentAuthoringController {
  private current: ContentAuthoringState = initialState;
  private readonly listeners = new Set<(state: ContentAuthoringState) => void>();
  private readonly idFactory: IdFactory;
  private readonly now: () => string;
  private readonly providers: readonly ContentProvider[];
  private readonly assetProvider?: ContentAssetCatalogSource;
  private readonly loadActivatedBaseline?: () => Promise<readonly ContentSnapshot[]>;
  private baselineEntry: ContentEntryRecord | null = null;
  private baselineAvailable = false;
  private entryQueue: SaveQueue<ContentEntryRecord> | null = null;
  private unsubscribeEntry: (() => void) | null = null;
  private readonly queueStates: Record<"entry", { active: boolean; status: Exclude<ContentSaveStatus, "pristine">; error: Error | null }> = {
    entry: { active: false, status: "saved", error: null },
  };
  private entryCreation: Promise<void> | null = null;
  private modelRequestId = 0;
  private entryRequestId = 0;
  private listRequestId = 0;
  /** Invalidates an in-flight library initialization when it is superseded. */
  private initializationGeneration = 0;
  /** Identifies the candidate render whose acknowledgement may still approve Apply. */
  private aiRenderToken = 0;

  private readonly sourceOwned: boolean;
  constructor(readonly provider: ContentProvider, options: { sourceOwned?: boolean; idFactory?: IdFactory; now?: () => string; providers?: readonly ContentProvider[]; assetProvider?: ContentAssetCatalogSource; loadActivatedBaseline?: () => Promise<readonly ContentSnapshot[]> } = {}) {
    this.sourceOwned = options.sourceOwned === true;
    this.idFactory = options.idFactory ?? createUuidIdFactory();
    this.now = options.now ?? (() => new Date().toISOString());
    this.providers = [...new Map([provider, ...(options.providers ?? [])].map((candidate) => [candidate.store.provider.id, candidate])).values()];
    this.assetProvider = options.assetProvider;
    this.loadActivatedBaseline = options.loadActivatedBaseline;
    this.current = { ...initialState, providerId: provider.descriptor.id, providerLabel: provider.descriptor.label };
  }

  get state(): ContentAuthoringState { return this.current; }
  subscribe(listener: (state: ContentAuthoringState) => void): () => void {
    this.listeners.add(listener); listener(this.current); return () => this.listeners.delete(listener);
  }

  async initialize(): Promise<void> { await this.runInitialization(() => this.provider.initialization.initialize()); }
  async retryInitialization(): Promise<void> { await this.runInitialization(() => this.provider.initialization.retry()); }
  async startFresh(): Promise<void> { await this.runInitialization(() => this.provider.initialization.startFresh()); }

  async openModel(id: string): Promise<void> {
    const requestId = ++this.modelRequestId;
    const listRequestId = ++this.listRequestId;
    this.entryRequestId++;
    this.set({ ...this.current, modelSelectionPending: true });
    try {
      if (this.current.model?.id === id) { this.ensureCurrentQueues(); if (this.current.entry) { void this.refreshGraph(this.current.entry, this.entryRequestId); void this.refreshPublication(this.current.entry, this.entryRequestId); } return; }
      await this.flushEditSessions();
      if (requestId !== this.modelRequestId || listRequestId !== this.listRequestId) return;
      const outcome = await this.provider.store.getModel(id);
      if (requestId !== this.modelRequestId || listRequestId !== this.listRequestId) return;
      if (outcome.status !== "loaded") throw new Error(outcome.status === "not-found" ? "Content model was not found." : "This model is unreadable and has been preserved.");
      const [page, snapshot] = await Promise.all([
        this.provider.store.pageEntries(id, { limit: CONTENT_ENTRY_PAGE_SIZE }),
        this.provider.store.scanEntries(id),
      ]);
      if (requestId !== this.modelRequestId || listRequestId !== this.listRequestId) return;
      await this.closeQueues();
      if (requestId !== this.modelRequestId) return;
      this.set({ ...this.current, phase: "ready", viewId: null, model: outcome.record, entries: page.entries, entry: null,
        usedFieldIds: usedFields(snapshot.entries), nextCursor: page.nextCursor, saveStatus: "pristine", message: "Model loaded.",
        entryCounts: { ...this.current.entryCounts, [id]: snapshot.count },
        incompleteCounts: { ...this.current.incompleteCounts, [id]: incompleteEntryCount(outcome.record, snapshot.entries) } });
      if (outcome.record.document.kind === "single" && page.entries[0]) await this.openEntry(page.entries[0].id);
    } finally {
      if (requestId === this.modelRequestId) this.set({ ...this.current, modelSelectionPending: false });
    }
  }

  async loadMoreEntries(): Promise<void> {
    const model = this.requireModel();
    const cursor = this.current.nextCursor;
    if (!cursor) return;
    const requestId = this.listRequestId;
    const page = await this.provider.store.pageEntries(model.id, { limit: CONTENT_ENTRY_PAGE_SIZE, cursor });
    if (requestId !== this.listRequestId || this.current.model?.id !== model.id || this.current.nextCursor !== cursor) return;
    this.set({ ...this.current, entries: [...this.current.entries, ...page.entries], nextCursor: page.nextCursor, message: "More Entries loaded." });
  }

  async reloadEntries(): Promise<void> {
    const model = this.requireModel(); const selectedId = this.current.entry?.id;
    const modelRequestId = this.modelRequestId;
    const listRequestId = ++this.listRequestId;
    const entryRequestId = ++this.entryRequestId;
    await this.flushEditSessions();
    if (modelRequestId !== this.modelRequestId || listRequestId !== this.listRequestId || this.current.model?.id !== model.id) return;
    if (this.entryQueue) {
      const queue = this.entryQueue;
      this.unsubscribeEntry?.(); this.unsubscribeEntry = null;
      this.entryQueue = null;
      await queue.close();
      this.resetQueueState("entry");
    }
    const [page, snapshot] = await Promise.all([
      this.provider.store.pageEntries(model.id, { limit: CONTENT_ENTRY_PAGE_SIZE }),
      this.provider.store.scanEntries(model.id),
    ]);
    if (modelRequestId !== this.modelRequestId || listRequestId !== this.listRequestId || entryRequestId !== this.entryRequestId || this.current.model?.id !== model.id) return;
    this.set({ ...this.current, entries: page.entries, usedFieldIds: usedFields(snapshot.entries), entry: null, nextCursor: page.nextCursor, entryCounts: { ...this.current.entryCounts, [model.id]: snapshot.count }, incompleteCounts: { ...this.current.incompleteCounts, [model.id]: incompleteEntryCount(snapshot.model, snapshot.entries) }, message: "Entries reloaded." });
    if (selectedId && page.entries.some((entry) => entry.id === selectedId)) await this.openEntry(selectedId);
  }

  /** Source hosts only. The server refuses while a saved page, Mapping or Entry still names this one. */
  async unpublishEntry(): Promise<void> {
    const entry = this.current.entry;
    const store = this.sourceLifecycle();
    if (!entry) throw new Error("No Entry is open.");
    if (!store) throw new Error("Unpublishing is unavailable here.");
    if (entry.lifecycle !== "published") return;
    await this.flushEditSessions();
    const saved = await this.provider.store.getEntry(entry.id);
    if (saved.status !== "loaded") throw new Error("Entry was not found.");
    await store.unpublishSourceEntry({ entry: { providerId: this.provider.descriptor.id, modelId: entry.modelId, recordId: entry.id }, expectedGeneration: saved.record.generation });
    await this.reloadEntries();
    if (this.current.entry?.id !== entry.id) await this.openEntry(entry.id);
  }

  /** Source hosts only. A draft that nothing else names moves to trash; restore brings its values back. */
  async trashEntry(): Promise<void> {
    const entry = this.current.entry;
    const store = this.sourceLifecycle();
    if (!entry) throw new Error("No Entry is open.");
    if (!store) throw new Error("Trash is unavailable here.");
    await this.flushEditSessions();
    const saved = await this.provider.store.getEntry(entry.id);
    if (saved.status !== "loaded") throw new Error("Entry was not found.");
    await store.trashSourceEntry({ entry: { providerId: this.provider.descriptor.id, modelId: entry.modelId, recordId: entry.id }, expectedGeneration: saved.record.generation });
    await this.reloadEntries();
  }

  get hasSourceTrash(): boolean { return this.sourceLifecycle() !== null; }

  async listTrash(): Promise<SourceTrashedEntry[]> {
    const store = this.sourceLifecycle();
    if (!store) return [];
    return store.listSourceTrash(this.requireModel().id);
  }

  async restoreEntry(trashed: SourceTrashedEntry): Promise<void> {
    const store = this.sourceLifecycle();
    if (!store) throw new Error("Trash is unavailable here.");
    const model = this.requireModel();
    await this.flushEditSessions();
    await store.restoreSourceEntry({ entry: { providerId: this.provider.descriptor.id, modelId: model.id, recordId: trashed.recordId }, revisionId: trashed.revisionId });
    await this.reloadEntries();
    if (this.current.entry?.id !== trashed.recordId) await this.openEntry(trashed.recordId);
  }

  private sourceLifecycle(): SourceEntryLifecycle | null {
    const store = this.provider.store as Partial<SourceEntryLifecycle>;
    return this.sourceOwned && typeof store.unpublishSourceEntry === "function" && typeof store.trashSourceEntry === "function"
      && typeof store.listSourceTrash === "function" && typeof store.restoreSourceEntry === "function" ? store as SourceEntryLifecycle : null;
  }

  async createEntry(): Promise<void> {
    return this.startEntryCreation();
  }

  private startEntryCreation(): Promise<void> {
    if (this.entryCreation) return Promise.reject(new Error("Wait for the pending Entry creation to finish."));
    const operation = this.createNewEntry();
    this.entryCreation = operation;
    void operation.finally(() => {
      if (this.entryCreation !== operation) return;
      this.entryCreation = null;
      this.set({ ...this.current, entryCreationPending: false });
    }).catch(() => undefined);
    return operation;
  }

  private async createNewEntry(): Promise<void> {
    if (this.current.modelSelectionPending) throw new Error("Wait for Content model selection to finish before adding an Entry.");
    const model = this.requireModel();
    const modelRequestId = this.modelRequestId;
    const entryRequestId = this.entryRequestId;
    const selectionMatches = () => modelRequestId === this.modelRequestId && entryRequestId === this.entryRequestId && this.current.model?.id === model.id;
    if (model.document.kind === "single" && this.current.entries.length > 0) throw new Error("A Single model has exactly one Entry workspace.");
    this.set({ ...this.current, entryCreationPending: true });
    await this.flushEditSessions();
    if (!selectionMatches()) throw new Error("Content selection changed. Entry creation was not started.");
    const entry = createContentEntryRecord(model.id, {}, { idFactory: this.idFactory, now: this.now });
    await this.provider.store.putEntry(entry);
    const savedElsewhere = () => new Error(`Entry "${entry.id}" was saved in model "${model.document.name}". Open that model to find it; your newer selection was kept.`);
    if (!selectionMatches()) {
      // Do not increment a count that a newer navigation may have already
      // refreshed, or install this record into that navigation's entry list.
      const counts = this.current.entryCounts;
      const count = await this.provider.store.countEntries(model.id).catch(() => undefined);
      if (count !== undefined && counts === this.current.entryCounts) this.set({ ...this.current, entryCounts: { ...counts, [model.id]: count } });
      throw savedElsewhere();
    }
    this.listRequestId++;
    this.admitEntry(model, entry);
    try { await this.openEntry(entry.id); }
    catch (cause) { throw new Error(`Entry "${entry.id}" was saved in model "${model.document.name}", but could not be opened: ${errorMessage(cause)} Open that model to find it.`, { cause }); }
    if (this.current.model?.id !== model.id || this.current.entry?.id !== entry.id) throw savedElsewhere();
  }

  async openEntry(id: string): Promise<void> {
    const requestId = ++this.entryRequestId;
    if (this.current.entry?.id === id) { this.ensureCurrentQueues(); void this.refreshGraph(this.current.entry, requestId); void this.refreshPublication(this.current.entry, requestId); return; }
    const previousQueue = this.entryQueue;
    if (previousQueue) await previousQueue.flush();
    if (requestId !== this.entryRequestId) return;
    const outcome = await this.provider.store.getEntry(id);
    if (requestId !== this.entryRequestId) return;
    if (outcome.status !== "loaded") throw new Error(outcome.status === "not-found" ? "Entry was not found." : "This Entry is unreadable and has been preserved.");
    if (outcome.record.modelId !== this.current.model?.id) throw new Error("Entry does not belong to the open Content model.");
    if (previousQueue) {
      this.unsubscribeEntry?.(); this.unsubscribeEntry = null;
      this.entryQueue = null;
      await previousQueue.close();
      this.resetQueueState("entry");
    }
    if (requestId !== this.entryRequestId) return;
    this.installEntryQueue(outcome.record);
    // Queue construction publishes its initial `saved` state synchronously;
    // that only says the persisted record was loaded, not that this route has
    // authored a change during this session.
    this.baselineEntry = null; this.baselineAvailable = false;
    this.set({ ...this.current, entry: outcome.record, saveStatus: this.aggregateSaveStatus(), message: "Entry loaded.", graphStatus: "idle", graphMessage: "", snapshots: [], incoming: [], publicationState: outcome.record.lifecycle === "draft" ? "draft" : "published-baseline-unavailable" });
    void this.refreshGraph(outcome.record, requestId);
    void this.refreshPublication(outcome.record, requestId);
  }

  browseEntries(): void {
    this.set({ ...this.current, message: "Entries ready." });
  }

  selectView(viewId: string | null): void {
    if (viewId !== null && !this.requireModel().document.presentation?.views.some((view) => view.id === viewId)) throw new Error(`Content view "${viewId}" is unavailable for this model.`);
    this.set({ ...this.current, viewId });
  }

  updateEntryValue(fieldId: string, value: ContentEntryRecord["values"][string] | undefined): void {
    const entry = this.current.entry; if (!entry || !this.entryQueue) throw new Error("No Entry is open.");
    const values = { ...entry.values }; if (value === undefined || value === "") delete values[fieldId]; else values[fieldId] = value;
    const updated = { ...entry, updatedAt: this.now(), values };
    this.entryQueue.edit(this.entryQueue.ref, updated);
    this.listRequestId++;
    // The model's warn dot is a running total rather than a rescan: an edit can
    // only change this one Entry's completeness, so the delta is exact.
    const model = this.current.model;
    const delta = model ? Number(this.completeness(updated).length > 0) - Number(this.completeness(entry).length > 0) : 0;
    this.set({ ...this.current, historyNotice: null, entry: updated, entries: this.current.entries.map((item) => item.id === updated.id ? updated : item), publicationState: this.publicationState(updated),
      ...(model && delta !== 0 ? { incompleteCounts: shiftCount(this.current.incompleteCounts, model.id, delta) } : {}),
      usedFieldIds: value === undefined || value === "" ? this.current.usedFieldIds : [...new Set([...this.current.usedFieldIds, fieldId])] });
  }

  /** Updates one nested canonical value without introducing a parallel form model. */
  updateEntryValueAtPath(fieldId: string, path: readonly (string | number)[], value: ContentEntryRecord["values"][string] | undefined): void {
    if (path.length === 0) { this.updateEntryValue(fieldId, value); return; }
    const entry = this.current.entry;
    if (!entry) throw new Error("No Entry is open.");
    const root = structuredClone(entry.values[fieldId] ?? (typeof path[0] === "number" ? [] : {})) as unknown;
    let cursor = root as Record<string | number, unknown>;
    for (let index = 0; index < path.length - 1; index++) {
      const segment = path[index]!, next = path[index + 1]!;
      const child = cursor[segment];
      cursor[segment] = child !== null && typeof child === "object" ? child : typeof next === "number" ? [] : {};
      cursor = cursor[segment] as Record<string | number, unknown>;
    }
    const last = path[path.length - 1]!;
    if (value === undefined || value === "") {
      if (Array.isArray(cursor) && typeof last === "number") cursor.splice(last, 1);
      else delete cursor[last];
    } else cursor[last] = value;
    this.updateEntryValue(fieldId, root as ContentEntryRecord["values"][string]);
  }

  async referenceEntries(target: ContentRecordRef): Promise<{ ref: ContentEntryRef; label: string; lifecycle: ContentEntryRecord["lifecycle"] }[]> {
    const owner = this.providers.find((candidate) => candidate.descriptor.id === target.providerId);
    if (!owner) throw new Error(`Content provider “${target.providerId}” is unavailable.`);
    const snapshot = await owner.store.scanEntries(target.recordId);
    return snapshot.entries.map((entry) => ({ ref: { providerId: target.providerId, modelId: target.recordId, recordId: entry.id }, label: entryLabel(entry, snapshot.model), lifecycle: entry.lifecycle }));
  }

  async referenceModels(): Promise<{ ref: ContentRecordRef; label: string; providerLabel: string }[]> {
    const results = await Promise.allSettled(this.providers.map(async (provider) => ({ provider, models: await provider.store.listModels() })));
    return results.flatMap((result) => result.status === "fulfilled" ? result.value.models.map((model) => ({ ref: { providerId: result.value.provider.descriptor.id, recordId: model.id }, label: model.name, providerLabel: result.value.provider.descriptor.label })) : []);
  }

  async assetAssets(selected?: { providerId: string; assetId: string; versionId?: string }): Promise<ContentAssetCatalogItem[]> {
    if (!this.assetProvider) throw new Error("The Assets provider is unavailable. Open Assets after connecting a provider.");
    const { store, descriptor } = this.assetProvider;
    const assets = [...await store.list()];
    if (selected?.versionId && descriptor.id === selected.providerId && store.get) {
      const index = assets.findIndex(item => item.id === selected.assetId);
      const listed = assets[index];
      if (listed && listed.versionId !== selected.versionId) {
        const result = await store.get(selected.assetId);
        if (result.status === "loaded" && result.record.id === selected.assetId) {
          const version = result.record.document.versions.find(item => item.id === selected.versionId);
          if (version) assets[index] = { ...listed, versionId: version.id, byteLength: version.byteLength,
            mimeType: version.mimeType, url: version.url, authoringUrl: assetAuthoringUrl(listed.id, version.id) };
        }
      }
    }
    return assets.map((asset) => ({
      providerId: this.assetProvider!.descriptor.id, assetId: asset.id, label: asset.fileName, ...(asset.versionId && /^[a-f0-9]{64}$/.test(asset.versionId) ? { versionId: asset.versionId } : {}),
      fileName: asset.fileName, mimeType: asset.mimeType, byteLength: asset.byteLength,
      url: asset.url, authoringUrl: asset.authoringUrl, createdAt: asset.createdAt, state: asset.state,
    }));
  }

  async applyInverse(inverseId: string, selectedOwnerIds: readonly string[]): Promise<void> {
    const model = this.requireModel(), target = this.current.entry;
    if (!target) throw new Error("No Entry is open.");
    const entryRequestId = this.entryRequestId;
    const inverse = model.document.presentation?.inverses.find((item) => item.id === inverseId);
    if (!inverse) throw new Error("Inverse relationship is unavailable.");
    await this.flushEditSessions();
    const read = await readContentGraph(this.providers.map((provider) => provider.store));
    if (entryRequestId !== this.entryRequestId || this.current.entry?.id !== target.id || this.current.entry.modelId !== target.modelId) throw new Error("The selected Entry changed before the inverse edit could be applied.");
    if (read.status !== "ready") throw new Error(read.message);
    const ownerSnapshot = read.snapshots.find((snapshot) => snapshot.providerId === inverse.source.providerId);
    const ownerStore = this.providers.find((provider) => provider.descriptor.id === inverse.source.providerId)?.store;
    if (!ownerSnapshot || !ownerStore) throw new Error("The inverse relationship owner provider is unavailable.");
    const owners = ownerSnapshot.entries.filter((entry) => entry.modelId === inverse.source.recordId);
    const targetRef = { providerId: this.provider.descriptor.id, modelId: model.id, recordId: target.id };
    const edits = owners.flatMap((owner) => {
      const field = ownerSnapshot.models.find((item) => item.id === owner.modelId)?.document.fields.find((item) => item.id === inverse.fieldId);
      if (!field || (field.kind !== "reference" && field.kind !== "reference-list")) throw new Error("The inverse owning field is unavailable.");
      const selected = selectedOwnerIds.includes(owner.id);
      const current = field.kind === "reference" ? (owner.values[field.id] ? [owner.values[field.id] as unknown as ContentEntryRef] : []) : (owner.values[field.id] ?? []) as unknown as ContentEntryRef[];
      const wasSelected = current.some((ref) => ref.providerId === targetRef.providerId && ref.modelId === targetRef.modelId && ref.recordId === targetRef.recordId);
      if (wasSelected === selected) return [];
      const targets = selected ? [...current.filter((ref) => ref.recordId !== target.id), targetRef] : current.filter((ref) => ref.recordId !== target.id);
      return [{ owner: { providerId: inverse.source.providerId, modelId: inverse.source.recordId, recordId: owner.id }, fieldId: inverse.fieldId, targets }];
    });
    if (edits.length === 0) return;
    await applyContentInverseMutation(ownerStore, read.snapshots, edits);
    if (ownerStore === this.provider.store && inverse.source.recordId === this.current.model?.id) this.listRequestId++;
    await this.refreshGraph(target, entryRequestId);
  }

  /** History, compare and restore, when the open provider answers the editorial boundary. */
  get editorial(): ContentEditorialBoundary | null {
    const store = this.provider.store as ContentStore & { editorial?: ContentEditorialBoundary };
    return store.editorial ?? null;
  }

  /** The open Entry's provider-qualified identity. */
  entryRef(entry = this.current.entry): ContentEntryRef {
    if (!entry) throw new Error("No Entry is open.");
    return { providerId: this.provider.store.provider.id, modelId: entry.modelId, recordId: entry.id };
  }

  /**
   * Restore a revision as a new working revision. Pending edits are saved
   * first, so the restore is checked against everything already typed.
   */
  async restoreRevision(revisionId: string): Promise<EditorialReceipt> {
    const editorial = this.editorial;
    if (!editorial) throw new Error("This Content provider has no revision history.");
    const entry = this.current.entry;
    if (!entry) throw new Error("No Entry is open.");
    await this.flushEditSessions();
    const ref = this.entryRef(entry);
    const view = await editorial.readEntry({ entry: ref, perspective: "working" });
    const revision = await editorial.readRevision({ entry: ref, revisionId });
    const receipt = await editorial.restoreRevision({ entry: ref, revisionId, expected: view.expected, operationKey: this.idFactory("restore") });
    await this.reloadEntries();
    if (this.current.entry?.id !== entry.id) await this.openEntry(entry.id);
    this.set({ ...this.current, historyNotice: { entryId: entry.id, text: `Restored revision ${revision.sequence} as a new revision.` } });
    return receipt;
  }

  /** Bounded Content-AI, when the open provider offers it. */
  get contentAi(): RemoteContentAi | null {
    const store = this.provider.store as ContentStore & { contentAi?: RemoteContentAi };
    return store.contentAi ?? null;
  }

  /** Prepare a proposal against everything already typed; nothing is written. */
  async prepareAiProposal(instruction: string): Promise<ContentAiPrepareResult> {
    const contentAi = this.contentAi;
    if (!contentAi) throw new Error("Content-AI is unavailable for this provider.");
    const entry = this.current.entry;
    if (!entry) throw new Error("No Entry is open.");
    await this.flushEditSessions();
    const ref = this.entryRef(entry);
    const result = await contentAi.prepare({ entry: ref, instruction });
    this.set({ ...this.current, aiSession: this.newAiSession(entry.id, result) });
    if (result.status === "proposed") writeAiReference(ref, result.proposal.id); else writeAiReference(ref, null);
    return result;
  }

  discardAiProposal(): void {
    const session = this.current.aiSession;
    if (session && this.current.entry?.id === session.entryId) writeAiReference(this.entryRef(), null);
    this.set({ ...this.current, aiSession: null });
  }

  /**
   * After a reload, read the proposal this browser last prepared for the open
   * Entry, with whatever the backend committed for it. No model is called.
   */
  async restoreAiProposal(): Promise<boolean> {
    const contentAi = this.contentAi;
    const entry = this.current.entry;
    if (!contentAi || !entry || this.current.aiSession?.entryId === entry.id) return false;
    const ref = this.entryRef(entry);
    const proposalId = readAiReference(ref);
    if (!proposalId) return false;
    let operation;
    try { operation = await contentAi.read({ proposalId }); }
    catch (error) {
      // Only a proposal this backend no longer knows is forgotten; a transient failure keeps the reference for the next reload.
      if (error instanceof EditorialError && (error.code === "not-found" || error.code === "invalid-request")) writeAiReference(ref, null);
      return false;
    }
    if (this.current.entry?.id !== entry.id || this.current.aiSession?.entryId === entry.id) return false;
    this.set({ ...this.current, aiSession: { ...this.newAiSession(entry.id, { status: "proposed", proposal: operation.proposal }), applied: operation.applied, undone: operation.undone, recovered: operation.undone ? "undo" : operation.applied ? "apply" : null, restored: true } });
    return true;
  }

  /** A candidate frame starts rendering; any earlier acknowledgement stops counting. */
  beginCandidateRender(proposalId: string): number {
    const token = ++this.aiRenderToken;
    this.updateAiSession(proposalId, (session) => ({ ...session, render: { token, status: "rendering", digest: null, message: "" } }));
    return token;
  }

  /** Only the frame's current token can approve, and only for the proposal's exact candidate. */
  recordCandidateRender(token: number, proposalId: string, outcome: { status: "ready"; digest: string } | { status: "failed" | "blocked"; message: string }): void {
    this.updateAiSession(proposalId, (session) => {
      if (session.render.token !== token) return session;
      if (outcome.status === "ready") {
        const proposal = session.result.status === "proposed" ? session.result.proposal : null;
        if (!proposal || outcome.digest !== proposal.candidateDigest) return { ...session, render: { token, status: "failed", digest: null, message: "The rendered candidate is not this proposal's candidate." } };
        return { ...session, render: { token, status: "ready", digest: outcome.digest, message: "" } };
      }
      return { ...session, render: { token, status: outcome.status, digest: null, message: outcome.message } };
    });
  }

  /**
   * Apply or undo a prepared proposal, then show the Entry as stored. A fresh
   * Apply needs the current candidate rendered and the Entry unchanged since
   * Prepare; an operation the backend already committed is recovered instead.
   */
  async runAiProposal(action: "apply" | "undo", proposalId: string): Promise<EditorialReceipt> {
    const contentAi = this.contentAi;
    if (!contentAi) throw new Error("Content-AI is unavailable for this provider.");
    const entry = this.current.entry;
    if (!entry) throw new Error("No Entry is open.");
    const session = this.current.aiSession;
    const proposal = session?.entryId === entry.id && session.result.status === "proposed" && session.result.proposal.id === proposalId ? session.result.proposal : null;
    if (!session || !proposal) throw new Error("This proposal is no longer open; prepare it again.");
    this.updateAiSession(proposalId, (value) => ({ ...value, pending: action === "apply" ? "applying" : "undoing" }));
    try {
      await this.flushEditSessions();
      let outcome;
      if (action === "apply") {
        const approved = session.render.status === "ready" && session.render.digest === proposal.candidateDigest && !aiProposalStale(this.current.entry, proposal);
        if (approved) outcome = await contentAi.apply({ proposalId, renderedCandidate: proposal.candidateDigest });
        else {
          // Without an approved render only a recovery is possible: ask the backend whether this Apply already committed.
          const committed = (await contentAi.read({ proposalId })).applied;
          if (!committed) throw new Error(aiProposalStale(this.current.entry, proposal) ? "The Entry changed after this proposal was prepared; prepare it again." : "Apply needs a successful render of this exact candidate first.");
          outcome = { receipt: committed, recovered: true };
        }
      } else outcome = await contentAi.undo({ proposalId });
      await this.reloadEntries();
      if (this.current.entry?.id !== entry.id) await this.openEntry(entry.id);
      this.set({ ...this.current, historyNotice: { entryId: entry.id, text: action === "apply" ? "Applied the AI proposal as a new revision." : "Undid the AI proposal as a new revision." } });
      this.updateAiSession(proposalId, (value) => ({ ...value, pending: null, recovered: outcome.recovered ? action : null,
        ...(action === "apply" ? { applied: outcome.receipt } : { undone: outcome.receipt }) }));
      return outcome.receipt;
    } catch (error) {
      this.updateAiSession(proposalId, (value) => ({ ...value, pending: null }));
      throw error;
    }
  }

  private newAiSession(entryId: string, result: ContentAiPrepareResult): ContentAiSession {
    return { entryId, result, applied: null, undone: null, recovered: null, restored: false, pending: null, render: { token: ++this.aiRenderToken, status: "rendering", digest: null, message: "" } };
  }

  private updateAiSession(proposalId: string, update: (session: ContentAiSession) => ContentAiSession): void {
    const session = this.current.aiSession;
    if (!session || session.result.status !== "proposed" || session.result.proposal.id !== proposalId) return;
    const next = update(session);
    if (next !== session) this.set({ ...this.current, aiSession: next });
  }

  retrySave(): void {
    if (this.queueStates.entry.status === "error") this.entryQueue?.retry();
  }
  /** Workspace navigation waits for new records as well as queued edits. */
  async flushSessions(): Promise<void> {
    do {
      if (this.entryCreation) await this.entryCreation;
      await this.flushEditSessions();
    } while (this.entryCreation);
  }
  private async flushEditSessions(): Promise<void> {
    const outcomes = await Promise.allSettled([this.entryQueue?.flush()].filter((value): value is Promise<void> => value !== undefined));
    const failures = outcomes.flatMap((outcome) => outcome.status === "rejected" ? [outcome.reason instanceof Error ? outcome.reason.message : "Save failed."] : []);
    if (failures.length) throw new Error(failures.join("; "));
  }

  completeness(entry = this.current.entry) { return entry && this.current.model ? diagnoseContentEntryCompleteness(this.current.model, entry) : []; }

  private async runInitialization(load: () => Promise<ContentInitializationOutcome>): Promise<void> {
    const modelRequestId = ++this.modelRequestId, listRequestId = ++this.listRequestId;
    this.entryRequestId++;
    const generation = ++this.initializationGeneration;
    const current = () => generation === this.initializationGeneration && modelRequestId === this.modelRequestId && listRequestId === this.listRequestId;
    this.set({ ...this.current, phase: "loading", message: "Loading Content library…" });
    try {
      const outcome = await load();
      if (!current()) return;
      if (outcome.status === "ready") {
        const snapshot = await this.provider.store.readAll();
        if (!current()) return;
        if (snapshot.providerId !== this.provider.descriptor.id || snapshot.providerId !== this.provider.store.provider.id) throw new Error("Content snapshot belongs to another provider.");
        this.set({ ...initialState, entryCreationPending: this.entryCreation !== null, providerId: this.provider.descriptor.id, providerLabel: this.provider.descriptor.label, phase: "ready", ...summarizeLibrarySnapshot(snapshot), message: "Content library ready." });
      }
      else if (outcome.status === "recovery-required") this.set({ ...initialState, entryCreationPending: this.entryCreation !== null, providerId: this.provider.descriptor.id, providerLabel: this.provider.descriptor.label, phase: "recovery", models: outcome.models, recoveryMessage: outcome.recovery.message, message: "Recovery required. Source data was preserved." });
      else this.set({ ...initialState, entryCreationPending: this.entryCreation !== null, providerId: this.provider.descriptor.id, providerLabel: this.provider.descriptor.label, phase: "error", message: outcome.error.message });
    } catch (reason) {
      if (!current()) return;
      this.set({ ...initialState, entryCreationPending: this.entryCreation !== null, providerId: this.provider.descriptor.id, providerLabel: this.provider.descriptor.label, phase: "error", message: reason instanceof Error ? reason.message : "Content library initialization failed." });
    }
  }
  private installEntryQueue(record: ContentEntryRecord): void {
    const write = this.sourceOwned
      ? sourceFieldWriter(record, this.provider.descriptor.id, () => this.provider.store.readAll(), this.editorial, () => this.idFactory("source-edit"))
      : (draft: ContentEntryRecord) => this.provider.store.putEntry(draft);
    this.entryQueue = createSaveQueue({ ref: { providerId: this.provider.descriptor.id, recordId: record.id }, initialRecord: record,
      write: ({ record: draft }) => write(draft) });
    this.unsubscribeEntry = this.subscribeQueue(this.entryQueue, "entry");
  }
  private ensureCurrentQueues(): void {
    if (this.current.entry && !this.entryQueue) this.installEntryQueue(this.current.entry);
  }
  private async closeQueues(): Promise<void> {
    const entryQueue = this.entryQueue;
    this.unsubscribeEntry?.(); this.unsubscribeEntry = null;
    this.entryQueue = null;
    this.resetQueueState("entry");
    await entryQueue?.close();
  }

  /**
   * Queue subscriptions deliver `saved` immediately for revision zero. That
   * initial delivery is a load acknowledgement, not an authored save, so the
   * Content route exposes it as pristine. Every later queue transition keeps
   * the normal saved/dirty/saving/error vocabulary.
   */
  private subscribeQueue(queue: SaveQueue<ContentEntryRecord>, slot: "entry"): () => void {
    let initial = true;
    return queue.subscribe((state) => {
      if (initial) {
        initial = false;
        this.resetQueueState(slot);
        this.set({ ...this.current, saveStatus: this.aggregateSaveStatus() });
        return;
      }
      this.queueStates[slot] = { active: true, status: queueStatus(state), error: state.status === "error" ? state.error : null };
      const saveStatus = this.aggregateSaveStatus();
      const errors = Object.values(this.queueStates).flatMap((item) => item.status === "error" && item.error ? [item.error.message] : []);
      this.set({ ...this.current, saveStatus,
        message: saveStatus === "error" ? errors.join("; ") : saveStatus === "saved" ? "All changes saved." : saveStatus === "saving" ? "Saving changes…" : "Unsaved changes." });
    });
  }
  private resetQueueState(slot: "entry"): void { this.queueStates[slot] = { active: false, status: "saved", error: null }; }
  private aggregateSaveStatus(): ContentSaveStatus {
    const states = Object.values(this.queueStates).filter((state) => state.active);
    if (!states.length) return "pristine";
    if (states.some((state) => state.status === "error")) return "error";
    if (states.some((state) => state.status === "saving")) return "saving";
    if (states.some((state) => state.status === "dirty")) return "dirty";
    return "saved";
  }

  /** Records a freshly stored Entry in the open model's list and its counts. */
  private admitEntry(model: ContentModelRecord, entry: ContentEntryRecord): void {
    this.set({
      ...this.current,
      entries: [entry, ...this.current.entries],
      entryCounts: { ...this.current.entryCounts, [model.id]: (this.current.entryCounts[model.id] ?? 0) + 1 },
      ...(diagnoseContentEntryCompleteness(model, entry).length > 0
        ? { incompleteCounts: shiftCount(this.current.incompleteCounts, model.id, 1) }
        : {}),
    });
  }

  private requireModel(): ContentModelRecord { if (!this.current.model) throw new Error("No Content model is open."); return this.current.model; }
  private async refreshModels(): Promise<void> { const models = await this.provider.store.listModels(); const counts = await Promise.all(models.map(async (model) => [model.id, await this.provider.store.countEntries(model.id)] as const)); this.set({ ...this.current, models, modelDescriptions: await this.loadModelDescriptions(models), entryCounts: Object.fromEntries(counts) }); }
  private async loadModelDescriptions(models: readonly ContentModelSummary[]): Promise<Record<string, string>> {
    const pairs = await Promise.all(models.map(async (summary) => { const result = await this.provider.store.getModel(summary.id); return [summary.id, result.status === "loaded" ? result.record.document.description : ""] as const; }));
    return Object.fromEntries(pairs);
  }
  private async refreshGraph(entry: ContentEntryRecord, entryRequestId: number): Promise<void> {
    const read = await readContentGraph(this.providers.map((provider) => provider.store));
    if (entryRequestId !== this.entryRequestId || this.current.entry?.id !== entry.id || this.current.entry.modelId !== entry.modelId) return;
    if (read.status !== "ready") { this.set({ ...this.current, graphStatus: "unavailable", graphMessage: read.message, snapshots: [], incoming: [] }); return; }
    const ref = { providerId: this.provider.descriptor.id, modelId: entry.modelId, recordId: entry.id };
    this.set({ ...this.current, graphStatus: read.index.complete ? "ready" : "unavailable", graphMessage: read.index.complete ? "" : "Some providers or records could not be resolved.", snapshots: read.snapshots, incoming: read.index.incoming(ref).map(({ owner, ordered }) => ({ owner, ordered })) });
  }
  private async refreshPublication(entry: ContentEntryRecord, entryRequestId: number): Promise<void> {
    if (!this.loadActivatedBaseline) { if (entry.lifecycle === "published" && entryRequestId === this.entryRequestId && this.current.entry?.id === entry.id && this.current.entry.modelId === entry.modelId) this.set({ ...this.current, publicationState: "published-baseline-unavailable" }); return; }
    try {
      const snapshots = await this.loadActivatedBaseline();
      if (entryRequestId !== this.entryRequestId || this.current.entry?.id !== entry.id || this.current.entry.modelId !== entry.modelId) return;
      this.baselineAvailable = true;
      this.baselineEntry = snapshots.find((snapshot) => snapshot.providerId === this.provider.descriptor.id)?.entries.find((candidate) => candidate.id === entry.id && candidate.modelId === entry.modelId) ?? null;
      this.set({ ...this.current, publicationState: this.publicationState(this.current.entry) });
    } catch { if (entryRequestId === this.entryRequestId && this.current.entry?.id === entry.id && this.current.entry.modelId === entry.modelId && entry.lifecycle === "published") this.set({ ...this.current, publicationState: "published-baseline-unavailable" }); }
  }
  private publicationState(entry: ContentEntryRecord): ContentAuthoringState["publicationState"] {
    if (entry.lifecycle === "draft") return "draft";
    if (!this.baselineAvailable) return "published-baseline-unavailable";
    return !this.baselineEntry || contentEntryDigest(this.baselineEntry) !== contentEntryDigest(entry) ? "published-pending" : "published";
  }
  private set(state: ContentAuthoringState): void { this.current = state; for (const listener of [...this.listeners]) listener(state); }
}

function errorMessage(cause: unknown): string { return cause instanceof Error ? cause.message : "Unknown provider error."; }

function usedFields(entries: readonly ContentEntryRecord[]): string[] {
  return [...new Set(entries.flatMap((entry) => Object.keys(entry.values)))].sort();
}

/** One coherent read for library metadata; never reused as a write precondition. */
function summarizeLibrarySnapshot(snapshot: ContentSnapshot): Pick<ContentAuthoringState, "models" | "modelDescriptions" | "entryCounts" | "incompleteCounts"> {
  const entries = new Map<string, ContentEntryRecord[]>();
  for (const entry of snapshot.entries) {
    const group = entries.get(entry.modelId) ?? [];
    group.push(entry); entries.set(entry.modelId, group);
  }
  const incompleteCounts: Record<string, number> = {};
  for (const model of snapshot.models) {
    const group = entries.get(model.id) ?? [];
    // scanEntries refuses semantic-invalid records. Preserve its unknown warn
    // count rather than presenting invalid Content as complete.
    if (!group.some(entry => contentEntrySemanticIssue(entry, model))) incompleteCounts[model.id] = incompleteEntryCount(model, group);
  }
  return {
    models: snapshot.models.map(summarizeContentModel).sort(compareContentModelsNewestFirst),
    modelDescriptions: Object.fromEntries(snapshot.models.map(model => [model.id, model.document.description])),
    entryCounts: Object.fromEntries(snapshot.models.map(model => [model.id, entries.get(model.id)?.length ?? 0])),
    incompleteCounts,
  };
}

function incompleteEntryCount(model: ContentModelRecord, entries: readonly ContentEntryRecord[]): number {
  return entries.reduce((total, entry) => total + Number(diagnoseContentEntryCompleteness(model, entry).length > 0), 0);
}

/** Moves one model's tally by an exactly known delta, clamped at zero. */
function shiftCount(counts: Readonly<Record<string, number>>, modelId: string, delta: number): Record<string, number> {
  return { ...counts, [modelId]: Math.max(0, (counts[modelId] ?? 0) + delta) };
}

export function createContentAuthoringController(provider: ContentProvider, options?: { sourceOwned?: boolean; idFactory?: IdFactory; now?: () => string; providers?: readonly ContentProvider[]; assetProvider?: ContentAssetCatalogSource; loadActivatedBaseline?: () => Promise<readonly ContentSnapshot[]> }): ContentAuthoringController {
  return new ContentAuthoringController(provider, options);
}

function entryLabel(entry: ContentEntryRecord, model: ContentModelRecord): string {
  const preferred = model.document.fields.find((field) => field.kind === "text" && (field.key === "title" || field.key === "name")) ?? model.document.fields.find((field) => field.kind === "text");
  const value = preferred && entry.values[preferred.id];
  return typeof value === "string" && value.trim() ? value : `Untitled Entry · ${entry.id}`;
}

/**
 * True once the Entry no longer holds the values the proposal was prepared
 * from: the candidate with each proposed field put back to its prior value.
 */
export function aiProposalStale(entry: ContentEntryRecord | null, proposal: ContentAiProposal): boolean {
  if (!entry || entry.id !== proposal.entry.recordId) return true;
  const base: Record<string, unknown> = { ...proposal.candidate };
  for (const difference of proposal.differences) {
    if (difference.before === undefined) delete base[difference.fieldId]; else base[difference.fieldId] = difference.before;
  }
  return !sameEditorialValue(entry.values, base);
}

/** Per-browser pointer to the last proposal for an Entry, so its outcome survives a reload. */
const aiReferenceKey = (ref: ContentEntryRef) => `zudo-composer.content-ai.${ref.providerId}/${ref.modelId}/${ref.recordId}`;
function readAiReference(ref: ContentEntryRef): string | null {
  try { const value = JSON.parse(globalThis.localStorage?.getItem(aiReferenceKey(ref)) ?? "null") as { proposalId?: unknown } | null; return typeof value?.proposalId === "string" ? value.proposalId : null; } catch { return null; }
}
function writeAiReference(ref: ContentEntryRef, proposalId: string | null): void {
  try {
    if (proposalId) globalThis.localStorage?.setItem(aiReferenceKey(ref), JSON.stringify({ proposalId }));
    else globalThis.localStorage?.removeItem(aiReferenceKey(ref));
  } catch { /* Storage is a convenience; the proposal itself is durable on the server. */ }
}
