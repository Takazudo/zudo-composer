import type { JsonValue } from "@zudo-composer/component-contract";
import { createNativeContentEditorial } from "../content/editorial/native";
import { diagnoseContentEntryCompleteness } from "../content/library/helpers";
import type { ContentEntryRecord, ContentEntryRef, ContentModelRecord } from "../content/model";
import { TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import type { RecordTransactionStorage } from "../shared/record-transaction-storage";
import { WORKSPACE_CONTENT_PROVIDER_ID } from "./content-records";
import { fingerprint, McpRefusal, requireMcp, type Access, type AuthoringOptions } from "./mcp-access";

export const refOf = (modelId: string, recordId: string): ContentEntryRef => ({ providerId: WORKSPACE_CONTENT_PROVIDER_ID, modelId, recordId });

/** Run the real editor against detached records. Only a guarded writer may persist the resulting record delta. */
export async function capture(options: AuthoringOptions, auth: Access) {
  const original = await options.workspace.snapshot().catch(() => { throw new McpRefusal("configuration_required"); });
  requireMcp(original.records.length && original.mutationToken, "configuration_required");
  const published = await options.published();
  requireMcp(await options.workspace.current() === original.mutationToken, "stale_source");
  const source = await fingerprint({ binding: auth.binding, token: original.mutationToken, release: published?.release ?? null });
  let snapshot = structuredClone(original);
  const records: RecordTransactionStorage = {
    root: "mcp-candidate",
    snapshot: async () => structuredClone(snapshot),
    mutationToken: async () => snapshot.mutationToken,
    async commit(plan, constraints) {
      if (constraints?.expectedMutationToken !== undefined) requireMcp(constraints.expectedMutationToken === snapshot.mutationToken, "stale_source");
      const next = await plan(structuredClone(snapshot));
      snapshot = { ...snapshot, generation: snapshot.generation + 1, mutationToken: crypto.randomUUID(), records: structuredClone(next.records) };
      return next.result;
    },
  };
  const provenance = { actor: { id: auth.grant.userId }, source: "hosted-authoring-mcp" };
  const { validateContentField } = options;
  const store = await TransactionalContentStore.fromRecords(records, undefined, provenance, validateContentField && { validateContentField });
  const saved = await store.readAll();
  const editorial = createNativeContentEditorial({ store, provenance, readPublished: async () =>
    published ? { ...published, fence: await store.activationFence() } : null });
  const { policy } = auth;
  const visible = (modelId: string, recordId: string) => policy.model(modelId) && policy.entry(refOf(modelId, recordId));
  function values(model: ContentModelRecord, recordId: string, raw: Record<string, JsonValue>, providerId = WORKSPACE_CONTENT_PROVIDER_ID) {
    const result: [string, JsonValue][] = [];
    for (const field of model.document.fields) {
      if (!policy.field(model.id, field.id, "read", recordId) || !Object.hasOwn(raw, field.id)) continue;
      const value = raw[field.id]!;
      // A grant on a container is not permission to inspect nested content or another record.
      if (field.kind === "object" || field.kind === "list") continue;
      if (field.kind === "reference" || field.kind === "reference-list") {
        const refs = Array.isArray(value) ? value : [value];
        if (!refs.every(item => {
          const ref = item as unknown as ContentEntryRef;
          return ref?.providerId === providerId && visible(ref.modelId, ref.recordId);
        })) continue;
      }
      if (field.kind === "asset-use") {
        const asset = (value as { asset?: { providerId: string; assetId: string; versionId: string } })?.asset;
        if (!auth.has("mcp:assets") || !asset?.versionId || !policy.asset?.(asset)) continue;
      }
      if (/data:|<\/?[a-z][^>]*>|bearer\s|https?:\/\/[^/\s"]+@/i.test(JSON.stringify(value))) continue;
      result.push([field.id, value]);
    }
    return Object.fromEntries(result);
  }
  function summary(entry: ContentEntryRecord, model: ContentModelRecord) {
    const complete = Object.keys(values(model, entry.id, entry.values)).length === Object.keys(entry.values).length && model.document.fields.every(field => policy.field(model.id, field.id, "read", entry.id))
      ? !diagnoseContentEntryCompleteness(model, entry).length : null;
    return { modelId: model.id, recordId: entry.id, generation: entry.generation, lifecycle: entry.lifecycle, complete };
  }
  return { source, original, saved, published, store, editorial, visible, values, summary, candidate: () => snapshot };
}
export type Capture = Awaited<ReturnType<typeof capture>>;
