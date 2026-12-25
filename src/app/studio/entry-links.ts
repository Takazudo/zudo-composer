import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRecord, ContentEntryRef, ContentModelRecord, ContentValueSchema } from "../../content/model";
import { entryKey } from "./entry-refs";
import type { SiteIndex } from "./site-index";

function collect(schema: ContentValueSchema, value: JsonValue | undefined, found: Set<string>): void {
  if (value === undefined || value === null) return;
  if (schema.kind === "reference") {
    const { providerId, modelId, recordId } = value as Partial<ContentEntryRef>;
    if (providerId && modelId && recordId) found.add(entryKey({ providerId, modelId, recordId }));
  } else if (schema.kind === "reference-list" && Array.isArray(value)) {
    for (const item of value) collect({ kind: "reference", target: schema.target }, item, found);
  } else if (schema.kind === "list" && Array.isArray(value)) {
    for (const item of value) collect(schema.item, item, found);
  } else if (schema.kind === "object" && typeof value === "object" && !Array.isArray(value)) {
    for (const field of schema.fields) collect(field, (value as Readonly<Record<string, JsonValue>>)[field.id], found);
  }
}

/** Entries that a record names in its fields, in field order, whether or not they still exist. */
export function namedEntries(model: ContentModelRecord, record: ContentEntryRecord): ReadonlySet<string> {
  const found = new Set<string>();
  for (const field of model.document.fields) collect(field, record.values[field.id], found);
  return found;
}

/** Entries that this one names in its fields, in field order. */
export function entryReferences(index: SiteIndex, key: string): readonly string[] {
  const info = index.entry(key);
  const type = info && index.type(info.type);
  return info && type ? [...namedEntries(type.model, info.record)].filter((other) => index.entry(other)) : [];
}

/** Entries that name this one. */
export function entryReferrers(index: SiteIndex, key: string): readonly string[] {
  return index.types.flatMap((type) => type.entries).filter((other) => other !== key && entryReferences(index, other).includes(key));
}
