import { z } from "zod";
import type { JsonValue } from "@zudo-composer/component-contract";
import { createContentEntryRecord, diagnoseContentEntryCompleteness } from "../content/library/helpers";
import type { ContentMutationOperation } from "../content/library/types";
import { republishableEntry, restoredEntry, trashableEntry, unpublishableEntry } from "../site-project/source-entries";
import { canonicalSerialize } from "../hosted-content/canonical";
import { assertAuthoringRecord } from "./store";
import { workspaceProject } from "./providers";
import { requireMcp, safePath } from "./mcp-access";
import { refOf, type Capture } from "./mcp-workspace";
import { id, type ToolContext } from "./mcp-tool";

const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,255}$/);
const owner = { modelId: name, recordId: name };
const existing = { ...owner, generation: z.int().nonnegative() };
const values = z.record(name, z.union([z.string().max(50000), z.number(), z.boolean()]));
const asset = z.strictObject({ providerId: name, assetId: name, versionId: z.string().regex(/^[a-f0-9]{64}$/) });
const label = z.string().max(2000);
const presentation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("image"), alt: label, decorative: z.boolean(), caption: label }),
  z.strictObject({ kind: z.literal("link"), label }),
  z.strictObject({ kind: z.literal("card"), title: label, description: label }),
  z.strictObject({ kind: z.literal("download"), label, showSize: z.boolean(), showType: z.boolean() }),
]);
export const operation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("create-entry"), ...owner, values }),
  z.strictObject({ kind: z.literal("set-fields"), ...existing, values }),
  z.strictObject({ kind: z.literal("clear-field"), ...existing, field: name }),
  z.strictObject({ kind: z.literal("reorder"), ...existing, field: name, order: z.array(name).max(250) }),
  z.strictObject({ kind: z.literal("link-reference"), ...existing, field: name, target: z.strictObject(owner) }),
  z.strictObject({ kind: z.literal("link-asset"), ...existing, field: name, asset, presentation: presentation.optional() }),
  z.strictObject({ kind: z.literal("restore-revision"), ...existing, revisionId: id }),
  z.strictObject({ kind: z.literal("trash"), ...existing }),
  z.strictObject({ kind: z.literal("restore-from-trash"), ...owner, revisionId: id }),
  z.strictObject({ kind: z.literal("unpublish-entry"), ...existing }),
  z.strictObject({ kind: z.literal("republish-entry"), ...existing }),
]);
export type Operation = z.infer<typeof operation>;
export const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
export function limits(context: ToolContext, ops: Operation[]) {
  const { auth, options } = context;
  requireMcp(ops.length > 0 && ops.length <= Math.min(250, options.maxOperations ?? 250) &&
    bytes(ops) <= Math.min(1500000, options.maxBytes ?? 1500000), "too_large");
  requireMcp(auth.has("mcp:edit") && (ops.length === 1 || auth.has("mcp:bulk")));
  const lifecycle = ops.some(op => ["trash", "restore-from-trash", "republish-entry", "unpublish-entry"].includes(op.kind));
  requireMcp(!lifecycle || auth.has("mcp:lifecycle"));
  return lifecycle || ops.length > 1 || ops.some(op => !["set-fields", "create-entry"].includes(op.kind) ||
    (op.kind === "set-fields" && Object.values(op.values).some(v => typeof v === "string" && !v.trim())));
}

