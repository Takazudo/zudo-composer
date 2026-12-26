// What a visitor of a demo saved or uploaded, kept in this browser and shared
// by its tabs. It belongs to one version of the demo's own content: a newer one
// starts from its own again.

import type { AssetSnapshot } from "../assets/model";
import type { RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";
import { requestValue } from "../shared/persistence-generation";

/** One part of the workspace. Until a first `write` there is nothing to read. */
export interface Kept<T> {
  /** Runs `work` while no other tab does the same for this part. */
  alone<R>(work: () => Promise<R>): Promise<R>;
  read(): Promise<T | undefined>;
  write(value: T): Promise<void>;
}

export interface KeptAssets extends Kept<AssetSnapshot> {
  /** `files` are the bytes that `value` names for the first time, by checksum. */
  write(value: AssetSnapshot, files?: ReadonlyMap<string, Uint8Array>): Promise<void>;
  file(checksum: string): Promise<Uint8Array | undefined>;
}

export interface KeptWorkspace {
  readonly content: Kept<RecordTransactionSnapshot>;
  readonly assets: KeptAssets;
  clear(): Promise<void>;
}

const PREFIX = "zudo-composer-demo:";
const PARTS = "parts";
const FILES = "files";

/** `version` names the demo's own content. Undefined where the browser keeps nothing for a site. */
export async function openKeptWorkspace(version: string): Promise<KeptWorkspace | undefined> {
  const own = `${PREFIX}${version}`;
  let database: IDBDatabase;
  try {
    const opening = indexedDB.open(own, 1);
    opening.addEventListener("upgradeneeded", () => { opening.result.createObjectStore(PARTS); opening.result.createObjectStore(FILES); });
    database = await requestValue(opening);
    // A tab that still shows an earlier version keeps its own until it is closed.
    for (const { name } of await indexedDB.databases()) if (name?.startsWith(PREFIX) && name !== own) indexedDB.deleteDatabase(name);
  } catch {
    return undefined;
  }
  const change = (edit: (parts: IDBObjectStore, files: IDBObjectStore) => void) => new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([PARTS, FILES], "readwrite");
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(new Error("This browser has no room to keep the change.", { cause: transaction.error })));
    edit(transaction.objectStore(PARTS), transaction.objectStore(FILES));
  });
  const stored = <T>(store: string, key: string) => requestValue<T | undefined>(database.transaction(store).objectStore(store).get(key));
  const part = <T>(name: string): Kept<T> => ({
    alone: (work) => navigator.locks.request(`${own}:${name}`, work),
    read: () => stored<T>(PARTS, name),
    write: (value) => change((parts) => { parts.put(value, name); }),
  });
  return {
    content: part("content"),
    assets: {
      ...part<AssetSnapshot>("assets"),
      write: (value, added = new Map()) => change((parts, files) => {
        for (const [checksum, data] of added) files.put(data, checksum);
        parts.put(value, "assets");
      }),
      file: (checksum) => stored<Uint8Array>(FILES, checksum),
    },
    clear: () => change((parts, files) => { parts.clear(); files.clear(); }),
  };
}
