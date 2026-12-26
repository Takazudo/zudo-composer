import { isValueValidForField, traverseContentSchema, traverseContentValues, validateContentEntryRecord, validateContentModelRecord } from "../model";
import type { ContentEntryRef, ContentAssetUse, ContentModelRecord, ContentRecordRef } from "../model";
import { diagnoseContentEntryCompleteness } from "./helpers";
import type { ContentSnapshot } from "./types";

export const contentRefKey = (ref: ContentRecordRef): string => JSON.stringify([ref.providerId, ref.recordId]);
export const contentEntryRefKey = (ref: ContentEntryRef): string => JSON.stringify([ref.providerId, ref.modelId, ref.recordId]);
export interface ContentGraphLocation { entry: ContentEntryRef; fieldId: string; path: readonly (string | number)[] }
export interface ContentRelationEdge { owner: ContentGraphLocation; target: ContentEntryRef; ordered: boolean }
export interface ContentGraphDiagnostic { code: "invalid-record" | "invalid-value" | "missing-model" | "missing-entry" | "missing-provider" | "single-cardinality" | "invalid-inverse" | "incomplete"; message: string; providerId: string; recordId: string; path?: readonly (string | number)[] }
export interface ContentGraphIndex {
  /** False means at least one provider/record could not be resolved. Destructive claims are unsafe. */
  complete: boolean;
  diagnostics: ContentGraphDiagnostic[];
  relations: ContentRelationEdge[];
  assetUses: { location: ContentGraphLocation; use: ContentAssetUse }[];
  modelDependencies: { source: ContentRecordRef; target: ContentRecordRef; fieldId: string; path: readonly string[] }[];
  fieldDependencies: { source: ContentRecordRef; target: ContentRecordRef; fieldId: string; reason: string }[];
  incoming(ref: ContentEntryRef): readonly ContentRelationEdge[];
}

