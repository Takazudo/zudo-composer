// Which rule puts which Entries where. Rules are written in source code; the
// editor names them, shows what they pick and where it goes.

import type { ContentEntryRef } from "../../../content/model";
import { evaluateCollectionQuery } from "../../../mapping/resolver/collection";
import type { MappingCollectionQuery, MappingRecord } from "../../../mapping/model";
import type { SiteProject } from "../../../site-project/model/types";
import type { SitemapNode } from "../../../sitemapper/model/types";
import { entryKey, entryRef, typeKey } from "../entry-refs";
import type { SiteIndex, TypeInfo } from "../site-index";

/** `list` fills a part of a page, `pages` makes a page from each Entry, `page` shows one Entry on one page. */
export type RuleKind = "list" | "pages" | "page";

export interface RulePlace {
  readonly pathname: string;
  /** The part of the page, or the page itself. */
  readonly label: string;
  /** The component to point at; a whole page has none. */
  readonly nodeId?: string;
}

export interface ContentRule {
  /** `typeKey` of the provider and the record. */
  readonly key: string;
  /** The author's name for it, or else what it fills and with what. */
  readonly name: string;
  readonly kind: RuleKind;
  readonly record: MappingRecord;
  readonly type: TypeInfo;
  /** The Entries it picks now, in their order, list by list where that depends on the place. */
  readonly entries: readonly string[];
  readonly places: readonly RulePlace[];
  /** The Entry field that holds the address of each page it makes. */
  readonly addressField?: string;
}

/** Whether source code names a rule or a composition in words, not by a bare key such as `home-news-list`. */
export function namedInWords({ id, document: { name } }: { readonly id: string; readonly document: { readonly name: string } }): boolean {
  return name !== id && !/^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(name);
}

/** What a rule without a name of its own is called: the part it fills, or its type where the parts have several names, and the one Entry or the pages that tell which. */
function nameByPlace(index: SiteIndex, { kind, record: { document: { mode, name } }, type, entries, places }: Omit<ContentRule, "key" | "name">): string {
  if (kind === "pages") return type.name;
  const [first] = places;
  if (!first) return name;
  if (kind === "page") return first.label;
  const one = !type.single && mode.kind === "collection" && mode.query.limit === 1 && entries.length === 1 ? index.entry(entries[0]!)?.title : undefined;
  const pages = new Set(places.map(({ pathname }) => pathname)).size;
  const part = places.some(({ label }) => label !== first.label) ? type.name : first.label;
  return `${part} · ${one ?? (pages === 1 ? index.page(first.pathname)!.title : `${pages} pages`)}`;
}

/** Whether a rule picks other Entries wherever its list stands inside another Entry. */
export const dependsOnPlace = ({ conditions, fromEnclosing, excludeEnclosing }: MappingCollectionQuery): boolean => !!excludeEnclosing || !!fromEnclosing || conditions.some(({ operator }) => operator === "refers-to-enclosing");

const nodesOf = (nodes: readonly SitemapNode[]): readonly SitemapNode[] => nodes.flatMap((node) => [node, ...nodesOf(node.children)]);

/** Every rule of the project, type by type. `project` is the one the pages are made from. */
export function contentRules(index: SiteIndex, project: SiteProject, types: readonly TypeInfo[] = index.types): readonly ContentRule[] {
  const sitemap = project.providers.sitemaps.find((provider) => provider.id === index.sitemap?.providerId)?.records.find((record) => record.id === index.sitemap?.recordId);
  const pages = new Map<string, { node: SitemapNode; addressField?: string }[]>();
  for (const node of nodesOf(sitemap?.document.root ?? [])) {
    if (node.source.kind !== "mapping") continue;
    const { ref, route } = node.source;
    const key = typeKey(ref.providerId, ref.recordId);
    pages.set(key, [...pages.get(key) ?? [], { node, ...(route.kind === "entry-field" ? { addressField: route.fieldId } : {}) }]);
  }
  const lists = new Map<string, RulePlace[]>();
  for (const { pathname } of index.pages) {
    for (const { mapping, title, nodeId } of index.outline(pathname).rules) {
      const key = typeKey(mapping.providerId, mapping.recordId), known = lists.get(key) ?? [];
      if (!known.some((place) => place.pathname === pathname && place.nodeId === nodeId)) lists.set(key, [...known, { pathname, label: title, ...(nodeId === undefined ? {} : { nodeId }) }]);
    }
  }
  const picked = (key: string, record: MappingRecord, type: TypeInfo): readonly string[] => {
    const { mode, contentModel: { providerId } } = record.document;
    if (mode.kind !== "collection") return [];
    const entries = project.providers.content.find((provider) => provider.id === providerId)?.entries ?? [];
    const queries = dependsOnPlace(mode.query) ? index.pages.flatMap(({ pathname }) => index.lists(pathname).flatMap((list) => (list.rule === key ? [list] : []))) : [{ query: mode.query, enclosing: [] }];
    const owner = (ref: ContentEntryRef) => {
      const source = index.entry(entryKey(ref));
      const model = source && index.type(source.type)?.model;
      return source && model ? { record: source.record, model } : undefined;
    };
    return [...new Set(queries.flatMap(({ query, enclosing }) => evaluateCollectionQuery({ model: type.model, providerId, entries, query, enclosing, owner }).entries.map((entry) => entryKey(entryRef(providerId, entry)))))];
  };
  const rules = project.providers.mappings.flatMap((provider) => provider.records.flatMap((record): ContentRule[] => {
    const key = typeKey(provider.id, record.id);
    const type = index.type(typeKey(record.document.contentModel.providerId, record.document.contentModel.recordId));
    if (!type) return [];
    const nodes = pages.get(key) ?? [];
    const made = index.pages.filter((page) => nodes.some(({ node }) => node.id === page.nodeId));
    const addressField = nodes.find((row) => row.addressField !== undefined)?.addressField;
    const kind: RuleKind = addressField !== undefined ? "pages" : record.document.mode.kind === "collection" ? "list" : "page";
    const shown = made.flatMap(({ pathname }) => { const entry = index.route(pathname)?.selectedEntry; return entry ? [entryKey(entry)] : []; });
    const rule = {
      kind, record, type,
      entries: kind === "list" ? picked(key, record, type) : [...new Set(shown)],
      places: [...lists.get(key) ?? [], ...made.map(({ pathname, title }) => ({ pathname, label: title }))],
      ...(addressField === undefined ? {} : { addressField }),
    };
    return [{ key, name: namedInWords(record) ? record.document.name : nameByPlace(index, rule), ...rule }];
  }));
  return types.flatMap((type) => rules.filter((rule) => rule.type.key === type.key));
}