export async function prepareContent(context: ToolContext, snapshot: Capture, ops: Operation[], forceReview: boolean) {
  const { options, auth } = context;
  const review = limits(context, ops) || forceReview;
  requireMcp(new Set(ops.map(op => op.recordId)).size === ops.length, "validation");
  const { store, editorial, saved } = snapshot;
  const mutations: ContentMutationOperation[] = [];
  const affected = ops.map(op => refOf(op.modelId, op.recordId));
  const effects: string[][] = [];
  for (const [index, op] of ops.entries()) {
    const { modelId, recordId } = op;
    const entry = affected[index]!;
    const model = saved.models.find(m => m.id === modelId);
    requireMcp(model && snapshot.visible(modelId, recordId));
    const old = saved.entries.find(e => e.id === recordId);
    if ("generation" in op) requireMcp(old && old.modelId === modelId && old.generation === op.generation, "stale_source");
    else requireMcp(!old, "stale_source");
    const use = await options.usage?.(entry, snapshot.source);
    if (review && op.kind !== "create-entry") requireMcp(use?.complete && use.paths.every(path => safePath(path) && auth.policy.path(path)));
    effects.push(use?.paths.filter(p => safePath(p) && auth.policy.path(p)) ?? []);
    const field = (fieldId: string) => {
      const definition = model.document.fields.find(f => f.id === fieldId);
      requireMcp(definition && auth.policy.field(modelId, fieldId, "read", recordId) && auth.policy.field(modelId, fieldId, "edit", recordId), "forbidden_field");
      if (definition.kind === "asset-use") requireMcp(auth.has("mcp:assets") && options.assets && review);
      if (definition.kind === "reference" || definition.kind === "reference-list") requireMcp(options.validatePlacement && review);
      if (old && Object.hasOwn(old.values, fieldId)) requireMcp(Object.hasOwn(snapshot.values(model, recordId, old.values), fieldId));
      return definition;
    };
    if (op.kind === "create-entry" || op.kind === "restore-from-trash") {
      requireMcp(options.validatePlacement && options.createLimits && options.sourceProject);
      const capacity = await options.createLimits();
      const total = saved.entries.filter(e => e.modelId === modelId).length + ops.filter(o => o.modelId === modelId && (o.kind === "create-entry" || o.kind === "restore-from-trash")).length;
      requireMcp(total <= (model.document.kind === "single" ? 1 : capacity[modelId] ?? 0));
      const record = op.kind === "create-entry" ? createContentEntryRecord(modelId, op.values, { id: recordId }) :
        restoredEntry(await workspaceProject(store, options.sourceProject), { entry, revisionId: op.revisionId }, await store.listRemovedEntries(modelId), capacity);
      if (op.kind === "create-entry") requireMcp(!(await store.listRemovedEntries(modelId)).some(e => e.entry.recordId === recordId));
      for (const key of Object.keys(record.values)) field(key);
      requireMcp(!diagnoseContentEntryCompleteness(model, record).length, "validation");
      mutations.push({ kind: "put-entry", record });
      continue;
    }
    requireMcp(old, "stale_source");
    if (op.kind === "trash" || op.kind === "unpublish-entry" || op.kind === "republish-entry") {
      requireMcp(options.sourceProject);
      for (const key of Object.keys(old.values)) field(key);
      const site = await workspaceProject(store, options.sourceProject);
      const check = op.kind === "trash" ? trashableEntry : op.kind === "unpublish-entry" ? unpublishableEntry : republishableEntry;
      check(site, { entry, expectedGeneration: op.generation });
      mutations.push({ kind: op.kind === "trash" ? "delete-entry" : op.kind === "unpublish-entry" ? "unpublish-entry" : "publish-entry", id: recordId });
      continue;
    }
    let values: Record<string, JsonValue> = {};
    let clear: string[] = [];
    if (op.kind === "set-fields") values = op.values;
    if (op.kind === "clear-field") {
      requireMcp(!field(op.field).required, "validation");
      clear = [op.field];
    }
    if (op.kind === "restore-revision") {
      values = (await editorial.readRevision({ entry, revisionId: op.revisionId })).values;
      clear = Object.keys(old.values).filter(key => !Object.hasOwn(values, key));
    }
    if (op.kind === "link-reference") {
      requireMcp(field(op.field).kind === "reference" && snapshot.visible(op.target.modelId, op.target.recordId) && options.validatePlacement);
      values[op.field] = { ...refOf(op.target.modelId, op.target.recordId) };
    }
    if (op.kind === "link-asset") {
      const prior = op.presentation ?? old.values[op.field];
      requireMcp(field(op.field).kind === "asset-use" && prior && typeof prior === "object" && !Array.isArray(prior) && auth.policy.asset?.(op.asset));
      requireMcp(auth.has("mcp:assets") && options.assets && (await options.assets.list(snapshot.source)).some(r =>
        r.providerId === op.asset.providerId && r.assetId === op.asset.assetId && r.versionId === op.asset.versionId));
      values[op.field] = { ...prior, asset: op.asset };
    }
    if (op.kind === "reorder") {
      const definition = field(op.field);
      const prior = old.values[op.field];
      requireMcp(definition.kind === "reference-list" && definition.ordered && Array.isArray(prior) && prior.length === op.order.length &&
        new Set(op.order).size === prior.length && options.validatePlacement);
      values[op.field] = op.order.map(recordId => {
        const item = prior.find(row => (row as { recordId: string }).recordId === recordId);
        requireMcp(item);
        return item;
      });
    }
    const keys = [...Object.keys(values), ...clear];
    requireMcp(keys.length > 0, "validation");
    for (const key of keys) field(key);
    const validation = await editorial.validateFields({ entry, expected: String(saved.mutationToken), values, clear });
    requireMcp(!diagnoseContentEntryCompleteness(model, { ...old, values: validation.values }).length, "validation");
    mutations.push({ kind: "put-entry", record: { ...old, updatedAt: new Date().toISOString(), values: validation.values } });
  }
  const next = await store.transact({ operations: mutations, expectedMutationToken: saved.mutationToken });
  await options.validatePlacement?.(next.models, next.entries, affected);
  const versions = options.assets && auth.has("mcp:assets") ? await options.assets.list(snapshot.source) : [];
  for (const entry of affected) {
    const model = next.models.find(m => m.id === entry.modelId)!;
    const row = next.entries.find(e => e.id === entry.recordId);
    if (!row) continue;
    for (const field of model.document.fields) {
      if (field.kind !== "asset-use" || !row.values[field.id]) continue;
      const asset = (row.values[field.id] as { asset?: { providerId: string; assetId: string; versionId: string } }).asset;
      requireMcp(asset && auth.policy.asset?.(asset) && versions.some(v => v.providerId === asset.providerId &&
        v.assetId === asset.assetId && v.versionId === asset.versionId));
    }
  }
  const counts = { added: 0, changed: 0, removed: 0, skipped: 0, blocked: 0, unchanged: 0 };
  const diff = ops.map(({ modelId, recordId, kind }, index) => {
    const before = saved.entries.find(e => e.id === recordId), after = next.entries.find(e => e.id === recordId);
    const model = saved.models.find(m => m.id === modelId)!;
    const fields = [...new Set([...Object.keys(before?.values ?? {}), ...Object.keys(after?.values ?? {})])].filter(key =>
      canonicalSerialize(before?.values[key] ?? null) !== canonicalSerialize(after?.values[key] ?? null));
    const change = !before ? "added" : !after ? "removed" : fields.length || before.lifecycle !== after.lifecycle ? "changed" : "unchanged";
    counts[change]++;
    function side(row: typeof before) {
      if (!row) return null;
      const visible = snapshot.values(model, recordId, row.values);
      const values = fields.filter(f => Object.hasOwn(row.values, f)).map(f => {
        requireMcp(Object.hasOwn(visible, f));
        return [f, visible[f]];
      });
      return { lifecycle: row.lifecycle, values: Object.fromEntries(values) };
    }
    return { modelId, recordId, kind, change, before: side(before), after: side(after), paths: effects[index]! };
  });
  const before = new Map(snapshot.original.records.map(r => [r.id, r.json]));
  const after = snapshot.candidate().records;
  const ids = new Set(after.map(r => r.id));
  const change = { expectedMutationToken: snapshot.original.mutationToken, upserts: after.filter(r => r.json !== before.get(r.id)), deletes: [...before.keys()].filter(key => !ids.has(key)) };
  for (const record of change.upserts) assertAuthoringRecord(record);
  requireMcp(change.upserts.every(r => bytes(r.json) <= 1900000) && bytes(change) <= (options.maxBytes ?? 8000000), "too_large");
  return { counts, diff, review, change };
}
