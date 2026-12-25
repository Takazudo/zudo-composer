import { sameEditorialValue } from "../../content/editorial/differences";
import type { ContentEntryRecord } from "../../content/model";
import type { EntryValues } from "./entry-drafts";
import type { TypeInfo } from "./site-index";

/**
 * What a new Entry starts with, so it appears where the author is working: the
 * group of the Entries next to it, the next number in that group's order, and
 * No for every yes/no field.
 */
export function newEntryValues(type: Pick<TypeInfo, "model" | "orderField" | "scopeField">, existing: readonly ContentEntryRecord[], beside?: ContentEntryRecord): EntryValues {
  const { orderField, scopeField } = type;
  const values: Record<string, EntryValues[string]> = {};
  for (const field of type.model.document.fields) if (field.kind === "boolean") values[field.id] = false;
  const scope = scopeField === undefined ? undefined : beside?.values[scopeField];
  if (scopeField !== undefined && scope !== undefined) values[scopeField] = scope;
  if (orderField !== undefined) values[orderField] = nextOrder(type, existing, scope);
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
