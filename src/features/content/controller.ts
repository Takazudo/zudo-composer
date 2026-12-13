import { sourceFieldWriter } from "./source-save";
import {
  CONTENT_FIELD_KINDS,
  createContentEntryRecord,
  createContentModelRecord,
  createContentValueSchema,
  diagnoseContentEntryCompleteness,
  applyContentInverseMutation,
  contentEntryDigest,
  getContentDeletionBlockers,
  readContentGraph,
  summarizeContentModel,
  compareContentModelsNewestFirst,
  contentEntrySemanticIssue,
  type ContentEntryRecord,
  type ContentFieldDefinition,
  type ContentFieldKind,
  type ContentInitializationOutcome,
  type ContentModelKind,
  type ContentModelRecord,
  type ContentModelSummary,
  type ContentMutation,
  type ContentEntryRef,
  type ContentGraphLocation,
  type ContentRecordRef,
  type ContentSnapshot,
  type ContentProvider,
  type ContentStore,
} from "../../content";
import { EditorialError, sameEditorialValue, type ContentAiPrepareResult, type ContentAiProposal, type ContentEditorialBoundary, type EditorialReceipt, type RemoteContentAi } from "../../content/editorial";
import { createUuidIdFactory, type IdFactory } from "../../shared";
import { createSaveQueue, type SaveQueue } from "../../shared/persistence";
import { assetAuthoringUrl, type AssetSummary, type AssetProvider } from "../../assets";

