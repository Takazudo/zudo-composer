import type { RecordTransactionStorage } from "../shared/record-transaction-storage";
import type { RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";
import { notifyPersistenceChange } from "../shared/persistence-generation";
import type { Kept } from "./kept";

export interface MemoryTransactions extends RecordTransactionStorage {
  /** From here on the records are the browser's: what it holds replaces them, and every commit goes there first. */
  keepIn(state: Kept<RecordTransactionSnapshot>): Promise<void>;
  /** Brings back the records from before `keepIn`. */
  startOver(): Promise<void>;
}

/** Each instance is private to one workspace in one browser realm, until it is kept. */
export function memoryTransactions(channel: string, conflict: () => Error = () => new Error("Demo transaction conflict. Refresh and retry.")): MemoryTransactions {
  let snapshot: RecordTransactionSnapshot = { schemaVersion: 1, generation: 0, mutationToken: "0".repeat(64), records: [] };
  let own = snapshot.records;
  let queue: Promise<unknown> = Promise.resolve();
  let kept: Kept<RecordTransactionSnapshot> | undefined;
  /** Another tab may have saved since the last look. */
  const current = async () => {
    const stored = await kept?.read();
    if (stored && stored.generation > snapshot.generation) snapshot = stored;
    return snapshot;
  };
  const commit: RecordTransactionStorage["commit"] = (plan, options = {}) => {
    const step = async () => {
      options.signal?.throwIfAborted();
      const before = await current();
      if (options.expectedMutationToken !== undefined && options.expectedMutationToken !== before.mutationToken) throw conflict();
      const next = await plan(structuredClone(before));
      options.signal?.throwIfAborted();
      const generation = before.generation + 1;
      const after: RecordTransactionSnapshot = { schemaVersion: 1, generation, mutationToken: generation.toString(16).padStart(64, "0"), records: structuredClone(next.records) };
      await kept?.write(after);
      snapshot = after;
      notifyPersistenceChange(channel);
      return structuredClone(next.result);
    };
    const work = queue.then(() => (kept ? kept.alone(step) : step()));
    queue = work.catch(() => undefined);
    return work;
  };
  return {
    root: "disposable-demo",
    async keepIn(state) {
      own = snapshot.records;
      kept = state;
      snapshot = await state.read() ?? snapshot;
    },
    startOver: () => commit(async () => ({ records: own, result: undefined })),
    async snapshot() { await queue; return structuredClone(await current()); },
    async mutationToken() { await queue; return (await current()).mutationToken; },
    commit,
  };
}
