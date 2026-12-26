// What Assets shows and what can be done there: the open list, the file
// beside it, uploads on their way. It outlives the view, so the open folder and
// a running upload are still there after a look at another part of the editor.

import { batch, computed, signal, type ReadonlySignal, type Ref, type Scope, type Signal } from "@takazudo/zfb/zudo-react";
import { ASSET_ACCEPT, ASSET_TYPES, type AssetFolder, type AssetProvider, type AssetRecord, type AssetSummary, type SiteFile } from "../../../assets";
import { derive, distinct, memo } from "../../../components/reactive";
import { freshUse } from "../../../features/assets/asset-use";
import { createAssetDimensions, type AssetDimensionStore } from "../../../features/assets/assets-dimensions";
import { IMAGE_TYPES, isAssetImage } from "../../../features/assets/assets-format";
import {
  fileHref, fileVersions, homeScope, inScope, isTrashed, libraryKey, listFiles, projectFiles, readableAddress, SCOPE_NAMES,
  type FileKind, type FileOrder, type FileScope, type FileVersion, type LibraryFile, type ProjectFile,
} from "../../../features/assets/files";
import { createAssetLibrary, takesFiles, versionedAssetStore, type AssetLibrary } from "../../../features/assets/library";
import { adoptSiteFile, downloadFile } from "../../../features/assets/transfer";
import { createProjectAssetUsageInspection } from "../../../site-project/assets/usage";
import { ASSET_PERSISTENCE_CHANNEL } from "../../persistence-channels";
import type { ProductionProviderIntegration } from "../../provider-integration";
import type { ActionResult } from "../entry-actions";
import { changedFields, type EntryValues } from "../entry-drafts";
import { projectEntry } from "../entry-refs";
import { createPlaceNames } from "../place-names";
import type { StudioState } from "../studio-state";
import { fillSlot, type ContentSlot } from "./content-slots";
import { createDrawnPages, type DrawnPages } from "./drawn-pages";
import { findFileUses, movePins, type FileUse } from "./file-uses";
import { createUploadQueue, type UploadQueue } from "./upload-queue";

export type FileView = "grid" | "list";

export interface SiteFilesState {
  readonly status: "reading" | "ready" | "failed";
  readonly files: readonly SiteFile[];
  /** The host has more files than were listed. */
  readonly truncated: boolean;
}

export interface AssetsState {
  readonly studio: StudioState;
  readonly provider: AssetProvider;
  readonly library: AssetLibrary;
  /** Whether Assets is what the editor shows now. */
  readonly open: ReadonlySignal<boolean>;
  readonly files: ReadonlySignal<readonly ProjectFile[]>;
  readonly folders: ReadonlySignal<readonly AssetFolder[]>;
  readonly siteFiles: ReadonlySignal<SiteFilesState>;
  /** The open list and what narrows it. */
  readonly where: ReadonlySignal<FileScope>;
  readonly title: ReadonlySignal<string>;
  readonly query: Signal<string>;
  readonly kind: Signal<FileKind>;
  readonly order: Signal<FileOrder>;
  readonly narrowed: ReadonlySignal<boolean>;
  readonly view: Signal<FileView>;
  readonly rows: ReadonlySignal<readonly ProjectFile[]>;
  /** How many files a list holds; undefined while the places that decide it are still being read. */
  count(scope: FileScope): number | undefined;
  /** Where the file shows; undefined while nobody can tell. */
  usesOf(file: ProjectFile): readonly FileUse[] | undefined;
  /** Whether the places that show the files are still being read. */
  readonly looking: ReadonlySignal<boolean>;
  versionsOf(file: ProjectFile): readonly FileVersion[];
  readonly selected: ReadonlySignal<ProjectFile | undefined>;
  /** Where the window has room for one pane, whether the file shows instead of the list. */
  readonly details: ReadonlySignal<boolean>;
  /** Several files at once: whether files are being picked, and which. */
  readonly picking: Signal<boolean>;
  readonly picked: ReadonlySignal<readonly LibraryFile[]>;
  pick(files: readonly ProjectFile[], on: boolean): void;
  stopPicking(): void;
  readonly uploads: UploadQueue;
  /** Something other than an upload is being written. */
  readonly busy: ReadonlySignal<boolean>;
  /** How far a replacement is; empty when there is none. */
  readonly replacing: ReadonlySignal<string>;
  /** Why the last action that no dialog speaks for did not work. */
  readonly problem: Signal<string | null>;
  readonly dimensions: AssetDimensionStore;
  /** The two controls that open the computer's own file dialog. */
  readonly uploadInput: Ref<HTMLInputElement>;
  readonly replaceInput: Ref<HTMLInputElement>;
  /** How far the list was scrolled when it was left. */
  readonly scrolled: { current: number };
  openScope(scope: FileScope): void;
  clearFilters(): void;
  select(key: string): void;
  /** From the file back to the list. */
  back(): void;
  /** One step back towards the plain list. False when there is nothing left to close. */
  stepBack(): boolean;
  /** Reads what changed since the files were last looked at. */
  refresh(): void;
  browse(): void;
  /** Also while the library is still being read: what comes meanwhile waits for it. */
  canAdd(): boolean;
  add(files: readonly File[]): void;
  askReplace(file: LibraryFile): void;
  /** Takes what the computer's dialog gave for the file asked about last. */
  replace(picked: File): Promise<void>;
  /** Keeps what the image editor made of the file as it was when the editor opened, in its place or beside it. */
  saveEdited(file: LibraryFile, image: Blob, mode: "replace" | "copy"): Promise<AssetRecord>;
  askTrash(files: readonly LibraryFile[]): void;
  restore(files: readonly LibraryFile[]): Promise<void>;
  askTrashFolder(folder: AssetFolder): void;
  restoreFolder(folder: AssetFolder): Promise<void>;
  download(file: ProjectFile, version?: { readonly url: string; readonly name: string; readonly mimeType: string }): Promise<void>;
  /** Puts a file into Content as an unsaved edit and opens it there. */
  use(file: ProjectFile, slot: ContentSlot): ActionResult;
  openUse(file: ProjectFile, use: FileUse): void;
  /** Shows a file in its own list after something was done to it. */
  reveal(key: string, scope?: FileScope): void;
}

