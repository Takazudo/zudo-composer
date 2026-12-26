import { sameEditorialValue } from "../../content/editorial/differences";
import type { ContentEntryRecord } from "../../content/model";
import type { MappingCollectionQuery } from "../../mapping/model";
import { conditionMatches } from "../../mapping/resolver/collection";
import type { SiteProject } from "../../site-project/model/types";
import type { EntryValues } from "./entry-drafts";
import { entryKey, entryRef } from "./entry-refs";
import type { TypeInfo } from "./site-index";

/** A type's Entries as `project` holds them, in the list's order. The list itself follows a moment after an edit. */
export function entriesNow(project: SiteProject | null, { providerId, modelId, entries }: Pick<TypeInfo, "providerId" | "modelId" | "entries">): readonly ContentEntryRecord[] {
  const now = new Map<string, ContentEntryRecord>();
  for (const entry of project?.providers.content.find(({ id }) => id === providerId)?.entries ?? []) if (entry.modelId === modelId) now.set(entryKey(entryRef(providerId, entry)), entry);
  const listed = entries.flatMap((key) => {
    const entry = now.get(key);
    now.delete(key);
    return entry ?? [];
  });
  return [...listed, ...now.values()];
}

/**
 * What a new Entry starts with, so it appears where the author is working: the
 * group of the Entries next to it (else the first group there is), what the
 * list it is added to asks for, the next number in that group's order, and No
 * for every other yes/no field. `lists` are the rules behind the open page.
 */
export function newEntryValues(type: Pick<TypeInfo, "model" | "orderField" | "scopeField">, existing: readonly ContentEntryRecord[], beside: ContentEntryRecord | undefined = existing[0], lists: readonly MappingCollectionQuery[] = []): EntryValues {
  const { orderField, scopeField } = type;
  const { fields } = type.model.document;
  const values: Record<string, EntryValues[string]> = {};
  for (const field of fields) if (field.kind === "boolean") values[field.id] = false;
  const choices = fields.find((field) => field.id === scopeField);
  const group = scopeField === undefined ? undefined : beside?.values[scopeField] ?? (choices?.kind === "choice" ? choices.options[0]?.value : undefined);
  if (scopeField !== undefined && group !== undefined) values[scopeField] = group;
  const list = lists.find(({ conditions }) => conditions.every((condition) => conditionMatches(beside?.values[condition.fieldId], condition))) ?? lists[0];
  for (const { fieldId, operator, value } of list?.conditions ?? []) {
    if (value === undefined) continue;
    const kind = fields.find((field) => field.id === fieldId)?.kind;
    if (operator === "equals") values[fieldId] = value;
    if (operator === "contains") values[fieldId] = kind === "list" || kind === "reference-list" ? [value] : value;
  }
  if (orderField !== undefined) values[orderField] = nextOrder(type, existing, scopeField === undefined ? undefined : values[scopeField]);
  return values;
}

/** One past the last number used in the same group. */
export function nextOrder({ orderField, scopeField }: Pick<TypeInfo, "orderField" | "scopeField">, existing: readonly ContentEntryRecord[], scope: EntryValues[string] | undefined): number {
  const used = existing
    .filter((entry) => scopeField === undefined || sameEditorialValue(entry.values[scopeField], scope))
    .map((entry) => (orderField === undefined ? undefined : entry.values[orderField]))
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return Math.floor(Math.max(0, ...used)) + 1;
}
