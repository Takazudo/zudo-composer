// What an edit does to the site beyond the field itself: which places change,
// and the one thing worth saying about where the Entry shows.

import { sameEditorialValue } from "../../content/editorial/differences";
import { conditionMatches } from "../../mapping/resolver/collection";
import type { SiteProject } from "../../site-project";
import { metadataFieldIds, type PageMetadata } from "../../site-project/page-head";
import type { EntryValues } from "./entry-drafts";
import { entryKey } from "./entry-refs";
import type { EntryInfo, PageInfo, Placement, SiteIndex, TypeInfo } from "./site-index";

/** The places that look different once `changed` is published. Position and group decide about all of them. */
export function affectedPlaces(type: Pick<TypeInfo, "orderField" | "scopeField">, placements: readonly Placement[], changed: readonly string[]): readonly Placement[] {
  if (changed.length === 0 || changed.some((id) => id === type.orderField || id === type.scopeField)) return placements;
  return placements.filter((place) => place.fields.some((id) => changed.includes(id)));
}

export interface EntryEdit {
  readonly index: SiteIndex;
  /** The site as visitors see it, once it is known. */
  readonly original: SiteIndex | null;
  readonly type: TypeInfo;
  readonly entry: EntryInfo;
  /** What visitors see now; null for an Entry they have never seen. */
  readonly live: EntryValues | null;
  /** Fields that differ from `live`. */
  readonly changed: readonly string[];
}

function sameValue(left: EntryValues | undefined, right: EntryValues | undefined, id: string | undefined): boolean {
  return id === undefined || sameEditorialValue(left?.[id], right?.[id]);
}

function placeName(index: SiteIndex, place: Placement): string {
  const page = index.page(place.pathname)?.title ?? place.pathname;
  return page === place.label ? page : `${page} · ${place.label}`;
}

const samePlace = (left: Placement, right: Placement) => left.pathname === right.pathname && left.label === right.label;

const unique = <T>(values: readonly T[]): readonly T[] => [...new Set(values)];

function listed(names: readonly string[]): string {
  const [first = "", second, ...rest] = unique(names);
  if (second === undefined) return first;
  return rest.length ? `${first}, ${second} and ${rest.length} more` : `${first} and ${second}`;
}

/** The page whose own texts an Entry holds. */
export function pageOfTexts(index: SiteIndex, key: string): PageInfo | undefined {
  return index.pages.find(({ texts }) => texts && entryKey(texts) === key);
}

/** The same where the page has Metadata to open. */
export function describedPage(index: SiteIndex, key: string): PageInfo | undefined {
  const page = pageOfTexts(index, key);
  return page?.metadata && page;
}

/** The fields of a page's metadata that nothing on a page shows, sorts or chooses by. */
export function unseenMetadataFields(project: SiteProject, row: PageMetadata): readonly string[] {
  const read = new Set(project.providers.mappings.flatMap(({ records }) => records.flatMap(({ document: { contentModel, bindings, mode } }) => {
    if (contentModel.providerId !== row.providerId || contentModel.recordId !== row.modelId) return [];
    const query = mode.kind === "collection" ? [...mode.query.conditions, ...mode.query.sort].map(({ fieldId }) => fieldId) : [];
    return [...bindings.flatMap(({ sourceFieldId }) => sourceFieldId ?? []), ...query];
  })));
  return metadataFieldIds(row).filter((id) => !read.has(id));
}

/** Fields only the page's Metadata edits, so the form of the Entry leaves them out. */
export function metadataOnlyFields(project: SiteProject, index: SiteIndex, key: string): readonly string[] {
  const row = describedPage(index, key)?.metadata;
  return row ? unseenMetadataFields(project, row).filter((id) => id !== row.title && id !== row.description) : [];
}

