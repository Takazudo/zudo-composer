// What a visitor of a demo saved or uploaded, kept in this browser and shared
// by its tabs. It belongs to one version of the demo's own content: a newer one
// starts from its own again.

import type { AssetSnapshot } from "../assets/model";
import type { RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";

/** One part of the workspace. */
export interface Kept<T> {
  /** Runs `work` while no other tab does the same for this part. */
  alone<R>(work: () => Promise<R>): Promise<R>;
  /** Undefined until a first `write`, and where the browser lost it. */
  read(): Promise<T | undefined>;
  write(value: T): Promise<void>;
}

export interface KeptAssets extends Kept<AssetSnapshot> {
  /** `added` are the bytes that `value` names for the first time, by checksum. Those it names no longer are removed. */
  write(value: AssetSnapshot, added?: ReadonlyMap<string, Uint8Array>): Promise<void>;
  file(checksum: string): Promise<Uint8Array | undefined>;
}

export interface KeptWorkspace {
  readonly content: Kept<RecordTransactionSnapshot>;
  readonly assets: KeptAssets;
}

const NAME = "zudo-composer-demo";
const PARTS = "parts";
const FILES = "files";

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error));
  });
}

/** Every key starts with the version it belongs to. */
function removeUnless(store: IDBObjectStore, stays: (version: string, name: string) => boolean): void {
  const keys = store.getAllKeys();
  keys.addEventListener("success", () => {
    for (const key of keys.result) { const [version, name] = key as [string, string]; if (!stays(version, name)) store.delete(key); }
  });
}

/** `version` names the demo's own content. Undefined where the browser keeps nothing for a site. */
export async function openKeptWorkspace(version: string): Promise<KeptWorkspace | undefined> {
  if (!("locks" in navigator)) return undefined;
  let database: IDBDatabase;
  const change = (edit: (parts: IDBObjectStore, files: IDBObjectStore) => void) => new Promise<void>((resolve, reject) => {
    const refuse = (cause: unknown) => reject(new Error("This browser could not keep the change. It may be out of room.", { cause }));
    try {
      const transaction = database.transaction([PARTS, FILES], "readwrite");
      transaction.addEventListener("complete", () => resolve());
      transaction.addEventListener("abort", () => refuse(transaction.error));
      edit(transaction.objectStore(PARTS), transaction.objectStore(FILES));
    } catch (cause) {
      refuse(cause);
    }
  });
  try {
    const opening = indexedDB.open(NAME, 1);
    opening.addEventListener("upgradeneeded", () => { opening.result.createObjectStore(PARTS); opening.result.createObjectStore(FILES); });
    database = await requestValue(opening);
    await change((...stores) => { for (const store of stores) removeUnless(store, (owner) => owner === version); });
  } catch {
    return undefined;
  }
  const stored = async <T>(store: string, name: string): Promise<T | undefined> => {
    try { return await requestValue<T | undefined>(database.transaction(store).objectStore(store).get([version, name])); } catch { return undefined; }
  };
  const part = <T>(name: string): Kept<T> => ({
    alone: (work) => navigator.locks.request(`${NAME}:${name}`, work),
    read: () => stored<T>(PARTS, name),
    write: (value) => change((parts) => { parts.put(value, [version, name]); }),
  });
  return {
    content: part("content"),
    assets: {
      ...part<AssetSnapshot>("assets"),
      write: (value, added = new Map()) => change((parts, files) => {
        const named = new Set(value.records.flatMap(({ document }) => document.versions.map(({ checksum }) => checksum)));
        removeUnless(files, (owner, checksum) => owner === version && named.has(checksum));
        for (const [checksum, data] of added) files.put(data, [version, checksum]);
        parts.put(value, [version, "assets"]);
      }),
      file: (checksum) => stored<Uint8Array>(FILES, checksum),
    },
  };
}
