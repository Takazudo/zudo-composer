export interface PersistedSnapshot<T> { mutationToken: number | string; records: readonly T[] }

const listeners = new Set<(database: string) => void>();
let channel: BroadcastChannel | undefined;
function emit(database: string) { for (const listener of listeners) { try { listener(database); } catch { /* Observers cannot change a committed write outcome. */ } } }
function changesChannel(): BroadcastChannel | undefined {
  if (!channel && "window" in globalThis && typeof BroadcastChannel !== "undefined") {
    try { channel = new BroadcastChannel("zudo-workspace-persistence-v1"); } catch { return undefined; }
    channel.onmessage = ({ data }) => {
      if (typeof data === "string") emit(data);
    };
  }
  return channel;
}
/** Refresh hints only. Snapshot correctness always uses persisted tokens. */
export function notifyPersistenceChange(database: string): void {
  emit(database);
  try { changesChannel()?.postMessage(database); } catch { /* Persisted tokens remain authoritative. */ }
  if (!listeners.size) { channel?.close(); channel = undefined; }
}
/** A change made outside this browser. Every tab hears of those by itself, so it is not passed on. */
export function reportPersistenceChange(database: string): void {
  emit(database);
}
export function subscribePersistenceChanges(listener: (database: string) => void): () => void {
  listeners.add(listener);
  changesChannel();
  return () => { listeners.delete(listener); if (!listeners.size) { channel?.close(); channel = undefined; } };
}