/** Why a new Entry stays out of lists that show others of its type. Lists of another group are no news. */
function leftOut({ index, type, entry }: EntryEdit): string | undefined {
  const { placements, record: { values } } = entry;
  const others = type.entries.filter((key) => key !== entry.key).flatMap((key) => index.entry(key)?.placements ?? []);
  const missing = others.filter((place) => !placements.some((here) => samePlace(place, here)) && index.page(place.pathname)?.entry === undefined).map((place) => {
    const lists = index.lists(place.pathname).flatMap((list) => (list.type === type.key ? [list.query] : []));
    const asks = lists.flatMap(({ conditions }) => conditions.filter((condition) => !conditionMatches(values[condition.fieldId], condition)).map(({ fieldId }) => fieldId));
    return { name: placeName(index, place), asks, limit: lists[0]?.limit };
  }).filter(({ asks }) => !asks.includes(type.scopeField ?? ""));
  const say = (rows: typeof missing, one: string, many: string, rest: string) => {
    const names = unique(rows.map(({ name }) => name));
    return names.length ? `${listed(names)} ${names.length > 1 ? many : one} ${rest}.` : undefined;
  };
  const byField = missing.filter(({ asks }) => asks.length > 0);
  const labels = unique(byField.flatMap(({ asks }) => asks)).map((id) => type.model.document.fields.find((field) => field.id === id)?.label ?? id);
  const full = missing.filter(({ asks, limit }) => asks.length === 0 && limit !== undefined);
  const fixed = type.scopeField === undefined ? missing.filter(({ limit }) => limit === undefined) : [];
  return say(byField, "chooses", "choose", `entries by ${listed(labels)}`)
    ?? say(full, "shows", "show", `only the first ${full[0]?.limit} entries`)
    ?? say(fixed, "shows", "show", `entries chosen in source code. New entries appear on ${listed(placements.map((place) => placeName(index, place)))}`);
}

/** The most useful single remark about where this Entry shows, or nothing. `next` is what brings changes to visitors. */
export function placementNote(edit: EntryEdit, incomplete: boolean, next: "release" | "publish" = "release"): string | undefined {
  const { index, original, type, entry, live, changed } = edit;
  const { placements, record } = entry;
  const values = record.values;
  const page = pageOfTexts(index, entry.key);
  if (placements.length === 0 && !page) {
    if (entry.offline) return "Unpublished. Visitors do not see it.";
    if (live !== null && record.lifecycle !== "published") return `Unpublished. It leaves the site with the next ${next}.`;
    return incomplete ? "It shows on the site once its required fields are filled in." : "No placement yet. This draft needs a matching section in source code.";
  }
  const order = type.orderField === undefined ? undefined : values[type.orderField];
  if (order !== undefined && type.entries.some((key) => {
    const other = key === entry.key ? undefined : index.entry(key)?.record.values;
    return other !== undefined && other[type.orderField!] === order && sameValue(other, values, type.scopeField);
  })) return "Another entry has this display order. Entries with the same number are sorted by ID.";

  const slugChanged = type.model.document.fields.some((field) => field.kind === "slug" && (live === null || changed.includes(field.id)));
  const before = original?.entry(entry.key)?.placements ?? [];
  if (live !== null && changed.length && before.length) {
    const left = before.filter((place) => !placements.some((now) => samePlace(place, now)));
    const joined = placements.filter((place) => !before.some((then) => samePlace(place, then)));
    // A generated page takes its places along when its address changes.
    const own = original!.pages.find((candidate) => candidate.entry === entry.key);
    const now = index.pages.find((candidate) => candidate.entry === entry.key);
    if (own && now && own.pathname !== now.pathname) return `Its page moves from ${own.address} to ${now.address}.`;
    if (left[0] && joined[0]) return `Moves from ${placeName(original!, left[0])} to ${placeName(index, joined[0])}.`;
    if (left[0]) return `No longer shows on ${listed(left.map((place) => placeName(original!, place)))}.`;
  }
  if (slugChanged) {
    const owner = page ?? (live === null ? type.entries.map((key) => describedPage(index, key)).find((candidate) => candidate?.metadataShared) : undefined);
    if (owner?.metadataShared && !owner.entry) return "List preview only for this slug. A new article route requires a source change.";
  }
  const isAddress = (value: unknown) => value === page?.pathname || value === page?.address;
  if (page && changed.some((id) => isAddress(live?.[id]) || isAddress(values[id]))) return "Routes are defined in source. Changing this value cannot move a page.";
  return live === null && placements.length ? leftOut(edit) : undefined;
}

/** Names the edited fields that no page shows, so nobody looks for them in the preview. */
export function unshownNote({ type, entry, changed, index }: Pick<EntryEdit, "type" | "entry" | "changed" | "index">): string | undefined {
  const texts = pageOfTexts(index, entry.key)?.texts;
  const described = new Set(texts ? metadataFieldIds(texts) : []);
  const hidden = type.model.document.fields.filter((field) => changed.includes(field.id) && field.id !== type.orderField && field.id !== type.scopeField
    && !described.has(field.id) && !entry.placements.some((place) => place.fields.includes(field.id)));
  return hidden.length ? `No visual preview for ${hidden.map((field) => field.label).join(", ")}.` : undefined;
}