export interface AssetsStateOptions {
  readonly scope: Scope;
  readonly studio: StudioState;
  readonly provider: AssetProvider;
  readonly integration: Pick<ProductionProviderIntegration, "componentProvider" | "getCurrentSiteProject" | "hostPages" | "sessions" | "subscribeChanges" | "workspace">;
}

const VIEW_KEY = "zudo-composer.assets.view";
const NO_USES: readonly FileUse[] = [];
const NO_FOLDERS: readonly AssetFolder[] = [];
const IMAGE_ACCEPT = ASSET_TYPES.filter((type) => type.startsWith("image/")).join(",");

const reasonOf = (cause: unknown) => (cause instanceof Error ? cause.message : "It did not work. Try again.");
const attempt = (run: () => Promise<unknown>): ActionResult => run().then(() => null, reasonOf);
const several = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

export function createAssetsState({ scope, studio, provider, integration }: AssetsStateOptions): AssetsState {
  const { frame, site } = studio;
  const providerId = provider.descriptor.id;
  const gone = () => scope.abortSignal.aborted;

  // --- What must not be cut off ------------------------------------------------
  const underway = new Set<Promise<unknown>>();
  const session = integration.sessions.register(
    { feature: "Assets", providerId, ...(integration.workspace.id === undefined ? {} : { workspaceId: integration.workspace.id }) },
    { flush: async () => { while (underway.size > 0) await Promise.allSettled(underway); } },
  );
  scope.onCleanup(session.detach);
  /** Leaving the editor or opening another workspace waits for the work, and closing the tab asks first. */
  const uncut = <T>(work: Promise<T>): Promise<T> => {
    underway.add(work);
    const done = () => { underway.delete(work); };
    work.then(done, done);
    session.changed();
    void session.retry();
    return work;
  };

  const own = createAssetLibrary(provider, createProjectAssetUsageInspection({
    // An upload on its way does not change what the project uses.
    readProject: async () => { const read = await integration.getCurrentSiteProject({ flushSessions: false }); if (read.status !== "ready") throw read.error; return read.project; },
    catalog: integration.componentProvider.catalog,
    assetStore: versionedAssetStore(provider),
  }));
  const library: AssetLibrary = { ...own, upload: (file, folderId) => uncut(own.upload(file, folderId)) };
  const open = computed(() => studio.mode.value === "assets");
  const entered = distinct(scope, () => open.value);
  const folders = computed(() => library.state.value.snapshot?.folders ?? NO_FOLDERS);
  const siteFiles = signal<SiteFilesState>({ status: provider.siteFiles ? "reading" : "ready", files: [], truncated: false });
  const drawn = signal<DrawnPages | null>(null);
  const drawing = signal(false);
  const readable = (url: string) => readableAddress(provider, url);
  const files = derive(() => [library.state.value.records, siteFiles.value.files], (records, own) => projectFiles(records, own, readable));

  // --- Uses -----------------------------------------------------------------
  const names = createPlaceNames(integration.componentProvider.manifest, studio.presentation.components);
  const stored = derive(() => [library.state.value.snapshot, library.state.value.records], (snapshot, records) => (snapshot
    ? snapshot.records.map(({ id, document }) => ({ id, versions: document.versions }))
    : records.map(({ id, versionId, url }) => ({ id, versions: [{ id: versionId, url }] }))));
  const uses = derive(() => [site.index.value, stored.value, siteFiles.value.files, drawn.value], (index, library, own, read) => (index ? findFileUses({ index, names, providerId, stored: library, site: own, ...(read ? { drawn: read.pages } : {}) }) : null));
  const usesOf = (file: ProjectFile) => {
    const known = uses.value;
    // Only pages the host drew itself show every site file its components name.
    return known === null ? undefined : known.get(file.key) ?? (file.kind === "site" && !drawn.value?.complete ? undefined : NO_USES);
  };
  const amount = (file: ProjectFile) => usesOf(file)?.length;
  const looking = computed(() => site.index.value === null || siteFiles.value.status === "reading" || drawing.value);
  const undecided = computed(() => looking.value && (siteFiles.value.status === "reading" || files.value.some((file) => amount(file) === undefined)));

  // --- The list ---------------------------------------------------------------
  const where = signal<FileScope>("all");
  const query = signal("");
  const kind = signal<FileKind>("all");
  const order = signal<FileOrder>("library");
  const view = signal<FileView>((() => { try { return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; } })());
  let keptView = view.value;
  scope.effect(() => {
    const next = view.value;
    if (next === keptView) return;
    keptView = next;
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* It lasts as long as the tab. */ }
  });
  const rows = memo(() => listFiles(files.value, folders.value, { scope: where.value, query: query.value, kind: kind.value, order: order.value }, amount));
  const remembered = signal<string | null>(null);
  const named = computed(() => (open.value ? studio.route.value.file : undefined));
  const selected = computed(() => {
    if (named.value !== undefined && frame.singlePane.value) return files.value.find(({ key }) => key === named.value);
    return rows.value.find(({ key }) => key === (named.value ?? remembered.value)) ?? rows.value[0];
  });
  const scrolled = { current: 0 };
  const problem = signal<string | null>(null);
  const clearFilters = () => batch(() => { query.value = ""; kind.value = "all"; });

  const picking = signal(false);
  const marks = signal<ReadonlySet<string>>(new Set());
  const picked = memo(() => rows.value.filter((file): file is LibraryFile => file.kind === "library" && marks.value.has(file.key)));
  const stopPicking = () => batch(() => { picking.value = false; marks.value = new Set(); });

  const show = (next: FileScope) => {
    if (where.value !== next) scrolled.current = 0;
    where.value = next;
    clearFilters();
    stopPicking();
  };
  const openScope = (next: FileScope) => batch(() => {
    frame.drawer.value = false;
    problem.value = null;
    show(next);
    if (open.value) studio.go("/assets", true);
  });
  const reveal = (key: string, next?: FileScope) => {
    const file = files.value.find((candidate) => candidate.key === key);
    batch(() => {
      remembered.value = key;
      openScope(next ?? (file ? homeScope(file) : "all"));
    });
  };

  // --- Reading ----------------------------------------------------------------
  let siteReads = 0;
  const readSite = async () => {
    if (!provider.siteFiles) return;
    const own = ++siteReads;
    const late = () => own !== siteReads || gone();
    try {
      const { files: list, truncated } = await provider.siteFiles();
      if (late()) return;
      siteFiles.value = { status: "ready", files: list, truncated };
    } catch {
      if (!late() && siteFiles.value.status === "reading") siteFiles.value = { ...siteFiles.value, status: "failed" };
    }
  };
  if (integration.hostPages) {
    const readPages = createDrawnPages(integration.hostPages, site, studio.presentation.site);
    // Where the server draws all pages for one answer, a change that arrives meanwhile waits for the next look at the files.
    const known = integration.hostPages.references ? distinct(scope, () => site.shown.value !== null) : site.shown;
    const look = async (signal: AbortSignal) => {
      drawing.value = true;
      try {
        const pages = await readPages(signal);
        if (!signal.aborted) drawn.value = pages;
      } catch {
        // Without its uses a site file is still shown.
      } finally {
        if (!signal.aborted) drawing.value = false;
      }
    };
    scope.effect(() => {
      // The host draws every page to answer this, so only Assets itself asks.
      if (!entered.value || !known.value || siteFiles.value.files.length === 0) return undefined;
      const reading = new AbortController();
      queueMicrotask(() => void look(reading.signal));
      return () => reading.abort();
    });
  }
  let started = false;
  const refresh = () => {
    if (!started) { started = true; void library.open(); }
    else if (library.state.value.phase === "ready") { if (!library.state.value.busy) void library.refresh(); }
    else if (library.state.value.phase !== "reading") void library.open();
    void readSite();
  };
  scope.effect(() => {
    if (!entered.value) return undefined;
    frame.full.value = false;
    queueMicrotask(refresh);
    const changed = () => { if (!library.state.value.busy) void library.refresh(); };
    const stop = integration.subscribeChanges(changed, [ASSET_PERSISTENCE_CHANNEL]);
    window.addEventListener("focus", refresh);
    return () => { stop(); window.removeEventListener("focus", refresh); stopPicking(); };
  });
  // A folder can go away while it is open.
  scope.effect(() => {
    const id = where.value.startsWith("folder:") ? where.value.slice(7) : null;
    if (id !== null && library.state.value.phase === "ready" && !folders.value.some((folder) => folder.id === id && folder.state === "active")) where.value = "all";
  });
  // A link names a file whatever list was open; one that is gone is said once.
  let followed: string | undefined, sought: string | undefined;
  const seek = async (key: string) => {
    if (!key.startsWith("site:")) {
      // The list may be older than the file.
      await library.refresh();
      if (library.state.value.problem !== null) { sought = undefined; return; }
    }
    if (gone() || named.value !== key || files.value.some((file) => file.key === key)) return;
    frame.notify("This file does not exist any more.");
    studio.go("/assets", true);
  };
  scope.effect(() => {
    const key = named.value;
    if (key === undefined) { followed = sought = undefined; return; }
    const file = files.value.find((candidate) => candidate.key === key);
    if (file) {
      if (followed === key) return;
      followed = key;
      remembered.value = key;
      if (!rows.value.includes(file)) show(isTrashed(file) ? "trash" : "all");
      return;
    }
    if (sought === key || (key.startsWith("site:") ? siteFiles.value.status !== "ready" : library.state.value.phase !== "ready")) return;
    sought = key;
    queueMicrotask(() => void seek(key));
  });

  // --- Changes ----------------------------------------------------------------
  const uploadInput: Ref<HTMLInputElement> = { current: null };
  const replaceInput: Ref<HTMLInputElement> = { current: null };
  let sentFrom: FileScope = "all";
  const uploads = createUploadQueue({
    upload: library.upload,
    onStart: () => { void uncut(uploads.idle()); },
    onDone(added, failure) {
      if (gone()) return;
      const last = added.at(-1);
      if (last && where.value === sentFrom && !picking.value) reveal(libraryKey(last.id), last.document.folderId === null ? "uploads" : `folder:${last.document.folderId}`);
      if (failure === null) frame.notify(`${several(added.length, "file")} added`);
      else frame.notify(`${added.length ? `${added.length} saved. ` : ""}${failure}`);
    },
  });
  const canAdd = () => library.canUpload() || (library.state.value.phase === "reading" && takesFiles(provider));
  const add = (chosen: readonly File[]) => {
    if (chosen.length === 0) return;
    if (!canAdd()) { frame.notify("Files cannot be added here."); return; }
    problem.value = null;
    sentFrom = where.value;
    uploads.add(chosen, sentFrom.startsWith("folder:") ? sentFrom.slice(7) : null);
  };

  const latest = (file: LibraryFile) => library.state.value.records.find(({ id }) => id === file.record.id) ?? file.record;
  const replacing = signal("");
  /** Moves the places that show the version replaced just now to the new one. */
  const follow = async (assetId: string, from: string, to: string): ActionResult => {
    if (from === to) return null;
    const index = site.index.value;
    if (!index) return "The pages could not be read.";
    /** The fields that name the replaced version, as they are with the new one. */
    const moved = (values: EntryValues | undefined): EntryValues => Object.fromEntries(Object.entries(values ?? {}).flatMap(([id, value]) => { const next = movePins(value, { providerId, assetId }, from, to); return next === value ? [] : [[id, next]]; }));
    const entries = index.types.flatMap((type) => type.entries.filter((key) => Object.keys(moved(index.entry(key)!.record.values)).length > 0));
    let refused: string | null = null;
    for (const [at, key] of entries.entries()) {
      replacing.value = `Updating entry ${at + 1} of ${entries.length}…`;
      const { ref } = index.entry(key)!;
      const draft = site.drafts.get(key);
      const typed = new Set(draft ? changedFields(draft.base, draft.values) : []);
      const kept = Object.entries(moved(projectEntry(site.saved.value, ref)?.values)).filter(([id]) => !typed.has(id));
      if (kept.length > 0) refused = await studio.actions.saveFields(key, Object.fromEntries(kept)) ?? refused;
      const unsaved = site.drafts.get(key);
      if (unsaved) { const next = moved(unsaved.values); if (Object.keys(next).length > 0) site.drafts.edit(ref, unsaved.base, { ...unsaved.values, ...next }); }
    }
    return refused;
  };
  /** Puts a new version in the place of the one there is, wherever that one shows. */
  const putInPlace = (current: AssetSummary, save: () => Promise<AssetRecord>) => uncut((async () => {
    replacing.value = "Saving the new version…";
    try {
      const saved = await save();
      const left = await follow(current.id, current.versionId, saved.document.currentVersionId);
      if (gone()) return saved;
      if (left === null) frame.notify("New version saved");
      else problem.value = `The new version is saved, but not every place shows it yet. ${left}`;
      return saved;
    } finally { replacing.value = ""; }
  })());
  let asked: LibraryFile | null = null;
  const chooseReplacement = (file: LibraryFile) => {
    const input = replaceInput.current;
    if (!input) return;
    asked = file;
    input.accept = isAssetImage(file) && usesOf(file)?.length !== 0 ? IMAGE_ACCEPT : ASSET_ACCEPT;
    input.click();
  };
  const run = async (task: () => Promise<unknown>) => {
    problem.value = null;
    problem.value = await attempt(task);
    return problem.value === null;
  };

  const state: AssetsState = {
    studio, provider, library, open, files, folders, siteFiles, where, query, kind, order, view, rows, selected, picking, picked, uploads, replacing, problem, uploadInput, replaceInput, scrolled,
    usesOf, looking, clearFilters, stopPicking, openScope, reveal, refresh, canAdd, add,
    versionsOf: (file) => fileVersions(file, file.kind === "library" ? library.state.value.snapshot?.records.find(({ id }) => id === file.record.id)?.document : undefined, readable),
    title: computed(() => (where.value.startsWith("folder:") ? folders.value.find(({ id }) => id === where.value.slice(7))?.name ?? "" : SCOPE_NAMES[where.value]!)),
    narrowed: computed(() => query.value.trim() !== "" || kind.value !== "all"),
    count: (of) => (undecided.value && (of === "used" || of === "unused") ? undefined : files.value.filter((file) => inScope(file, of, amount)).length),
    details: computed(() => named.value !== undefined),
    dimensions: createAssetDimensions(),
    busy: computed(() => replacing.value !== "" || (library.state.value.busy && uploads.progress.value === null)),
    pick(chosen, on) {
      const next = new Set(marks.value);
      for (const file of chosen) if (file.kind === "library") { if (on) next.add(file.key); else next.delete(file.key); }
      batch(() => { marks.value = next; picking.value = next.size > 0; });
    },
    select(key) {
      batch(() => {
        problem.value = null;
        remembered.value = key;
        studio.go(fileHref(providerId, key), !frame.singlePane.value);
      });
    },
    back: () => studio.go("/assets"),
    stepBack() {
      if (picking.value) stopPicking();
      else if (frame.singlePane.value && named.value !== undefined) state.back();
      else if (state.narrowed.value) clearFilters();
      else return false;
      return true;
    },
    browse: () => uploadInput.current?.click(),
    askReplace(file) {
      const all = usesOf(file);
      if (!all) return;
      problem.value = null;
      if (all.length === 0) { chooseReplacement(file); return; }
      // Content that names the current version moves on with the file, and so does an address without a version.
      const staying = all.filter(({ versionId, fixed }) => versionId !== undefined && (fixed || versionId !== file.record.versionId)).length;
      const moving = all.length - staying;
      studio.dialog.value = {
        kind: "confirm", title: `Replace a shared ${isAssetImage(file) ? "image" : "file"}?`, action: "Choose file", keep: "Cancel",
        message: [moving ? `This changes ${several(moving, "place")}.` : "", staying ? `${several(staying, "place")} ${staying === 1 ? "keeps its" : "keep their"} own version.` : "", "Older versions will remain available."].filter(Boolean).join(" "),
        run: () => chooseReplacement(file),
      };
    },
    async replace(chosen) {
      const file = asked;
      asked = null;
      if (!file) return;
      if (isAssetImage(file) && usesOf(file)?.length !== 0 && chosen.type !== "" && !isAssetImage({ mimeType: chosen.type })) {
        problem.value = `This image is in use. Choose another image: ${IMAGE_TYPES}.`;
        return;
      }
      const current = latest(file);
      problem.value = null;
      try { await putInPlace(current, () => library.replace(current, chosen)); }
      catch (cause) { problem.value = reasonOf(cause); }
    },
    async saveEdited(file, image, mode) {
      // A new name or folder is no reason to refuse the picture; another picture is.
      const now = latest(file), record = now.versionId === file.record.versionId ? now : file.record;
      if (mode === "replace") return putInPlace(record, () => library.saveEdited(record, image, mode));
      const saved = await uncut(library.saveEdited(record, image, mode));
      if (!gone()) { reveal(libraryKey(saved.id)); frame.notify("Copy saved"); }
      return saved;
    },
    askTrash(chosen) {
      if (chosen.length === 0) return;
      const one = chosen.length === 1;
      studio.dialog.value = {
        kind: "confirm", title: one ? "Move file to Trash?" : `Move ${chosen.length} files to Trash?`, action: "Move to Trash", keep: "Cancel",
        message: one ? "The file and earlier versions can be restored." : "The files and their earlier versions can be restored.",
        run: async () => {
          const refused = await attempt(() => library.trash(chosen.map(latest)));
          if (refused === null) { reveal(chosen[0]!.key, "trash"); frame.notify("Moved to Trash"); }
          return refused;
        },
      };
    },
    async restore(chosen) {
      if (chosen.length === 0 || !await run(() => library.restore(chosen.map(latest))) || gone()) return;
      reveal(chosen[0]!.key, "all");
      frame.notify(chosen.length === 1 ? "File restored" : `${chosen.length} files restored`);
    },
    askTrashFolder(folder) {
      studio.dialog.value = {
        kind: "confirm", title: "Move folder to Trash?", message: `“${folder.name}” is empty. It can be restored from the Trash.`, action: "Move to Trash", keep: "Cancel",
        run: async () => {
          const refused = await attempt(() => library.trashFolder(folders.value.find(({ id }) => id === folder.id) ?? folder));
          if (refused === null) { openScope("all"); frame.notify("Moved to Trash"); }
          return refused;
        },
      };
    },
    async restoreFolder(folder) {
      if (!await run(() => library.restoreFolder(folder)) || gone()) return;
      openScope(`folder:${folder.id}`);
      frame.notify("Folder restored");
    },
    async download(file, version) {
      try { await downloadFile(version?.url ?? file.url, version?.name ?? file.name, version?.mimeType ?? file.mimeType); }
      catch (cause) { if (!gone()) problem.value = reasonOf(cause); }
    },
    async use(file, slot) {
      try {
        const record = file.kind === "library" ? latest(file) : await adoptSiteFile({ list: async () => library.state.value.records, upload: library.upload }, file);
        const info = site.index.value?.entry(slot.entry);
        if (!info) return "This entry was removed elsewhere.";
        site.drafts.edit(info.ref, projectEntry(site.saved.value, info.ref)?.values ?? null, fillSlot(info.record.values, slot, freshUse(slot.use, providerId, record)));
        studio.openEntry(slot.entry, { fieldId: slot.path[0] });
        return null;
      } catch (cause) { return reasonOf(cause); }
    },
    openUse(file, { target }) {
      switch (target.kind) {
        case "entry": studio.openEntry(target.entry, { fieldId: target.fieldId, ...(target.place ? { place: target.place } : {}) }); return;
        case "metadata": studio.openPage(target.pathname, { view: "metadata" }); return;
        case "component": batch(() => { studio.openPage(target.pathname, { view: "content" }); studio.pointOut(target.nodeId, target.pathname, file.url); });
      }
    },
  };
  return state;
}
