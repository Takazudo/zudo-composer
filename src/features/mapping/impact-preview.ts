import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRecord, ContentFieldDefinition, ContentModelRecord } from "../../content";
import { isValueValidForField } from "../../content/model";
import { evaluateCollectionQuery, isScalarQueryField, simulateCollectionChange, type CollectionImpact, type MappingRecord } from "../../mapping";
import { contentEntryLabel } from "../content/presentation";
import type { SiteProject } from "../../site-project/model/types";

/** One saved collection Mapping with its Content model and every Entry of that provider. */
export interface ImpactInput {
  readonly mapping: MappingRecord | null;
  readonly model: ContentModelRecord | null;
  readonly entries: readonly ContentEntryRecord[];
  readonly entryFailure: string | null;
}

/** One hypothetical field value on one existing Entry. Never persisted. */
export interface ImpactDraft {
  readonly entryId: string;
  readonly fieldId: string;
  readonly value: JsonValue | undefined;
}

export type ImpactBlockReason = Extract<CollectionImpact, { status: "blocked" }>["reason"];

export interface ImpactRow {
  readonly id: string;
  readonly label: string;
  readonly change: "kept" | "entered" | "displaced";
}

export type ImpactPreview =
  | { readonly status: "unavailable"; readonly message: string }
  | { readonly status: "blocked"; readonly reason: ImpactBlockReason; readonly title: string; readonly message: string }
  | { readonly status: "ready"; readonly before: readonly ImpactRow[]; readonly after: readonly ImpactRow[]; readonly summary: string };

export function entryLabel(entry: ContentEntryRecord, model: ContentModelRecord | null): string {
  return contentEntryLabel(entry, model?.document.fields ?? []);
}

/** Fields whose single value can be patched and compared by the resolver. */
export function impactFields(model: ContentModelRecord | null): readonly ContentFieldDefinition[] {
  return model?.document.fields.filter(isScalarQueryField) ?? [];
}

/** Only a scan that returned the whole model can prove who is displaced. */
export function impactCoverage(input: Pick<ImpactInput, "model" | "entryFailure">): "complete" | "partial" | "unknown" {
  if (input.entryFailure) return "partial";
  return input.model ? "complete" : "unknown";
}

/**
 * Start from the first Entry outside the current result and, when a filter
 * names a scalar field, that filter's value: the "would one more eligible
 * record displace someone?" question.
 */
export function defaultImpactDraft(input: ImpactInput): ImpactDraft | null {
  const { model, mapping } = input;
  const mode = mapping?.document.mode;
  const fields = impactFields(model);
  if (!model || !mapping || mode?.kind !== "collection" || fields.length === 0) return null;
  const entries = modelEntries(input.entries, model);
  if (entries.length === 0) return null;
  const current = evaluateCollectionQuery({ model, providerId: mapping.document.contentModel.providerId, entries: input.entries, query: mode.query });
  const members = new Set(current.entries.map((entry) => entry.id));
  const entry = entries.find((candidate) => !members.has(candidate.id)) ?? entries[0]!;
  const condition = mode.query.conditions.find((item) => item.operator === "equals" && fields.some((field) => field.id === item.fieldId));
  const field = fields.find((candidate) => candidate.id === condition?.fieldId) ?? fields[0]!;
  return { entryId: entry.id, fieldId: field.id, value: condition?.value ?? entry.values[field.id] };
}

