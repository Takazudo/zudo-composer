// What an edit does to the site beyond the field itself: which places change,
// and the one thing worth saying about where the Entry shows.

import { sameEditorialValue } from "../../content/editorial/differences";
import type { SiteProject } from "../../site-project";
import { metadataFieldIds } from "../../site-project/page-head";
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
  return `${index.page(place.pathname)?.title ?? place.pathname} · ${place.label}`;
}

const samePlace = (left: Placement, right: Placement) => left.pathname === right.pathname && left.label === right.label;

function listed(names: readonly string[]): string {
  const unique = [...new Set(names)];
  const [first = "", second, ...rest] = unique;
  if (second === undefined) return first;
  return rest.length ? `${first}, ${second} and ${rest.length} more` : `${first} and ${second}`;
}

/** The page an Entry describes: its title, description and social fields come from it. */
export function describedPage(index: SiteIndex, key: string): PageInfo | undefined {
  return index.pages.find((page) => page.metadata && entryKey(page.metadata) === key);
}

/** Fields nothing on a page reads. The page's Metadata edits them, so the form of the Entry leaves them out. */
export function metadataOnlyFields(project: SiteProject, index: SiteIndex, key: string): readonly string[] {
  const row = describedPage(index, key)?.metadata;
  if (!row) return [];
  const read = new Set(project.providers.mappings.flatMap(({ records }) => records.flatMap(({ document: { contentModel, bindings, mode } }) => {
    if (contentModel.providerId !== row.providerId || contentModel.recordId !== row.modelId) return [];
    const query = mode.kind === "collection" ? [...mode.query.conditions, ...mode.query.sort].map(({ fieldId }) => fieldId) : [];
    return [...bindings.flatMap(({ sourceFieldId }) => sourceFieldId ?? []), ...query];
  })));
  return [row.keywords, row.ogTitle, row.ogDescription, row.ogImage].filter((id) => id !== undefined && !read.has(id)) as string[];
}

/** The most useful single remark about where this Entry shows, or nothing. */
export function placementNote({ index, original, type, entry, live, changed }: EntryEdit, incomplete: boolean): string | undefined {
  const { placements, record } = entry;
  const values = record.values;
  const page = describedPage(index, entry.key);
  if (placements.length === 0 && !page) {
    if (live !== null && record.lifecycle !== "published") return "Unpublished. It leaves the site with the next release.";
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
    if (own && now && own.pathname !== now.pathname) return `Its page moves from ${own.pathname} to ${now.pathname}.`;
    if (left[0] && joined[0]) return `Moves from ${placeName(original!, left[0])} to ${placeName(index, joined[0])}.`;
    if (left[0]) return `No longer shows on ${listed(left.map((place) => placeName(original!, place)))}.`;
  }
  if (slugChanged) {
    const owner = page ?? (live === null ? type.entries.map((key) => describedPage(index, key)).find((candidate) => candidate?.metadataShared) : undefined);
    if (owner?.metadataShared && !owner.entry) return "List preview only for this slug. A new article route requires a source change.";
  }
  if (page && changed.some((id) => live?.[id] === page.pathname || values[id] === page.pathname)) return "Routes are defined in source. Changing this value cannot move a page.";
  if (live === null && type.scopeField === undefined && placements.length) {
    const others = type.entries.filter((key) => key !== entry.key).flatMap((key) => index.entry(key)?.placements ?? []);
    const chosen = others.filter((place) => !placements.some((here) => samePlace(place, here)) && index.page(place.pathname)?.entry === undefined);
    if (chosen.length) return `${listed(chosen.map((place) => placeName(index, place)))} shows entries chosen in source code. New entries appear on ${listed(placements.map((place) => placeName(index, place)))}.`;
  }
  return undefined;
}

/** Names the edited fields that no page shows, so nobody looks for them in the preview. */
export function unshownNote({ type, entry, changed, index }: Pick<EntryEdit, "type" | "entry" | "changed" | "index">): string | undefined {
  const metadata = describedPage(index, entry.key)?.metadata;
  const described = new Set(metadata ? metadataFieldIds(metadata) : []);
  const hidden = type.model.document.fields.filter((field) => changed.includes(field.id) && field.id !== type.orderField && field.id !== type.scopeField
    && !described.has(field.id) && !entry.placements.some((place) => place.fields.includes(field.id)));
  return hidden.length ? `No visual preview for ${hidden.map((field) => field.label).join(", ")}.` : undefined;
}
