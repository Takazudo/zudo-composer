// The places in Content that take a file, for choosing one from the file's side.

import type { JsonObject, JsonValue } from "@zudo-composer/component-contract";
import type { ContentAssetUse, ContentFieldDefinition, ContentValueSchema } from "../../../content";
import type { EntryValues } from "../entry-drafts";
import type { SiteIndex } from "../site-index";

export interface ContentSlot {
  readonly id: string;
  readonly entry: string;
  readonly title: string;
  /** The Content type and the field, as the author knows them. */
  readonly detail: string;
  readonly use: ContentAssetUse["kind"];
  /** The field and what leads to the slot inside it. */
  readonly path: readonly [string, ...(string | number)[]];
  /** A list the file joins; elsewhere it takes the place of what is there. */
  readonly append: boolean;
  /** The file there now. */
  readonly current?: { readonly providerId: string; readonly assetId: string };
}

const child = (value: JsonValue | undefined, key: string | number): JsonValue | undefined => (value !== null && typeof value === "object" ? (value as Record<string | number, JsonValue>)[key] : undefined);

/** Every slot of every Entry in reading order. A picture fits anywhere; other files not where a picture is shown. */
export function contentSlots(index: SiteIndex, image: boolean): readonly ContentSlot[] {
  const slots: ContentSlot[] = [];
  for (const type of index.types) for (const key of type.entries) {
    const info = index.entry(key)!;
    const visit = (schema: ContentValueSchema, value: JsonValue | undefined, labels: readonly string[], path: ContentSlot["path"]): void => {
      const list = schema.kind === "list";
      const item = list ? schema.item : schema;
      if (item.kind === "asset-use") {
        if (item.use === "image" && !image) return;
        const asset = list ? undefined : child(value, "asset") as { providerId: string; assetId: string } | undefined;
        slots.push({ id: JSON.stringify([key, ...path]), entry: key, title: info.title, detail: [type.name, ...labels].join(" · "), use: item.use, path, append: list, ...(asset ? { current: asset } : {}) });
      } else if (schema.kind === "object") {
        for (const field of schema.fields as readonly ContentFieldDefinition[]) visit(field, child(value, field.id), [...labels, field.label], [...path, field.id]);
      } else if (list && Array.isArray(value)) value.forEach((entry, at) => visit(item, entry, [...labels, String(at + 1)], [...path, at]));
    };
    for (const field of type.model.document.fields) visit(field, info.record.values[field.id], [field.label], [field.id]);
  }
  return slots;
}

/** The Entry's values with the file in its slot. What the slot says about its file, such as the alternative text, stays. */
export function fillSlot(values: EntryValues, { path, append }: Pick<ContentSlot, "path" | "append">, use: ContentAssetUse): EntryValues {
  const put = (value: JsonValue | undefined, [key, ...rest]: readonly (string | number)[]): JsonValue => {
    if (key === undefined) {
      if (append) return [...(Array.isArray(value) ? value : []), use as unknown as JsonValue];
      return (child(value, "asset") === undefined ? use : { ...(value as JsonObject), asset: use.asset }) as unknown as JsonValue;
    }
    const next = put(child(value, key), rest);
    return typeof key === "number" ? (value as readonly JsonValue[]).map((item, at) => (at === key ? next : item)) : { ...(value as JsonObject | undefined), [key]: next };
  };
  return put(values, path) as EntryValues;
}
