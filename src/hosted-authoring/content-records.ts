// Conversions between the Content domain's records and the hosted Content store's providers, for seeding the authoring
// workspace from published Content and for publishing it back. Both go through the Content store itself, so the records
// are exactly what the app's own store reads and writes.
import { TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import { CONTENT_PROVIDERS } from "../content/library/types";
import type { ContentEntryRecord, ContentModelRecord } from "../content/model";
import type { HostedProvider } from "../hosted-content/types";
import type { RecordTransactionStorage } from "../shared/record-transaction-storage";
import type { RecordEnvelope, RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";

function memoryRecords(records: readonly RecordEnvelope[] = []): RecordTransactionStorage & { current(): RecordTransactionSnapshot } {
  let snapshot: RecordTransactionSnapshot = { schemaVersion: 1, generation: 0, mutationToken: "0".repeat(64), records: structuredClone(records) };
  return {
    root: "hosted-authoring-conversion",
    current: () => structuredClone(snapshot),
    async snapshot() { return structuredClone(snapshot); },
    async mutationToken() { return snapshot.mutationToken; },
    async commit(plan) {
      const next = await plan(structuredClone(snapshot));
      const generation = snapshot.generation + 1;
      snapshot = { schemaVersion: 1, generation, mutationToken: generation.toString(16).padStart(64, "0"), records: structuredClone(next.records) };
      return structuredClone(next.result);
    },
  };
}

/** The Content domain records of a new workspace holding exactly these models and Entries (lifecycles kept). */
export async function contentRecordsFromSeed(seed: { models: readonly ContentModelRecord[]; entries: readonly ContentEntryRecord[] }): Promise<RecordEnvelope[]> {
  const records = memoryRecords();
  const store = await TransactionalContentStore.fromRecords(records, () => new Date().toISOString(), { actor: null, source: "hosted-authoring-seed" });
  await store.seed({ models: seed.models, entries: seed.entries });
  return [...records.current().records];
}

/** The provider id the app's Content store gives its own models and Entries. */
export const WORKSPACE_CONTENT_PROVIDER_ID: string = CONTENT_PROVIDERS.filesystem.id;
// References and inverses name their target provider. The workspace holds exactly one provider and the hosted store
// names it differently, so every `providerId` naming one is rewritten to the other on the way in and out.
function renameProvider<T>(value: T, from: string, to: string): T {
  if (Array.isArray(value)) return value.map(item => renameProvider(item, from, to)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "providerId" && item === from ? to : renameProvider(item, from, to)])) as T;
}

/** The Content domain records of a new workspace seeded from one hosted provider, e.g. the store's published baseline. */
export async function contentRecordsFromHostedProvider(provider: HostedProvider): Promise<RecordEnvelope[]> {
  return contentRecordsFromSeed(renameProvider({ models: provider.models, entries: provider.entries }, provider.providerId, WORKSPACE_CONTENT_PROVIDER_ID));
}

/** The workspace's current models and Entries as one hosted provider, ready for `planComposerPublish`. */
export async function hostedProviderFromContentRecords(records: readonly RecordEnvelope[], providerId: string): Promise<HostedProvider> {
  const store = await TransactionalContentStore.fromRecords(memoryRecords(records));
  const snapshot = await store.readAll();
  const { models, entries } = renameProvider({ models: snapshot.models, entries: snapshot.entries }, WORKSPACE_CONTENT_PROVIDER_ID, providerId);
  return { providerId, models: structuredClone(models) as ContentModelRecord[], entries: structuredClone(entries) as ContentEntryRecord[] };
}