export function previewCollectionImpact(input: ImpactInput, draft: ImpactDraft | null): ImpactPreview {
  const { model, mapping } = input;
  if (!mapping || mapping.document.mode.kind !== "collection" || !model) {
    return { status: "unavailable", message: "Resolve the Content model of this collection query to preview its impact." };
  }
  if (!draft) return { status: "unavailable", message: "This model has no Entry with a single-value field to try." };
  const field = impactFields(model).find((candidate) => candidate.id === draft.fieldId);
  const entry = input.entries.find((candidate) => candidate.id === draft.entryId);
  const coverage = impactCoverage(input);
  if (coverage === "complete" && field && entry && (draft.value === undefined || !isValueValidForField(field, draft.value))) {
    return blocked("change", `Enter a value that “${field.label}” accepts (${fieldExpectation(field)}). Nothing has been saved.`);
  }
  const providerId = mapping.document.contentModel.providerId;
  const impact = simulateCollectionChange({
    model,
    providerId,
    entries: input.entries,
    query: mapping.document.mode.query,
    coverage,
    change: {
      entry: { providerId, modelId: model.id, recordId: draft.entryId },
      generation: entry?.generation ?? -1,
      values: field && draft.value !== undefined ? { [field.id]: draft.value } : { [draft.fieldId]: null },
    },
  });
  if (impact.status === "blocked") {
    if (impact.reason === "coverage") {
      return blocked("coverage", input.entryFailure
        ? `The Entry provider returned only part of this model (${input.entryFailure}). Refresh the Content provider before judging membership.`
        : "Every Entry of this model must be loaded before membership can be compared. Reload the Mapping.");
    }
    if (impact.reason === "change") {
      return blocked("change", "The chosen Entry or field is no longer current. Reload the Mapping and choose them again.");
    }
    return blocked("query", "The query itself is blocked. Resolve the query diagnostics shown above, such as a stale field or pin, then preview again.");
  }
  const byId = new Map(input.entries.map((candidate) => [candidate.id, candidate]));
  const label = (id: string) => { const record = byId.get(id); return record ? entryLabel(record, model) : id; };
  const entered = new Set(impact.entered);
  const displaced = new Set(impact.displaced);
  const before = impact.before.map((id): ImpactRow => ({ id, label: label(id), change: displaced.has(id) ? "displaced" : "kept" }));
  const after = impact.after.map((id): ImpactRow => ({ id, label: label(id), change: entered.has(id) ? "entered" : "kept" }));
  return { status: "ready", before, after, summary: summarize(impact.entered.map(label), impact.displaced.map(label), sameOrder(impact.before, impact.after)) };
}

const BLOCK_TITLES: Readonly<Record<ImpactBlockReason, string>> = {
  coverage: "Incomplete Entry list",
  change: "Hypothetical change rejected",
  query: "Query cannot be evaluated",
};

function blocked(reason: ImpactBlockReason, message: string): ImpactPreview {
  return { status: "blocked", reason, title: BLOCK_TITLES[reason], message };
}

function modelEntries(entries: readonly ContentEntryRecord[], model: ContentModelRecord): readonly ContentEntryRecord[] {
  return entries.filter((entry) => entry.modelId === model.id);
}

function sameOrder(before: readonly string[], after: readonly string[]): boolean {
  return before.length === after.length && before.every((id, index) => after[index] === id);
}

function summarize(entered: readonly string[], displaced: readonly string[], unchanged: boolean): string {
  if (entered.length === 0 && displaced.length === 0) return unchanged ? "No change: the result keeps the same records in the same order." : "Same records, new order.";
  const parts: string[] = [];
  if (entered.length) parts.push(`${list(entered)} would enter`);
  if (displaced.length) parts.push(`${list(displaced)} would be displaced`);
  return `${parts.join("; ")}.`;
}

function list(labels: readonly string[]): string {
  return labels.map((value) => `“${value}”`).join(", ");
}

function fieldExpectation(field: ContentFieldDefinition): string {
  if (field.kind === "choice") return `one of ${field.options.map((option) => option.label).join(", ")}`;
  if (field.kind === "number") return "a number";
  if (field.kind === "boolean") return "true or false";
  if (field.kind === "date") return "a date";
  return field.required ? "a non-empty value" : "a valid value";
}

/** The saved collection Mapping `mappingId` of provider `providerId`, or null when it is not a collection query. */
export function savedImpactInput(project: SiteProject, providerId: string, mappingId: string): ImpactInput | null {
  const mapping = project.providers.mappings.find((provider) => provider.id === providerId)?.records.find((record) => record.id === mappingId);
  if (!mapping || mapping.document.mode.kind !== "collection") return null;
  const { providerId: contentProviderId, recordId } = mapping.document.contentModel;
  const content = project.providers.content.find((provider) => provider.id === contentProviderId);
  return { mapping, model: content?.models.find((model) => model.id === recordId) ?? null, entries: content?.entries ?? [], entryFailure: content ? null : `Content provider "${contentProviderId}" is not in the saved project.` };
}
