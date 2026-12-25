// "What if this entry said something else?" The rule runs once more in memory
// with one value changed. Nothing here is ever saved.

import type { JsonValue } from "@zudo-composer/component-contract";
import { sameEditorialValue } from "../../../content/editorial/differences";
import type { ContentEntryRecord, ContentEntryRef, ContentFieldDefinition } from "../../../content/model";
import type { MappingCollectionQuery } from "../../../mapping/model";
import { simulateCollectionChange } from "../../../mapping/resolver/query-impact";
import { entryKey } from "../entry-refs";
import { dependsOnPlace, type ContentRule } from "./content-rules";

export interface TrialChange {
  /** The record id of an existing Entry. */
  readonly entry: string;
  readonly fieldId: string;
  readonly value: JsonValue | undefined;
}

export interface TrialRow {
  readonly entry: string;
  readonly change: "stays" | "joins" | "leaves";
}

export type TrialResult =
  | { readonly status: "unreadable"; readonly message: string }
  | { readonly status: "ready"; readonly before: readonly TrialRow[]; readonly after: readonly TrialRow[]; readonly summary: string };

/** The fields the rule looks at. A change anywhere else cannot move an Entry in or out. */
export function trialFields({ record, type }: ContentRule): readonly ContentFieldDefinition[] {
  const { mode } = record.document;
  if (mode.kind !== "collection") return [];
  const read = new Set([...mode.query.conditions, ...mode.query.sort].map((row) => row.fieldId));
  return type.model.document.fields.filter((field) => read.has(field.id));
}

/** Starts with an Entry the list leaves out, and the value that would let it in. */
export function firstTrial(rule: ContentRule, entries: readonly ContentEntryRecord[]): TrialChange | null {
  const { mode, contentModel } = rule.record.document;
  const fields = trialFields(rule);
  const own = entries.filter((entry) => entry.modelId === rule.type.modelId);
  if (mode.kind !== "collection" || fields.length === 0 || own.length === 0) return null;
  const outside = own.find((entry) => !rule.entries.includes(entryKey({ providerId: contentModel.providerId, modelId: entry.modelId, recordId: entry.id })));
  const entry = outside ?? own[0]!;
  const condition = mode.query.conditions.find((row) => row.operator === "equals") ?? mode.query.conditions.find((row) => row.operator === "refers-to-enclosing");
  const fieldId = condition?.fieldId ?? fields[0]!.id;
  const now = entry.values[fieldId];
  const elsewhere = condition?.operator === "refers-to-enclosing" ? own.map(({ values }) => values[fieldId]).find((value) => value !== undefined && !sameEditorialValue(value, now)) : undefined;
  return { entry: entry.id, fieldId, value: condition?.value ?? elsewhere ?? now };
}

const references = (value: JsonValue | undefined) => [value ?? []].flat() as unknown as readonly ContentEntryRef[];
const firstOnlyIn = (refs: readonly ContentEntryRef[], others: readonly ContentEntryRef[]) => refs.find((ref) => !others.some((other) => entryKey(other) === entryKey(ref)));

/** Which list to try the change in, by the Entries around it: one the Entry joins, else one it leaves, else one it is in. */
function around({ conditions }: MappingCollectionQuery, entry: ContentEntryRecord, change: TrialChange): readonly ContentEntryRef[] {
  return conditions.filter(({ operator }) => operator === "refers-to-enclosing").flatMap(({ fieldId }) => {
    const before = references(entry.values[fieldId]);
    const after = fieldId === change.fieldId ? references(change.value) : before;
    return firstOnlyIn(after, before) ?? firstOnlyIn(before, after) ?? after[0] ?? [];
  });
}

export function tryChange(rule: ContentRule, entries: readonly ContentEntryRecord[], change: TrialChange, title: (entry: string) => string): TrialResult {
  const { mode, contentModel: { providerId } } = rule.record.document;
  const { model, modelId } = rule.type;
  const unreadable = (message: string): TrialResult => ({ status: "unreadable", message });
  if (mode.kind !== "collection") return unreadable("This rule shows one entry, so no other can take its place.");
  const entry = entries.find((candidate) => candidate.id === change.entry && candidate.modelId === modelId);
  const field = model.document.fields.find((candidate) => candidate.id === change.fieldId);
  if (!entry || !field) return unreadable("This entry or field is gone. Choose another one.");
  if (change.value === undefined) return unreadable(`Enter a value for “${field.label}”.`);
  const enclosing = around(mode.query, entry, change);
  if (dependsOnPlace(mode.query) && enclosing.length === 0) return unreadable("This entry names no other entry yet, so no list takes it.");
  const outcome = simulateCollectionChange({
    model, providerId, entries, query: mode.query, enclosing, coverage: "complete",
    change: { entry: { providerId, modelId, recordId: entry.id }, generation: entry.generation, values: { [field.id]: change.value } },
  });
  if (outcome.status === "blocked") return unreadable(outcome.reason === "change" ? `“${field.label}” does not take this value.` : "The rule itself has a problem that has to be fixed in source code first.");
  const key = (recordId: string) => entryKey({ providerId, modelId, recordId });
  const joins = new Set(outcome.entered), leaves = new Set(outcome.displaced);
  const list = (ids: readonly string[]) => ids.map((id) => `“${title(key(id))}”`).join(", ");
  const moved = outcome.before.length !== outcome.after.length || outcome.before.some((id, at) => id !== outcome.after[at]);
  const place = enclosing[0] ? `the list in “${title(entryKey(enclosing[0]))}”` : "the list";
  const summary = joins.size + leaves.size > 0
    ? `${[joins.size > 0 && `${list(outcome.entered)} would join ${place}`, leaves.size > 0 && `${list(outcome.displaced)} would drop out${joins.size === 0 && enclosing[0] ? ` of ${place}` : ""}`].filter(Boolean).join("; ")}.`
    : moved ? "The same entries in another order." : "Nothing would change.";
  return {
    status: "ready", summary,
    before: outcome.before.map((id) => ({ entry: key(id), change: leaves.has(id) ? "leaves" : "stays" })),
    after: outcome.after.map((id) => ({ entry: key(id), change: joins.has(id) ? "joins" : "stays" })),
  };
}