/** Every supplied provider snapshot must come from readAll, never a loaded UI page. */
export function buildContentGraphIndex(snapshots: readonly ContentSnapshot[]): ContentGraphIndex {
  const diagnostics: ContentGraphDiagnostic[] = [], relations: ContentRelationEdge[] = [];
  const assetUses: ContentGraphIndex["assetUses"] = [], modelDependencies: ContentGraphIndex["modelDependencies"] = [];
  const fieldDependencies: ContentGraphIndex["fieldDependencies"] = [];
  const providers = new Map<string, ContentSnapshot>();
  const modelsByRef = new Map<string, ContentModelRecord>(), entryRefs = new Set<string>();
  for (const snapshot of snapshots) {
    if (providers.has(snapshot.providerId)) diagnostics.push({ code: "invalid-record", providerId: snapshot.providerId, recordId: "", message: "Duplicate provider snapshot." });
    providers.set(snapshot.providerId, snapshot);
    for (const model of snapshot.models) modelsByRef.set(contentRefKey({ providerId: snapshot.providerId, recordId: model.id }), model);
    for (const entry of snapshot.entries) entryRefs.add(contentEntryRefKey({ providerId: snapshot.providerId, modelId: entry.modelId, recordId: entry.id }));
  }
  const modelFor = (ref: ContentRecordRef) => modelsByRef.get(contentRefKey(ref));
  for (const snapshot of snapshots) {
    const add = (code: ContentGraphDiagnostic["code"], recordId: string, message: string, path?: readonly (string | number)[]) => diagnostics.push({ code, recordId, providerId: snapshot.providerId, message, ...(path ? { path } : {}) });
    const ids = new Set<string>();
    const validModels = new Set<ContentModelRecord>();
    for (const model of snapshot.models) {
      if (ids.has(model.id) || !validateContentModelRecord(model).ok) { add("invalid-record", model.id, "Duplicate or malformed model."); continue; } ids.add(model.id);
      validModels.add(model);
      for (const { schema, field, path } of traverseContentSchema(model.document.fields)) {
        if (schema.kind !== "reference" && schema.kind !== "reference-list") continue;
        modelDependencies.push({ source: { providerId: snapshot.providerId, recordId: model.id }, target: schema.target, fieldId: field.id, path });
        if (!modelFor(schema.target)) add(providers.has(schema.target.providerId) ? "missing-model" : "missing-provider", model.id, "Reference schema target cannot be resolved.", path);
      }
      for (const inverse of model.document.presentation?.inverses ?? []) {
        fieldDependencies.push({ source: { providerId: snapshot.providerId, recordId: model.id }, target: inverse.source, fieldId: inverse.fieldId, reason: `Inverse ${inverse.id}` });
        if (!providers.has(inverse.source.providerId)) { add("missing-provider", model.id, `Inverse ${inverse.id} provider is unavailable.`); continue; }
        const sourceModel = modelFor(inverse.source);
        const field = sourceModel && validateContentModelRecord(sourceModel).ok ? sourceModel.document.fields.find((field) => field.id === inverse.fieldId) : undefined;
        if (!field || (field.kind !== "reference" && field.kind !== "reference-list") || field.target.providerId !== snapshot.providerId || field.target.recordId !== model.id) add("invalid-inverse", model.id, `Inverse ${inverse.id} must name an owning reference field targeting this model.`);
      }
      for (const item of [...(model.document.presentation?.groups ?? []), ...(model.document.presentation?.views ?? [])]) for (const fieldId of item.fieldIds) fieldDependencies.push({ source: { providerId: snapshot.providerId, recordId: model.id }, target: { providerId: snapshot.providerId, recordId: model.id }, fieldId, reason: `Presentation ${item.id}` });
    }
    const entryIds = new Set<string>(), counts = new Map<string, number>();
    for (const entry of snapshot.entries) {
      if (entryIds.has(entry.id) || !validateContentEntryRecord(entry).ok) { add("invalid-record", entry.id, "Duplicate or malformed entry."); continue; } entryIds.add(entry.id);
      const model = modelFor({ providerId: snapshot.providerId, recordId: entry.modelId });
      if (!model) { add("missing-model", entry.id, "Entry model cannot be resolved."); continue; }
      if (!validModels.has(model)) continue;
      const count = (counts.get(model.id) ?? 0) + 1; counts.set(model.id, count);
      if (model.document.kind === "single" && count > 1) add("single-cardinality", entry.id, "Single model permits at most one entry.");
      for (const [id, value] of Object.entries(entry.values)) {
        const field = model.document.fields.find((field) => field.id === id);
        if (!field || !isValueValidForField(field, value)) add("invalid-value", entry.id, "Value does not match its field schema.", [id]);
      }
      for (const issue of diagnoseContentEntryCompleteness(model, entry)) add("incomplete", entry.id, issue.message, issue.path);
      for (const { schema, field, path, value } of traverseContentValues(model, entry)) {
        if (!isValueValidForField(schema, value)) continue;
        const location = { entry: { providerId: snapshot.providerId, modelId: entry.modelId, recordId: entry.id }, fieldId: field.id, path };
        if (schema.kind === "asset-use") assetUses.push({ location, use: value as unknown as ContentAssetUse });
        if (schema.kind !== "reference" && schema.kind !== "reference-list") continue;
        const targets = (schema.kind === "reference" ? [value] : value) as unknown as ContentEntryRef[];
        targets.forEach((target, index) => {
          relations.push({ owner: { ...location, path: schema.kind === "reference-list" ? [...path, index] : path }, target, ordered: schema.kind === "reference-list" && schema.ordered });
          const provider = providers.get(target.providerId);
          if (!provider) add("missing-provider", entry.id, "Reference target provider is unavailable.", path);
          else if (!entryRefs.has(contentEntryRefKey(target))) add("missing-entry", entry.id, "Reference target entry is missing or has the wrong model.", path);
        });
      }
    }
  }
  return { complete: diagnostics.every((issue) => issue.code === "incomplete"), diagnostics, relations, assetUses, modelDependencies, fieldDependencies, incoming: (ref) => relations.filter((edge) => contentEntryRefKey(edge.target) === contentEntryRefKey(ref)) };
}
