import { plainText } from "./entry-text";
import type { EntryInfo, SiteIndex } from "./site-index";
import type { EntryFilter } from "./studio-state";

/** Whether an Entry can be found by this text: in what its row shows, its id, its type's name or any value. */
export function entryMatches(index: SiteIndex, key: string, query: string): boolean {
  const info = index.entry(key);
  if (!info) return false;
  const type = index.type(info.type);
  const values = type?.model.document.fields.map((field) => plainText(field, info.record.values[field.id])) ?? [];
  return [info.title, info.subtitle, info.ref.recordId, type?.name ?? "", ...values].join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

/** An Entry that needs attention is a draft or published all the same, and is found under both. */
export function entryInState(info: EntryInfo | undefined, filter: EntryFilter): boolean {
  if (!info || filter === "all") return info !== undefined;
  return filter === "attention" ? info.state === "attention" : (info.drafted || info.offline) === (filter === "draft");
}
