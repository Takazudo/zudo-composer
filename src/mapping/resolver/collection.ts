import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRecord, ContentEntryRef, ContentFieldDefinition, ContentModelRecord } from "../../content/model";
import { isValueValidForField } from "../../content/model";
import { compareUnicodeCodePoints } from "../../site-project/model/canonical";
import type { MappingCollectionEvaluation, MappingCollectionQuery, MappingCollectionDiagnostic } from "../model";

function scalar(value: JsonValue | undefined): string | number | boolean | null | undefined {
  return value === null || ["string", "number", "boolean", "undefined"].includes(typeof value)
    ? value as string | number | boolean | null | undefined
    : undefined;
}

function compareValues(left: JsonValue | undefined, right: JsonValue | undefined): number {
  const a = scalar(left); const b = scalar(right);
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
  if (typeof a === "boolean" && typeof b === "boolean") return a ? 1 : -1;
  return compareUnicodeCodePoints(String(a), String(b));
}

function canonicalJson(value: JsonValue | undefined): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const object = value as Readonly<Record<string, JsonValue>>;
  return `{${Object.keys(object).sort(compareUnicodeCodePoints).map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
}

/** The Entries a list stands in, the nearest first: those the lists around it repeat, then the ones its page and the pages above are made from. */
export type EnclosingEntries = readonly ContentEntryRef[];

/**
 * The query as a list runs it where it stands: `refers-to-enclosing` asks for
 * the nearest Entry of the type its field refers to. Without one the condition
 * stays as it is, and evaluating it reports that.
 */
export function queryInside(query: MappingCollectionQuery, model: ContentModelRecord, enclosing: EnclosingEntries): MappingCollectionQuery {
  return { ...query, conditions: query.conditions.map((condition) => {
    const field = model.document.fields.find(({ id }) => id === condition.fieldId);
    if (condition.operator !== "refers-to-enclosing" || (field?.kind !== "reference" && field?.kind !== "reference-list")) return condition;
    const found = enclosing.find(({ providerId, modelId }) => providerId === field.target.providerId && modelId === field.target.recordId);
    if (!found) return condition;
    const { providerId, modelId, recordId } = found;
    return { fieldId: field.id, operator: field.kind === "reference" ? "equals" : "contains", value: { providerId, modelId, recordId } };
  }) };
}

export function conditionMatches(value: JsonValue | undefined, condition: MappingCollectionQuery["conditions"][number]): boolean {
  if (condition.operator === "refers-to-enclosing") return false;
  if (condition.operator === "exists") return value !== undefined && value !== null && !(typeof value === "string" && value.trim() === "");
  if (condition.operator === "contains") {
    if (typeof value === "string" && typeof condition.value === "string") return value.includes(condition.value);
    if (Array.isArray(value)) return value.some((item) => canonicalJson(item) === canonicalJson(condition.value));
    return false;
  }
  const equal = canonicalJson(value) === canonicalJson(condition.value);
  return condition.operator === "equals" ? equal : !equal;
}

function eligible(entry: ContentEntryRecord, query: MappingCollectionQuery): boolean {
  return query.publication === "include-drafts" || entry.lifecycle === "published";
}

/** Pure deterministic query evaluation; provider reads belong to the caller. */
export function evaluateCollectionQuery(options: {
  model: ContentModelRecord;
  providerId: string;
  entries: readonly ContentEntryRecord[];
  query: MappingCollectionQuery;
  /** Where the list stands; nothing encloses it by default. */
  enclosing?: EnclosingEntries;
  unfinished?: boolean;
  owner?: (ref: ContentEntryRef) => { record: ContentEntryRecord; model: ContentModelRecord } | undefined;
}): MappingCollectionEvaluation {
  const { model, providerId } = options;
  const query = queryInside(options.query, model, options.enclosing ?? []);
  const diagnostics: MappingCollectionDiagnostic[] = [];
  if (model.document.kind !== "collection") diagnostics.push({ code: "collection-required", severity: "blocking", message: `Content model "${model.id}" is not a collection.` });
  const fields = new Map(model.document.fields.map((field) => [field.id, field]));
  for (const item of [...query.conditions, ...query.sort]) {
    if (!fields.has(item.fieldId)) diagnostics.push({ code: "stale-query-field", severity: "blocking", fieldId: item.fieldId, message: `Query field "${item.fieldId}" no longer exists.` });
  }
  for (const sort of query.sort) {
    const field = fields.get(sort.fieldId);
    if (field && !isScalarQueryField(field)) diagnostics.push({ code: "unsupported-query-field", severity: "blocking", fieldId: field.id, message: `Field "${field.label}" cannot be used for deterministic sorting.` });
  }
  for (const condition of query.conditions) {
    const field = fields.get(condition.fieldId);
    if (condition.operator === "refers-to-enclosing") {
      if (field?.kind === "reference" || field?.kind === "reference-list") diagnostics.push({ code: "enclosing-entry-missing", severity: "blocking", fieldId: field.id, message: `The list stands in no Entry that field "${field.label}" can refer to.` });
      else if (field) diagnostics.push({ code: "unsupported-query-field", severity: "blocking", fieldId: field.id, message: `Field "${field.label}" is no reference, so it cannot name the enclosing Entry.` });
      continue;
    }
    const conditionField = condition.operator !== "contains" ? field : field?.kind === "list" ? field.item : field?.kind === "reference-list" ? { kind: "reference" as const, target: field.target } : field;
    const supported = !field || condition.operator !== "contains" || field.kind === "list" || field.kind === "reference-list" || ["text", "long-text", "markdown", "slug", "url"].includes(field.kind);
    if (field && !supported) diagnostics.push({ code: "unsupported-query-field", severity: "blocking", fieldId: field.id, message: `Field "${field.label}" does not support the contains operator.` });
    else if (field && conditionField && condition.operator !== "exists" && !isValueValidForField(conditionField, condition.value)) diagnostics.push({ code: "invalid-condition-value", severity: "blocking", fieldId: field.id, message: `Condition value does not match field "${field.label}".` });
  }
  if (diagnostics.some((item) => item.severity === "blocking")) return { status: "blocked", entries: [], diagnostics };

  const excluded = query.excludeEnclosing
    ? options.enclosing?.find(ref => ref.providerId === providerId && ref.modelId === model.id)
    : undefined;
  if (query.excludeEnclosing && !excluded) return {
    status: "blocked", entries: [], diagnostics: [{ code: "enclosing-entry-missing", severity: "blocking", message: "The list needs an enclosing Entry of the same type to exclude." }],
  };
  const allEntriesById = new Map(options.entries.map((entry) => [entry.id, entry]));
  const all = options.entries.filter((entry) => entry.modelId === model.id);
  const byId = new Map(all.map((entry) => [entry.id, entry]));
  // Resolve the whole relation before limiting it. A stale tail must not
  // silently become valid just because the page displays the first item.
  const from = query.fromEnclosing;
  if (from) {
    const blocked = (message: string): MappingCollectionEvaluation => ({
      status: "blocked", entries: [], diagnostics: [{ code: "invalid-condition-value", severity: "blocking", fieldId: from.fieldId, message }],
    });
    const nearest = options.enclosing?.find(ref => ref.providerId === from.providerId && ref.modelId === from.modelId);
    const owner = nearest && options.owner?.(nearest);
    if (!owner || owner.record.id !== nearest?.recordId || owner.record.modelId !== from.modelId || owner.model.id !== from.modelId) {
      return { status: "blocked", entries: [], diagnostics: [{ code: "enclosing-entry-missing", severity: "blocking", fieldId: from.fieldId, message: `No enclosing Entry supplies "${from.fieldId}".` }] };
    }
    const field = owner.model.document.fields.find(candidate => candidate.id === from.fieldId);
    if ((field?.kind !== "reference-list" && field?.kind !== "reference") || field.target.providerId !== providerId || field.target.recordId !== model.id) return blocked(`Field "${from.fieldId}" must refer to ${providerId}/${model.id}.`);
    const value = owner.record.values[field.id];
    if (value === undefined && (!field.required || options.unfinished)) return { status: "ready", entries: [], diagnostics };
    if (!isValueValidForField(field, value)) return blocked(`Invalid references in "${field.id}".`);
    const named = (Array.isArray(value) ? value : [value]) as readonly ContentEntryRef[];
    const selected: ContentEntryRecord[] = [];
    for (const { recordId } of named) {
      const entry = byId.get(recordId);
      if (options.unfinished && (!entry || !eligible(entry, query))) continue;
      if (!entry || !eligible(entry, query)) return blocked(`Field "${field.id}" names a missing, unpublished or wrongly typed Entry "${recordId}".`);
      if (query.conditions.every(condition => conditionMatches(entry.values[condition.fieldId], condition))) selected.push(entry);
    }
    return { status: "ready", entries: selected.slice(0, query.limit), diagnostics };
  }
  const pinned: ContentEntryRecord[] = [];
  const seen = new Set<string>();
  for (const pin of query.pins) {
    if (pin.providerId !== providerId) { diagnostics.push({ code: "pin-provider-mismatch", severity: "blocking", entryId: pin.recordId, message: `Pinned Entry "${pin.recordId}" belongs to another provider.` }); continue; }
    if (pin.modelId !== model.id) { diagnostics.push({ code: "pin-model-mismatch", severity: "blocking", entryId: pin.recordId, message: `Pinned Entry "${pin.recordId}" belongs to another model.` }); continue; }
    const entry = byId.get(pin.recordId);
    if (!entry) {
      const existing = allEntriesById.get(pin.recordId);
      diagnostics.push({ code: existing ? "pin-model-mismatch" : "pin-not-found", severity: "blocking", entryId: pin.recordId, message: existing ? `Pinned Entry "${pin.recordId}" belongs to another model.` : `Pinned Entry "${pin.recordId}" was not found.` });
      continue;
    }
    if (!eligible(entry, query)) { diagnostics.push({ code: "pin-ineligible", severity: "blocking", entryId: entry.id, message: `Pinned Entry "${entry.id}" is not eligible for the publication policy.` }); continue; }
    if (!seen.has(entry.id)) { seen.add(entry.id); pinned.push(entry); }
  }

  if (diagnostics.some((item) => item.severity === "blocking")) return { status: "blocked", entries: [], diagnostics };

  const matched = all
    .filter((entry) => entry.id !== excluded?.recordId && eligible(entry, query) && !seen.has(entry.id) && query.conditions.every((condition) => conditionMatches(entry.values[condition.fieldId], condition)))
    .sort((left, right) => {
      for (const sort of query.sort) {
        const compared = compareValues(left.values[sort.fieldId], right.values[sort.fieldId]);
        if (compared) return sort.direction === "asc" ? compared : -compared;
      }
      return compareUnicodeCodePoints(left.id, right.id);
    });
  const entries = [...pinned, ...matched].slice(0, query.limit);
  if (entries.length === 0) diagnostics.push({ code: "empty-source", severity: "nonblocking", message: "The collection query produced no Entries." });
  return { status: "ready", entries, diagnostics };
}

export function isScalarQueryField(field: ContentFieldDefinition): boolean {
  return !["object", "list", "asset-use", "reference", "reference-list"].includes(field.kind);
}
