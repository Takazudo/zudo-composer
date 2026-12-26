// The project's files as the editor uses them: what the library holds, and the
// changes it takes. A change that is refused says why in words an author can
// act on.

import { signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import {
  ASSET_EXTENSION_BY_TYPE, ASSET_MAX_BYTE_LENGTH, summarizeAsset,
  type AssetFolder, type AssetFolderPatch, type AssetMetadataPatch, type AssetPersistenceErrorCode, type AssetProvider, type AssetRecord, type AssetSnapshot, type AssetSummary,
} from "../../assets";
import { assetDownloadMarkdown } from "../../assets/integration/download";
import { assetKindForMime, isValidAssetFileName } from "../../assets/model";
import type { AssetFileProviderStore } from "../../assets/storage/file-provider";
import type { ProjectAssetUsageInspection } from "../../site-project/assets/usage";
import { transportFailureMessage } from "../../shared/server-answer";
import { FILE_LIMIT, FILE_TYPES } from "./assets-format";

export interface AssetLibraryState {
  /** `reading` only until the first answer; a later read keeps what is on screen. */
  readonly phase: "reading" | "ready" | "recovery" | "failed";
  readonly snapshot: AssetSnapshot | null;
  readonly records: readonly AssetSummary[];
  /** Why nothing, or nothing newer, could be read. */
  readonly problem: string | null;
  readonly busy: boolean;
  /** Nobody knows whether the last change was saved. Nothing else is written until `check` has looked. */
  readonly uncertain: boolean;
}

export type LibraryChange = "metadata" | "folders" | "replace" | "trash" | "restore";
export type AssetFile = Blob & { readonly name: string };

export interface AssetLibrary {
  readonly provider: AssetProvider;
  readonly state: ReadonlySignal<AssetLibraryState>;
  /** Reads the library for the first time, or once more after it could not be read. */
  open(): Promise<void>;
  /** Reads what changed elsewhere; what is on screen stays meanwhile. */
  refresh(): Promise<void>;
  /** Looks at what an uncertain change left behind. After that, changes are taken again. */
  check(): Promise<void>;
  can(change: LibraryChange): boolean;
  canUpload(): boolean;
  upload(file: AssetFile, folderId: string | null): Promise<AssetRecord>;
  replace(record: AssetSummary, file: Blob): Promise<AssetRecord>;
  /** Keeps what the image editor made of `record`, in its place or beside it. */
  saveEdited(record: AssetSummary, image: Blob, mode: "replace" | "copy"): Promise<AssetRecord>;
  updateDetails(record: AssetSummary, patch: AssetMetadataPatch): Promise<AssetRecord>;
  move(records: readonly AssetSummary[], folderId: string | null): Promise<void>;
  trash(records: readonly AssetSummary[]): Promise<void>;
  /** Takes files out of the Trash, and the folders they were in with them. */
  restore(records: readonly AssetSummary[]): Promise<void>;
  createFolder(name: string, parentId: string | null): Promise<AssetFolder>;
  updateFolder(folder: AssetFolder, patch: AssetFolderPatch): Promise<AssetFolder>;
  trashFolder(folder: AssetFolder): Promise<AssetFolder>;
  restoreFolder(folder: AssetFolder): Promise<void>;
}

/** The message is for the author; `code` tells a program what happened. */
export class AssetLibraryError extends Error {
  constructor(message: string, readonly code: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AssetLibraryError";
  }
}

export const UNSUPPORTED_FILE = `Unsupported file. Use ${FILE_TYPES}.`;
export const WRONG_SIZE = `Use a nonempty file up to ${FILE_LIMIT}.`;

const REASONS: Readonly<Partial<Record<AssetPersistenceErrorCode | "committed-stale", string>>> = {
  blocked: "The project does not allow this change.",
  conflict: "This changed elsewhere in the meantime. Look at it again, then repeat the change.",
  "not-found": "This does not exist any more.",
  "bytes-missing": "The stored copy of this file is missing or damaged.",
  "recovery-required": "The library needs a repair before anything in it can change. No file was lost.",
  "commit-uncertain": "It is not certain whether the change was saved.",
  "committed-stale": "The change was saved, but the library could not be read again.",
  "read-failed": "The files could not be read. Check the folder's permissions, then try again.",
  "write-failed": "The change could not be written. Check the free space and the folder's permissions, then try again.",
  "transaction-failed": "The change could not be written. Try again.",
};
const TAKEN: Words = { validation: UNSUPPORTED_FILE };
const FOLDER: Words = { validation: "Enter a unique folder name without slashes." };

type Words = Readonly<Partial<Record<AssetPersistenceErrorCode, string>>>;

function refusal(cause: unknown, words: Words = {}): AssetLibraryError {
  if (cause instanceof AssetLibraryError) return cause;
  const code = (typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string" ? cause.code : "unknown") as AssetPersistenceErrorCode;
  const reason = code === "unavailable" ? transportFailureMessage((cause as { cause?: unknown }).cause) : words[code] ?? REASONS[code];
  return new AssetLibraryError(reason ?? "It did not work. Try again.", code, { cause });
}

/** Another change can land between reading the store's token and using it. Nothing was decided by the token, so it is read again. */
async function withToken<T>(files: AssetFileProviderStore, task: (token: string) => Promise<T>): Promise<T> {
  for (let left = 3; ; left -= 1) {
    try { return await task(await files.mutationToken()); }
    catch (cause) { if (left === 0 || refusal(cause).code !== "conflict") throw cause; }
  }
}

/** Somebody else can put a folder in the Trash while a file is on its way into it. The store only calls the change invalid then. */
async function folderIsGone(files: AssetFileProviderStore, id: string | null | undefined, cause: unknown): Promise<boolean> {
  if (typeof id !== "string" || refusal(cause).code !== "validation") return false;
  const now = await files.snapshot().catch(() => null);
  return now !== null && !now.folders.some((folder) => folder.id === id && folder.state === "active");
}

async function intoFolder<T>(files: AssetFileProviderStore, id: string | null | undefined, task: () => Promise<T>): Promise<T> {
  try { return await task(); }
  catch (cause) {
    if (await folderIsGone(files, id, cause)) throw new AssetLibraryError("This folder is in the Trash now. Choose another one.", "validation", { cause });
    throw cause;
  }
}

/** The provider's store where it can also change files, else undefined. */
export function versionedAssetStore(provider: AssetProvider): AssetFileProviderStore | undefined {
  const store = provider.store as Partial<AssetFileProviderStore>;
  return store.capabilities?.snapshot && typeof store.snapshot === "function" ? store as AssetFileProviderStore : undefined;
}

/** Whether the provider can add files to the library. */
export function takesFiles(provider: AssetProvider): boolean {
  const store = versionedAssetStore(provider);
  return store?.capabilities.replace === true && typeof store.upload === "function";
}

/** The file as it is now. Two files can hold the same bytes, so the id decides, never the checksum. */
export async function readSelectedAsset(provider: AssetProvider, assetId: string): Promise<AssetSummary | undefined> {
  const loaded = await provider.store.get(assetId).catch((cause: unknown) => { throw refusal(cause); });
  if (loaded.status !== "loaded" || loaded.record.id !== assetId || loaded.record.document.id !== assetId || loaded.record.document.state !== "active") return undefined;
  return summarizeAsset(loaded.record);
}

/** The file as a piece of Markdown: a picture, a link, or a download for what browsers do not show. */
export function assetMarkdown(record: Pick<AssetSummary, "id" | "authoringUrl" | "fileName" | "mimeType">, providerId: string): string {
  if (assetKindForMime(record.mimeType)?.inline === false) return `\n\n${assetDownloadMarkdown({ kind: "download", asset: { providerId, assetId: record.id }, label: record.fileName, showSize: true, showType: true })}\n\n`;
  const label = record.fileName.replace(/\.[^.]+$/, "").replace(/([\\[\]])/g, "\\$1");
  return `${record.mimeType.startsWith("image/") ? "!" : ""}[${label}](${record.authoringUrl})`;
}

const EDITABLE = ["image/png", "image/jpeg", "image/webp"] as const;
const isEditableType = (type: string): type is (typeof EDITABLE)[number] => EDITABLE.some((own) => own === type);
export const isEditableImage = (file: Pick<AssetSummary, "mimeType">) => isEditableType(file.mimeType);

/** Why the library would not take the file, as far as that is known before it is sent. */
export function fileProblem(file: Blob & { readonly name?: string }): string | null {
  if (file.size === 0 || file.size > ASSET_MAX_BYTE_LENGTH) return WRONG_SIZE;
  return file.name === undefined || isValidAssetFileName(file.name) ? null : "This file name cannot be used. Rename the file, then try again.";
}

/** Without `usage` no file goes to the Trash: nothing could tell whether the project still needs it. */
export function createAssetLibrary(provider: AssetProvider, usage?: ProjectAssetUsageInspection): AssetLibrary {
  const store = versionedAssetStore(provider);
  const state = signal<AssetLibraryState>({ phase: "reading", snapshot: null, records: [], problem: null, busy: false, uncertain: false });
  const set = (patch: Partial<AssetLibraryState>) => { state.value = { ...state.value, ...patch }; };

  let reads = 0;
  let newest: Promise<void> = Promise.resolve();
  const readOnce = async (own: number): Promise<void> => {
    let found: Pick<AssetLibraryState, "snapshot" | "records">;
    try {
      const snapshot = store ? await store.snapshot() : null;
      found = { snapshot, records: snapshot ? snapshot.records.map(summarizeAsset) : await provider.store.list() };
    } catch (cause) {
      if (own !== reads) return newest;
      const failed = refusal(cause);
      set({ phase: state.value.phase === "ready" ? "ready" : "failed", problem: failed.message });
      throw failed;
    }
    if (own !== reads) return newest;
    set({ phase: "ready", ...found, problem: null });
  };
  /** Ends once the state holds what the newest read found, even when that one began later. */
  const read = () => (newest = readOnce(++reads));

  const can = (change: LibraryChange) => {
    const { phase, problem, uncertain } = state.value;
    return phase === "ready" && problem === null && !uncertain && store?.capabilities[change] === true;
  };
  const canUpload = () => can("replace") && typeof store?.upload === "function";
  const refuse = (message: string, code = "blocked"): never => { throw new AssetLibraryError(message, code); };
  const taken = (file: Blob & { readonly name?: string }) => { const problem = fileProblem(file); if (problem) refuse(problem, "validation"); };

  let running: Promise<unknown> = Promise.resolve();
  /** One change after another. The library is read again after each, whether it worked or not. */
  const change = <T>(kind: LibraryChange, words: Words, task: (store: AssetFileProviderStore) => Promise<T>): Promise<T> => {
    const run = running.then(async () => {
      if (!store || !can(kind)) return refuse(state.value.uncertain ? "Check first whether the last change was saved." : state.value.problem ?? "Files can only be looked at here.", "unavailable");
      set({ busy: true });
      try {
        let result: T;
        try { result = await task(store); }
        catch (cause) {
          const failed = refusal(cause, words);
          if (failed.code === "commit-uncertain") set({ uncertain: true });
          await read().catch(() => undefined);
          throw failed;
        }
        try { await read(); }
        catch (cause) {
          set({ uncertain: true });
          throw new AssetLibraryError(REASONS["committed-stale"]!, "committed-stale", { cause });
        }
        return result;
      } finally { set({ busy: false }); }
    });
    running = run.catch(() => undefined);
    return run;
  };

  const folderOf = (id: string | null) => state.value.snapshot?.folders.find((folder) => folder.id === id);
  /** A folder can only be in use inside folders that are. */
  const putFolderBack = async (files: AssetFileProviderStore, id: string | null, done: Set<string>): Promise<void> => {
    const folder = folderOf(id);
    if (!folder || folder.state === "active" || done.has(folder.id)) return;
    await putFolderBack(files, folder.parentId, done);
    try { await files.restoreFolder(folder.id, { expectedRevision: folder.revision }); }
    catch (cause) { throw refusal(cause, { validation: `Another folder is called “${folder.name}” now. Rename that one first.` }); }
    done.add(folder.id);
  };

  const start = async () => {
    if (state.value.phase !== "ready") set({ phase: "reading", problem: null });
    try {
      const outcome = await provider.initialization.initialize();
      if (outcome.status === "error") throw outcome.error;
      if (outcome.status === "recovery-required") { set({ phase: "recovery", problem: outcome.recovery.message, records: outcome.summaries }); return; }
    } catch (cause) { set({ phase: "failed", problem: refusal(cause).message }); return; }
    await read().catch(() => undefined);
  };

  return {
    provider,
    state,
    open() {
      const opening = start();
      // A change asked for meanwhile waits for the answer.
      const before = running;
      running = before.then(() => opening);
      return opening;
    },
    refresh: () => read().catch(() => undefined),
    async check() {
      await running;
      await read();
      set({ uncertain: false });
    },
    can,
    canUpload,
    upload: (file, folderId) => change("replace", TAKEN, async (files) => {
      taken(file);
      try { return await files.upload(file, { folderId }); }
      catch (cause) {
        if (!await folderIsGone(files, folderId, cause)) throw cause;
        return files.upload(file, { folderId: null });
      }
    }),
    replace: (record, file) => change("replace", TAKEN, async (files) => {
      taken(file);
      return files.replace(record.id, file, { expectedRevision: record.revision });
    }),
    saveEdited: (record, image, mode) => change("replace", TAKEN, async (files) => {
      // It can come back as another type: not every browser writes every one.
      const { type } = image;
      if (!isEditableImage(record) || !isEditableType(type)) return refuse("Only PNG, JPEG and WebP images can be edited.");
      if (image.size > ASSET_MAX_BYTE_LENGTH) refuse(`The edited image is larger than ${FILE_LIMIT}. Choose smaller dimensions.`);
      const file = new File([image], `${record.fileName.replace(/\.[^.]*$/, "")}${mode === "copy" ? " (edited)" : ""}.${ASSET_EXTENSION_BY_TYPE[type]}`, { type });
      return mode === "copy" ? files.upload(file, { folderId: record.folderId, note: record.note }) : files.replace(record.id, file, { expectedRevision: record.revision });
    }),
    updateDetails: (record, patch) => change("metadata", { validation: "Enter a file name without slashes." }, (files) => intoFolder(files, patch.folderId, () => files.updateMetadata(record.id, patch, { expectedRevision: record.revision }))),
    move: (records, folderId) => change("metadata", {}, async (files) => {
      for (const record of records) await intoFolder(files, folderId, () => files.updateMetadata(record.id, { folderId }, { expectedRevision: record.revision }));
    }),
    trash: (records) => change("trash", { blocked: "The site still uses this file, or it changed since the editor was started. It stays in the library." }, async (files) => {
      const left = [...records];
      // Content that is saved meanwhile may name a file, so the check starts again for those still here.
      for (let checks = 3; left.length > 0; checks -= 1) {
        if (checks === 0) refuse("Content was saved during the check. Try again.");
        const inspected = await usage?.read().catch(() => undefined);
        if (!usage || !inspected?.index.complete) return refuse("It could not be checked whether something still uses this file, so it stays. Try again.");
        if (inspected.index.references.some(({ ref }) => ref.providerId === provider.descriptor.id && left.some(({ id }) => id === ref.assetId))) refuse("Saved content still uses this file. Save the drafts that remove it first.");
        while (left.length > 0 && await usage.isCurrent(inspected.revision)) {
          await files.trash(left[0]!.id, { expectedRevision: left[0]!.revision });
          left.shift();
        }
      }
    }),
    restore: (records) => change("restore", {}, async (files) => {
      const folders = new Set<string>();
      for (const record of records) {
        await putFolderBack(files, record.folderId, folders);
        await files.restore(record.id, { expectedRevision: record.revision });
      }
    }),
    createFolder: (name, parentId) => change("folders", FOLDER, (files) => intoFolder(files, parentId, () => withToken(files, (token) => files.createFolder({ name, parentId }, token)))),
    updateFolder: (folder, patch) => change("folders", FOLDER, (files) => intoFolder(files, patch.parentId, () => (patch.index === undefined
      ? files.updateFolder(folder.id, patch, { expectedRevision: folder.revision })
      : withToken(files, (expectedMutationToken) => files.updateFolder(folder.id, patch, { expectedRevision: folder.revision, expectedMutationToken }))))),
    trashFolder: (folder) => change("folders", { validation: "Move everything out of this folder first." }, (files) => files.trashFolder(folder.id, { expectedRevision: folder.revision })),
    restoreFolder: (folder) => change("folders", {}, (files) => putFolderBack(files, folder.id, new Set())),
  };
}
