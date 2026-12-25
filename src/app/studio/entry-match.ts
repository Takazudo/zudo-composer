import { plainText } from "./entry-text";
import type { SiteIndex } from "./site-index";

/** Whether an Entry can be found by this text: in what its row shows, its id, its type's name or any value. */
export function entryMatches(index: SiteIndex, key: string, query: string): boolean {
  const info = index.entry(key);
  if (!info) return false;
  const type = index.type(info.type);
  const values = type?.model.document.fields.map((field) => plainText(field, info.record.values[field.id])) ?? [];
  return [info.title, info.subtitle, info.ref.recordId, type?.name ?? "", ...values].join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}