export const CONTENT_ENTRY_PAGE_SIZE = 25;
export type ContentWorkMode = "entries" | "model-fields" | "relationships";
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
  workMode: ContentWorkMode;
  saveStatus: ContentSaveStatus;
  message: string;
  recoveryMessage: string | null;
  graphStatus: "idle" | "ready" | "unavailable";
  graphMessage: string;
  snapshots: readonly ContentSnapshot[];
  incoming: readonly { owner: ContentGraphLocation; ordered: boolean }[];
  publicationState: "draft" | "published" | "published-pending" | "published-baseline-unavailable";
  conflictRecovery: { message: string; canReapply: boolean; authoritativeReady: boolean } | null;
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
  workMode: "entries", saveStatus: "pristine", message: "", recoveryMessage: null, graphStatus: "idle", graphMessage: "", snapshots: [], incoming: [], publicationState: "draft", conflictRecovery: null, historyNotice: null, aiSession: null,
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
  private modelQueue: SaveQueue<ContentModelRecord> | null = null;
  private entryQueue: SaveQueue<ContentEntryRecord> | null = null;
  private unsubscribeModel: (() => void) | null = null;
  private unsubscribeEntry: (() => void) | null = null;
  private readonly queueStates: Record<"model" | "entry", { active: boolean; status: Exclude<ContentSaveStatus, "pristine">; error: Error | null }> = {
    model: { active: false, status: "saved", error: null }, entry: { active: false, status: "saved", error: null },
  };
  private entryCreation: Promise<void> | null = null;
  private modelRequestId = 0;
  private entryRequestId = 0;
  private listRequestId = 0;
  private conflictDraft: { baseModel: ContentModelRecord | null; baseEntry: ContentEntryRecord | null; localModel: ContentModelRecord | null; localEntry: ContentEntryRecord | null; authoritativeModel: ContentModelRecord | null; authoritativeEntry: ContentEntryRecord | null; unreconcilablePaths: readonly string[] } | null = null;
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

  async createModel(name: string, kind: ContentModelKind): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Model name is required.");
    const requestId = ++this.modelRequestId;
    this.entryRequestId++;
    this.set({ ...this.current, modelSelectionPending: true });
    try {
      await this.flushEditSessions();
      if (requestId !== this.modelRequestId) throw new Error("Model selection changed. Model creation was not started.");
      const record = createContentModelRecord({ name: trimmed, kind }, { idFactory: this.idFactory, now: this.now });
      await this.provider.store.putModel(record);
      if (requestId !== this.modelRequestId) {
        await this.refreshModels();
        throw new Error(`Model "${trimmed}" was created. Open it from Content; your newer selection was kept.`);
      }
      // Publish its navigator row only after the selected model is ready.
      await this.openModel(record.id);
      await this.refreshModels();
    } finally {
      if (requestId === this.modelRequestId) this.set({ ...this.current, modelSelectionPending: false });
    }
  }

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
      this.installModelQueue(outcome.record);
      this.set({ ...this.current, phase: "ready", viewId: null, model: outcome.record, entries: page.entries, entry: null,
        usedFieldIds: usedFields(snapshot.entries), nextCursor: page.nextCursor, workMode: "entries", saveStatus: "pristine", message: "Model loaded.",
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

  updateModel(patch: (record: ContentModelRecord) => ContentModelRecord): void {
    const model = this.requireModel();
    const updated = { ...patch(model), updatedAt: this.now() };
    this.modelQueue!.edit(this.modelQueue!.ref, updated);
    this.set({ ...this.current, model: updated, models: this.current.models.map((summary) => summary.id === updated.id ? { ...summary, name: updated.document.name, fieldCount: updated.document.fields.length, updatedAt: updated.updatedAt } : summary) });
  }

  renameModel(name: string): void {
    if (!name.trim()) return;
    this.updateModel((record) => ({ ...record, document: { ...record.document, name } }));
  }

  addField(kind: ContentFieldKind = "text"): void {
    if (!CONTENT_FIELD_KINDS.includes(kind)) throw new Error("Unsupported field kind.");
    const field: ContentFieldDefinition = { id: this.idFactory("content-field"), key: this.uniqueFieldKey("field"), label: "New field", required: false, ...createContentValueSchema(kind, { providerId: this.provider.descriptor.id, recordId: this.requireModel().id }) };
    this.updateModel((record) => ({ ...record, document: { ...record.document, fields: [...record.document.fields, field] } }));
  }

  updateField(fieldId: string, patch: Partial<Pick<ContentFieldDefinition, "key" | "label" | "required" | "kind">>): void {
    const model = this.requireModel();
    const old = model.document.fields.find((field) => field.id === fieldId);
    if (!old) throw new Error("Content field was not found.");
    if (patch.kind && patch.kind !== old.kind && this.current.usedFieldIds.includes(fieldId)) {
      throw new Error("Field kind cannot change while stored Entries use this field.");
    }
    const { kind, ...metadata } = patch;
    const next: ContentFieldDefinition = kind && kind !== old.kind
      ? { id: old.id, key: old.key, label: old.label, required: old.required, ...metadata, ...createContentValueSchema(kind, { providerId: this.provider.descriptor.id, recordId: model.id }) }
      : { ...old, ...metadata };
    this.updateModel((record) => ({ ...record, document: { ...record.document, fields: record.document.fields.map((field) => field.id === fieldId ? next : field) } }));
  }

  moveField(fieldId: string, direction: -1 | 1): void {
    const model = this.requireModel(); const index = model.document.fields.findIndex((field) => field.id === fieldId);
    const target = index + direction; if (index < 0 || target < 0 || target >= model.document.fields.length) return;
    const fields = [...model.document.fields]; [fields[index], fields[target]] = [fields[target]!, fields[index]!];
    this.updateModel((record) => ({ ...record, document: { ...record.document, fields } }));
  }

  async removeField(fieldId: string): Promise<void> {
    const model = this.requireModel();
    await this.flushEditSessions();
    const deletionSnapshot = await this.assertDeletionAllowed({ kind: "field", ref: { providerId: this.provider.descriptor.id, recordId: model.id }, fieldId });
    await this.commitDeletion(deletionSnapshot, [{ kind: "remove-field", modelId: model.id, fieldId }]);
    try {
      const outcome = await this.provider.store.getModel(model.id);
      if (outcome.status !== "loaded") throw new Error("The updated model could not be reloaded.");
      this.installModelQueue(outcome.record);
      const [page, snapshot] = await Promise.all([this.provider.store.pageEntries(model.id, { limit: CONTENT_ENTRY_PAGE_SIZE }), this.provider.store.scanEntries(model.id)]);
      this.set({ ...this.current, model: outcome.record, entries: page.entries, usedFieldIds: usedFields(snapshot.entries), entry: null, nextCursor: page.nextCursor, incompleteCounts: { ...this.current.incompleteCounts, [model.id]: incompleteEntryCount(outcome.record, snapshot.entries) }, message: "Field removed and stored values scrubbed." });
    } catch (cause) { await this.markCommittedStale("Field removal", cause); throw cause; }
  }

  async createEntry(): Promise<void> {
    return this.startEntryCreation();
  }

  /** A Collection Entry copied whole, minus its identity. */
  async duplicateEntry(id: string): Promise<void> {
    return this.startEntryCreation(id);
  }

  private startEntryCreation(sourceId?: string): Promise<void> {
    if (this.entryCreation) return Promise.reject(new Error("Wait for the pending Entry creation to finish."));
    const operation = this.createOrDuplicateEntry(sourceId);
    this.entryCreation = operation;
    void operation.finally(() => {
      if (this.entryCreation !== operation) return;
      this.entryCreation = null;
      this.set({ ...this.current, entryCreationPending: false });
    }).catch(() => undefined);
    return operation;
  }

  private async createOrDuplicateEntry(sourceId?: string): Promise<void> {
    if (this.current.modelSelectionPending) throw new Error("Wait for Content model selection to finish before adding an Entry.");
    const model = this.requireModel();
    const modelRequestId = this.modelRequestId;
    const entryRequestId = this.entryRequestId;
    const selectionMatches = () => modelRequestId === this.modelRequestId && entryRequestId === this.entryRequestId && this.current.model?.id === model.id;
    if (model.document.kind === "single" && (sourceId || this.current.entries.length > 0)) throw new Error("A Single model has exactly one Entry workspace.");
    this.set({ ...this.current, entryCreationPending: true });
    await this.flushEditSessions();
    let values: ContentEntryRecord["values"] = {};
    if (sourceId) {
      const outcome = await this.provider.store.getEntry(sourceId);
      if (outcome.status !== "loaded") throw new Error(outcome.status === "not-found" ? "Entry was not found." : "This Entry is unreadable and has been preserved.");
      if (outcome.record.modelId !== model.id) throw new Error("Entry does not belong to the open Content model.");
      values = structuredClone(outcome.record.values);
    }
    if (!selectionMatches()) throw new Error("Content selection changed. Entry creation was not started.");
    const entry = createContentEntryRecord(model.id, values, { idFactory: this.idFactory, now: this.now });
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
    this.set({ ...this.current, entry: outcome.record, workMode: "entries", saveStatus: this.aggregateSaveStatus(), message: "Entry loaded.", graphStatus: "idle", graphMessage: "", snapshots: [], incoming: [], publicationState: outcome.record.lifecycle === "draft" ? "draft" : "published-baseline-unavailable" });
    void this.refreshGraph(outcome.record, requestId);
    void this.refreshPublication(outcome.record, requestId);
  }

  async inspectSchema(): Promise<void> {
    this.entryRequestId++;
    if (this.entryQueue) {
      const queue = this.entryQueue;
      await queue.flush();
      this.unsubscribeEntry?.(); this.unsubscribeEntry = null;
      this.entryQueue = null;
      await queue.close();
      this.resetQueueState("entry");
    }
    this.set({ ...this.current, entry: null, workMode: "model-fields", saveStatus: this.aggregateSaveStatus(), message: "Model fields ready." });
  }

  browseEntries(): void {
    this.set({ ...this.current, workMode: "entries", message: "Entries ready." });
  }

  async inspectRelationships(): Promise<void> {
    const entryRequestId = this.entryRequestId, modelRequestId = this.modelRequestId, modelId = this.current.model?.id;
    await this.flushEditSessions();
    if (this.current.entry) await this.refreshGraph(this.current.entry, this.entryRequestId);
    if (entryRequestId !== this.entryRequestId || modelRequestId !== this.modelRequestId || modelId !== this.current.model?.id) return;
    this.set({ ...this.current, workMode: "relationships", message: "Relationships ready." });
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

  updateModelDescription(description: string): void {
    this.updateModel((record) => ({ ...record, document: { ...record.document, description } }));
    const model = this.requireModel();
    this.set({ ...this.current, modelDescriptions: { ...this.current.modelDescriptions, [model.id]: description } });
  }

  replaceField(fieldId: string, next: ContentFieldDefinition): void {
    this.requireModel();
    if (next.id !== fieldId) throw new Error("Field identity cannot change.");
    this.updateModel((record) => ({ ...record, document: { ...record.document, fields: record.document.fields.map((field) => field.id === fieldId ? structuredClone(next) : field) } }));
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

  async requestUnpublish(): Promise<void> {
    const entry = this.current.entry;
    if (!entry) throw new Error("No Entry is open.");
    if (entry.lifecycle === "draft") return;
    await this.flushEditSessions();
    const snapshot = await this.provider.store.readAll();
    await this.provider.store.transact({ expectedMutationToken: snapshot.mutationToken, operations: [{ kind: "unpublish-entry", id: entry.id }] });
    await this.reloadEntries();
    if (this.current.entry?.id !== entry.id) await this.openEntry(entry.id);
  }

  async deleteEntry(id: string): Promise<void> {
    await this.flushEditSessions();
    const stored = this.current.entry?.id === id ? { status: "loaded" as const, record: this.current.entry } : await this.provider.store.getEntry(id);
    const modelId = stored.status === "loaded" ? stored.record.modelId : this.requireModel().id;
    const deletionSnapshot = await this.assertDeletionAllowed({ kind: "entry", ref: { providerId: this.provider.descriptor.id, modelId, recordId: id } });
    await this.commitDeletion(deletionSnapshot, [{ kind: "delete-entry", id }]);
    try {
      const model = this.current.model;
      const snapshot = model ? await this.provider.store.scanEntries(model.id) : null;
      this.set({ ...this.current, entries: this.current.entries.filter((entry) => entry.id !== id), entry: this.current.entry?.id === id ? null : this.current.entry,
        usedFieldIds: snapshot ? usedFields(snapshot.entries) : this.current.usedFieldIds,
        entryCounts: model ? { ...this.current.entryCounts, [model.id]: Math.max(0, (this.current.entryCounts[model.id] ?? 1) - 1) } : this.current.entryCounts,
        incompleteCounts: model && snapshot ? { ...this.current.incompleteCounts, [model.id]: incompleteEntryCount(model, snapshot.entries) } : this.current.incompleteCounts,
        message: "Entry deleted." });
      this.ensureCurrentQueues();
    } catch (cause) { await this.markCommittedStale("Entry deletion", cause); throw cause; }
  }

  async deleteModel(id: string): Promise<void> {
    await this.flushEditSessions();
    const snapshot = await this.assertDeletionAllowed({ kind: "model", ref: { providerId: this.provider.descriptor.id, recordId: id } });
    await this.commitDeletion(snapshot, [{ kind: "delete-model", id }]);
    try {
      await this.refreshModels();
      const entryCounts = { ...this.current.entryCounts }; delete entryCounts[id];
      const incompleteCounts = { ...this.current.incompleteCounts }; delete incompleteCounts[id];
      const deletingCurrentModel = this.current.model?.id === id;
      this.set({ ...this.current, entryCounts, incompleteCounts, model: deletingCurrentModel ? null : this.current.model, entries: deletingCurrentModel ? [] : this.current.entries, usedFieldIds: deletingCurrentModel ? [] : this.current.usedFieldIds, entry: deletingCurrentModel ? null : this.current.entry, workMode: "entries", message: "Model and its Entries deleted." });
      this.ensureCurrentQueues();
    } catch (cause) { await this.markCommittedStale("Model deletion", cause); throw cause; }
  }

  retrySave(): void {
    if (this.conflictDraft) { void this.reloadConflictAuthoritative(); return; }
    if (this.queueStates.entry.status === "error") this.entryQueue?.retry();
    if (this.queueStates.model.status === "error") this.modelQueue?.retry();
  }
  /** Workspace navigation waits for new records as well as queued edits. */
  async flushSessions(): Promise<void> {
    do {
      if (this.entryCreation) await this.entryCreation;
      await this.flushEditSessions();
    } while (this.entryCreation);
  }
  private async flushEditSessions(): Promise<void> {
    if (this.conflictDraft) throw new Error(this.current.conflictRecovery?.message ?? "Resolve the Content conflict before leaving this workspace.");
    const outcomes = await Promise.allSettled([this.entryQueue?.flush(), this.modelQueue?.flush()].filter((value): value is Promise<void> => value !== undefined));
    const failures = outcomes.flatMap((outcome) => outcome.status === "rejected" ? [outcome.reason instanceof Error ? outcome.reason.message : "Save failed."] : []);
    if (failures.length) throw new Error(failures.join("; "));
  }

  completeness(entry = this.current.entry) { return entry && this.current.model ? diagnoseContentEntryCompleteness(this.current.model, entry) : []; }

  discardConflictDraft(): void {
    if (!this.conflictDraft) return;
    if (!this.current.conflictRecovery?.authoritativeReady) throw new Error("Load the latest provider records before discarding your draft.");
    this.conflictDraft = null;
    this.set({ ...this.current, conflictRecovery: null, saveStatus: "pristine", message: "Loaded the latest provider records." });
    this.ensureCurrentQueues();
  }

  reconcileConflictDraft(): void {
    const recovery = this.conflictDraft;
    if (!recovery) return;
    if (!this.current.conflictRecovery?.authoritativeReady) throw new Error("Load the latest provider records before reapplying your draft.");
    if ((recovery.localModel && !recovery.authoritativeModel) || (recovery.localEntry && !recovery.authoritativeEntry)) throw new Error("The provider deleted this record. Use latest, then recreate it explicitly if needed.");
    const modelMerge = recovery.baseModel && recovery.localModel && recovery.authoritativeModel ? mergeConflictRecord(recovery.baseModel, recovery.localModel, recovery.authoritativeModel, "/model") : { status: "merged" as const, value: recovery.authoritativeModel };
    const entryMerge = recovery.baseEntry && recovery.localEntry && recovery.authoritativeEntry ? mergeConflictRecord(recovery.baseEntry, recovery.localEntry, recovery.authoritativeEntry, "/entry") : { status: "merged" as const, value: recovery.authoritativeEntry };
    const conflicts = [...(modelMerge.status === "conflict" ? modelMerge.paths : []), ...(entryMerge.status === "conflict" ? entryMerge.paths : [])];
    if (conflicts.length) throw new Error(`Your draft and the provider both changed ${conflicts.join(", ")}. Use latest, then re-edit those values manually.`);
    if (modelMerge.status === "conflict" || entryMerge.status === "conflict") throw new Error("Your draft cannot be reconciled safely. Use latest, then re-edit manually.");
    const model = modelMerge.value, entry = entryMerge.value;
    this.listRequestId++;
    this.conflictDraft = null;
    this.set({ ...this.current, model, entry, entries: this.current.entries.map((item) => entry && item.id === entry.id ? entry : item), conflictRecovery: null, saveStatus: "pristine", message: "Reapplying your draft over the latest provider records…" });
    if (model) { this.installModelQueue(recovery.authoritativeModel!); if (JSON.stringify(model) !== JSON.stringify(recovery.authoritativeModel)) this.modelQueue!.edit(this.modelQueue!.ref, model); }
    if (entry) { this.installEntryQueue(recovery.authoritativeEntry!); if (JSON.stringify(entry) !== JSON.stringify(recovery.authoritativeEntry)) this.entryQueue!.edit(this.entryQueue!.ref, entry); }
  }

  async reloadConflictAuthoritative(): Promise<void> {
    const recovery = this.conflictDraft;
    if (!recovery) return;
    const listRequestId = ++this.listRequestId;
    try {
      const before = await this.provider.store.readAll();
      const selectedModelId = recovery.localModel?.id ?? this.current.model?.id;
      const selectedEntryId = recovery.localEntry?.id ?? this.current.entry?.id;
      const page = selectedModelId ? await this.provider.store.pageEntries(selectedModelId, { limit: CONTENT_ENTRY_PAGE_SIZE }) : { entries: [] };
      const snapshot = await this.provider.store.readAll();
      if (listRequestId !== this.listRequestId || recovery !== this.conflictDraft) return;
      if (before.providerId !== snapshot.providerId || before.mutationToken !== snapshot.mutationToken) throw new Error("Content changed again while the authoritative page was loading.");
      const authoritativeModel = snapshot.models.find((record) => record.id === selectedModelId) ?? null;
      const authoritativeEntry = snapshot.entries.find((record) => record.id === selectedEntryId && record.modelId === selectedModelId) ?? null;
      const allEntries = authoritativeModel ? snapshot.entries.filter((record) => record.modelId === authoritativeModel.id) : [];
      const entries = authoritativeModel ? page.entries : [];
      const modelMerge = recovery.baseModel && recovery.localModel && authoritativeModel ? mergeConflictRecord(recovery.baseModel, recovery.localModel, authoritativeModel, "/model") : null;
      const entryMerge = recovery.baseEntry && recovery.localEntry && authoritativeEntry ? mergeConflictRecord(recovery.baseEntry, recovery.localEntry, authoritativeEntry, "/entry") : null;
      const unreconcilablePaths = [...(modelMerge?.status === "conflict" ? modelMerge.paths : []), ...(entryMerge?.status === "conflict" ? entryMerge.paths : [])];
      this.conflictDraft = { ...recovery, authoritativeModel, authoritativeEntry, unreconcilablePaths };
      const canReapply = (!recovery.localModel || authoritativeModel !== null) && (!recovery.localEntry || authoritativeEntry !== null) && unreconcilablePaths.length === 0;
      this.set({ ...this.current, phase: "ready", models: snapshot.models.map(summarizeContentModel), modelDescriptions: Object.fromEntries(snapshot.models.map((record) => [record.id, record.document.description])),
        entryCounts: Object.fromEntries(snapshot.models.map((record) => [record.id, snapshot.entries.filter((entry) => entry.modelId === record.id).length])),
        incompleteCounts: Object.fromEntries(snapshot.models.map((record) => [record.id, incompleteEntryCount(record, snapshot.entries.filter((entry) => entry.modelId === record.id))])),
        model: authoritativeModel, entry: authoritativeEntry, entries,
        usedFieldIds: usedFields(allEntries), nextCursor: authoritativeModel ? page.nextCursor : undefined,
        conflictRecovery: { message: unreconcilablePaths.length ? `Content changed in the provider. Array changes at ${unreconcilablePaths.join(", ")} cannot be reconciled safely; use latest and re-edit manually.` : "Content changed in the provider. The latest records are loaded; choose whether to use them or explicitly reapply your preserved draft.", canReapply, authoritativeReady: true },
        saveStatus: "error", message: "Content conflict requires an explicit choice." });
    } catch (cause) {
      if (listRequestId !== this.listRequestId || recovery !== this.conflictDraft) return;
      this.set({ ...this.current, saveStatus: "error", conflictRecovery: { message: `Content changed, but the latest provider records could not be loaded: ${errorMessage(cause)}`, canReapply: false, authoritativeReady: false }, message: "Retry loading the latest Content before resolving the conflict." });
    }
  }

  private async runInitialization(load: () => Promise<ContentInitializationOutcome>): Promise<void> {
    const modelRequestId = ++this.modelRequestId, listRequestId = ++this.listRequestId;
    this.entryRequestId++;
    this.conflictDraft = null;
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
  private installModelQueue(record: ContentModelRecord): void {
    this.unsubscribeModel?.(); void this.modelQueue?.close();
    this.modelQueue = createSaveQueue({ ref: { providerId: this.provider.descriptor.id, recordId: record.id }, initialRecord: record,
      write: ({ record: draft }) => this.provider.store.putModel(draft) });
    this.unsubscribeModel = this.subscribeQueue(this.modelQueue, "model");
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
    if (this.current.model && !this.modelQueue) this.installModelQueue(this.current.model);
    if (this.current.entry && !this.entryQueue) this.installEntryQueue(this.current.entry);
  }
  private async closeQueues(): Promise<void> {
    const entryQueue = this.entryQueue;
    const modelQueue = this.modelQueue;
    this.unsubscribeEntry?.(); this.unsubscribeEntry = null;
    this.unsubscribeModel?.(); this.unsubscribeModel = null;
    this.entryQueue = null;
    this.modelQueue = null;
    this.resetQueueState("entry"); this.resetQueueState("model");
    await entryQueue?.close(); await modelQueue?.close();
  }

  /**
   * Queue subscriptions deliver `saved` immediately for revision zero. That
   * initial delivery is a load acknowledgement, not an authored save, so the
   * Content route exposes it as pristine. Every later queue transition keeps
   * the normal saved/dirty/saving/error vocabulary.
   */
  private subscribeQueue<TRecord extends ContentModelRecord | ContentEntryRecord>(queue: SaveQueue<TRecord>, slot: "model" | "entry"): () => void {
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
  private resetQueueState(slot: "model" | "entry"): void { this.queueStates[slot] = { active: false, status: "saved", error: null }; }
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
  private uniqueFieldKey(base: string): string { const keys = new Set(this.requireModel().document.fields.map((field) => field.key)); let key = base; let i = 2; while (keys.has(key)) key = `${base}${i++}`; return key; }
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
  private async assertDeletionAllowed(target: Parameters<typeof getContentDeletionBlockers>[1]): Promise<ContentSnapshot> {
    if (this.providers.length !== 1) throw new Error("Deletion was not attempted because registered Content providers cannot share an atomic transaction.");
    if (this.provider.store.transactionScope !== "provider") throw new Error("This Content provider cannot bind deletion to an atomic mutation token. No destructive mutation was attempted.");
    const graph = await readContentGraph(this.providers.map((provider) => provider.store));
    if (graph.status !== "ready") throw new Error(`${graph.message} Deletion was not attempted.`);
    if (!graph.index.complete) throw new Error("The complete Content graph has unresolved providers or records. Deletion was not attempted.");
    const blockers = getContentDeletionBlockers(graph.index, target);
    if (blockers.length) throw new Error(`${blockers.map((blocker) => blocker.message).join(" ")} Deletion was not attempted.`);
    const snapshot = graph.snapshots[0];
    if (!snapshot || snapshot.providerId !== this.provider.store.provider.id) throw new Error("The owning Content provider was absent from the verified graph. Deletion was not attempted.");
    return snapshot;
  }
  private async commitDeletion(snapshot: ContentSnapshot, operations: ContentMutation["operations"]): Promise<void> {
    const draft = { baseModel: snapshot.models.find((record) => record.id === this.current.model?.id) ?? null, baseEntry: snapshot.entries.find((record) => record.id === this.current.entry?.id) ?? null,
      localModel: this.current.model, localEntry: this.current.entry, authoritativeModel: null, authoritativeEntry: null, unreconcilablePaths: [] };
    try {
      await this.closeQueues();
      await this.provider.store.transact({ expectedMutationToken: snapshot.mutationToken, operations });
      this.listRequestId++;
    } catch (cause) {
      this.conflictDraft = draft;
      await this.reloadConflictAuthoritative();
      throw new Error(`Content deletion was not committed: ${errorMessage(cause)} Your draft was preserved for explicit conflict resolution.`, { cause });
    }
  }
  private async markCommittedStale(action: string, cause: unknown): Promise<void> {
    await this.closeQueues().catch(() => undefined);
    this.conflictDraft = null;
    this.modelRequestId++; this.entryRequestId++; this.listRequestId++; this.initializationGeneration++;
    this.set({ ...this.current, phase: "error", conflictRecovery: null, saveStatus: "error", message: `${action} committed, but the authoritative Content view could not be reloaded: ${errorMessage(cause)} Retry to reload it. No stale edit session was restored.` });
  }
  private set(state: ContentAuthoringState): void { this.current = state; for (const listener of [...this.listeners]) listener(state); }
}

function errorMessage(cause: unknown): string { return cause instanceof Error ? cause.message : "Unknown provider error."; }

type MergeResult<T> = { status: "merged"; value: T } | { status: "conflict"; paths: string[] };

function mergeConflictRecord<T>(base: T, local: T, authoritative: T, path: string): MergeResult<T> {
  if (sameValue(local, authoritative)) return { status: "merged", value: structuredClone(local) };
  if (sameValue(local, base)) return { status: "merged", value: structuredClone(authoritative) };
  if (sameValue(authoritative, base)) return { status: "merged", value: structuredClone(local) };
  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(authoritative)) return mergeStableArray(base, local, authoritative, path) as MergeResult<T>;
  if (!isPlainObject(base) || !isPlainObject(local) || !isPlainObject(authoritative)) return { status: "conflict", paths: [path || "/"] };
  const merged: Record<string, unknown> = {};
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(authoritative), ...Object.keys(local), ...Object.keys(base)])) {
    const childPath = `${path}/${escapePointerSegment(key)}`;
    const baseHas = key in base, localHas = key in local, authoritativeHas = key in authoritative;
    const providerMetadata = (path === "/model" && key === "updatedAt") || (path === "/entry" && (key === "updatedAt" || key === "generation"));
    if (providerMetadata) { if (authoritativeHas) merged[key] = structuredClone(authoritative[key]); continue; }
    if (!baseHas) {
      if (localHas && authoritativeHas && !sameValue(local[key], authoritative[key])) conflicts.push(childPath);
      else if (localHas || authoritativeHas) merged[key] = structuredClone(localHas ? local[key] : authoritative[key]);
      continue;
    }
    if (!localHas && !authoritativeHas) continue;
    if (!localHas) { if (!sameValue(authoritative[key], base[key])) conflicts.push(childPath); continue; }
    if (!authoritativeHas) { if (!sameValue(local[key], base[key])) conflicts.push(childPath); continue; }
    const child = mergeConflictRecord(base[key], local[key], authoritative[key], childPath);
    if (child.status === "conflict") conflicts.push(...child.paths); else merged[key] = child.value;
  }
  return conflicts.length ? { status: "conflict", paths: [...new Set(conflicts)] } : { status: "merged", value: merged as T };
}

function mergeStableArray(base: unknown[], local: unknown[], authoritative: unknown[], path: string): MergeResult<unknown[]> {
  const keyed = [base, local, authoritative].map((values) => keyArray(values, path));
  if (keyed.some((value) => value === null)) return { status: "conflict", paths: [path || "/"] };
  const [baseKeyed, localKeyed, authoritativeKeyed] = keyed as [KeyedArray, KeyedArray, KeyedArray];
  const merged = new Map<string, unknown>(), conflicts: string[] = [];
  for (const key of new Set([...baseKeyed.order, ...localKeyed.order, ...authoritativeKeyed.order])) {
    const baseHas = baseKeyed.items.has(key), localHas = localKeyed.items.has(key), authoritativeHas = authoritativeKeyed.items.has(key);
    const childPath = `${path}/${escapePointerSegment(key)}`;
    if (!baseHas) {
      if (localHas && authoritativeHas && !sameValue(localKeyed.items.get(key), authoritativeKeyed.items.get(key))) conflicts.push(childPath);
      else merged.set(key, structuredClone(localHas ? localKeyed.items.get(key) : authoritativeKeyed.items.get(key)));
      continue;
    }
    if (!localHas && !authoritativeHas) continue;
    if (!localHas) { if (!sameValue(authoritativeKeyed.items.get(key), baseKeyed.items.get(key))) conflicts.push(childPath); continue; }
    if (!authoritativeHas) { if (!sameValue(localKeyed.items.get(key), baseKeyed.items.get(key))) conflicts.push(childPath); continue; }
    const child = mergeConflictRecord(baseKeyed.items.get(key), localKeyed.items.get(key), authoritativeKeyed.items.get(key), childPath);
    if (child.status === "conflict") conflicts.push(...child.paths); else merged.set(key, child.value);
  }
  if (conflicts.length) return { status: "conflict", paths: [...new Set(conflicts)] };
  const order = mergeArrayOrder(baseKeyed.order, localKeyed.order, authoritativeKeyed.order, new Set(merged.keys()));
  return order ? { status: "merged", value: order.map((key) => merged.get(key)) } : { status: "conflict", paths: [path || "/"] };
}

interface KeyedArray { order: string[]; items: Map<string, unknown> }
function keyArray(values: unknown[], path: string): KeyedArray | null {
  const order: string[] = [], items = new Map<string, unknown>();
  for (const value of values) {
    const key = stableArrayKey(value, path);
    if (!key || items.has(key)) return null;
    order.push(key); items.set(key, value);
  }
  return { order, items };
}
function stableArrayKey(value: unknown, path: string): string | null {
  if (!isPlainObject(value)) return null;
  if (path.startsWith("/model/") && typeof value.id === "string" && value.id) return `id:${JSON.stringify(value.id)}`;
  if (path.startsWith("/entry/values/") && typeof value.providerId === "string" && typeof value.modelId === "string" && typeof value.recordId === "string") return `ref:${JSON.stringify([value.providerId, value.modelId, value.recordId])}`;
  return null;
}
function mergeArrayOrder(base: string[], local: string[], authoritative: string[], retained: Set<string>): string[] | null {
  const edges = new Map<string, Set<string>>([...retained].map((key) => [key, new Set()]));
  const baseKeys = new Set(base);
  const reordered = (order: string[]) => {
    const common = new Set(order.filter((key) => baseKeys.has(key) && retained.has(key)));
    return !sameValue(base.filter((key) => common.has(key)), order.filter((key) => common.has(key)));
  };
  const localReordered = reordered(local), authoritativeReordered = reordered(authoritative);
  const addEdges = (order: string[], additionsOnly: boolean) => {
    const present = order.filter((key) => retained.has(key));
    for (let index = 1; index < present.length; index++) {
      const from = present[index - 1]!, to = present[index]!;
      if (!additionsOnly || !baseKeys.has(from) || !baseKeys.has(to)) edges.get(from)!.add(to);
    }
  };
  if (!localReordered && !authoritativeReordered) addEdges(base, false);
  if (localReordered) addEdges(local, false);
  if (authoritativeReordered) addEdges(authoritative, false);
  addEdges(local, true); addEdges(authoritative, true);
  const priority = [...new Set([...local, ...authoritative, ...base])].filter((key) => retained.has(key));
  const result: string[] = [];
  while (result.length < retained.size) {
    const next = priority.find((key) => !result.includes(key) && [...edges].every(([from, targets]) => result.includes(from) || !targets.has(key)));
    if (!next) return null;
    result.push(next);
  }
  return result;
}

function sameValue(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }
function escapePointerSegment(value: string): string { return value.replaceAll("~", "~0").replaceAll("/", "~1"); }

function isPlainObject(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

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
