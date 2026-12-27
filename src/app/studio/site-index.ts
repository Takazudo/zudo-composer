// What the editor knows about one compiled site: its pages as a tree, every
// Entry as a list row, and where each Entry shows. Built from the same compiled
// routes the preview renders, so a place named here is an element on the page.

import type { ComponentPackManifest, JsonValue } from "@zudo-composer/component-contract";
import { diagnoseContentEntryCompleteness } from "../../content/library";
import type { ContentEntryRecord, ContentEntryRef, ContentFieldDefinition, ContentModelRecord } from "../../content/model";
import { evaluateCollectionQuery, isScalarQueryField, queryInside } from "../../mapping/resolver/collection";
import type { MappingCollectionQuery } from "../../mapping/model";
import { enclosingEntries } from "../../site-project/compiler/enclosing";
import { groupBy } from "../../shared/group-by";
import type { SiteCompiledRoute, SiteCompilerDiagnostic } from "../../site-project/compiler/types";
import type { SiteProject } from "../../site-project/model/types";
import { createFieldUses, type FieldUse } from "../../site-project/rendered/occurrences";
import { findPageMetadata, isFilePath, metadataFieldIds, visitorPath, type PageMetadata, type PageMetadataBinding, type SiteHead } from "../../site-project/page-head";
import { renderedRoute, type RenderedTarget } from "../../site-project/rendered/targets";
import type { SitemapDocument, SitemapNode } from "../../sitemapper/model/types";
import { authoredPath } from "../../sitemapper/routes/expand";
import { changedFields } from "./entry-drafts";
import { namedEntries } from "./entry-links";
import { entryKey, entryRef, parseEntryKey, typeKey } from "./entry-refs";
import { entryText, entryTextFields, plainText, type EntryPresentation, type EntryText, type EntryTextFields } from "./entry-text";
import { createPlaceNames, pageNodes, type ComponentPresentation, type PageNodes } from "./place-names";
import { readablePath } from "./readable-path";
import { createPageOutlines, type PageOutline } from "./structure/page-outline";

export const NO_ADDRESS = "This page has no address until its slug is filled in and valid.";
/** What keeps a page from showing, for the person writing it, by compiler diagnostic. */
const PAGE_PROBLEMS: Readonly<Record<string, string>> = {
  "entry-slug-missing": NO_ADDRESS,
  "entry-slug-invalid": NO_ADDRESS,
  "route-collision": "Another page has the same address.",
  "single-entry-count": "The entry this page shows is missing.",
  "unassigned-page": "This page is planned but not built yet.",
};
const CODE_PROBLEM = "This page cannot be shown until its source code is fixed.";

function decodeURIPath(pathname: string): string {
  try { return decodeURI(pathname); } catch { return pathname; }
}

export type EntryState = "published" | "draft" | "attention";

export interface PageInfo {
  /** Visitor path, unique in the site. */
  readonly pathname: string;
  /** The same as people read it. */
  readonly address: string;
  readonly title: string;
  readonly nodeId: string;
  readonly parent: string | null;
  readonly children: readonly string[];
  readonly home: boolean;
  /** Not linked from the page tree, such as the 404 page. */
  readonly system: boolean;
  /** The Entry a generated page was made from. */
  readonly entry?: string;
  /** The Entry with this page's own texts, and which of its fields hold the title, description and social fields. */
  readonly texts?: PageMetadata;
  /** The same on a page search engines may list. Others have no Metadata to edit. */
  readonly metadata?: PageMetadata;
  /** The title also shows on the page itself, so one edit changes both. */
  readonly metadataShared: boolean;
  /** Why this page cannot be shown yet. */
  readonly problem?: string;
  /** The same for whoever maintains the site's code. */
  readonly problemDetail?: string;
}

/** One rendered element that shows an Entry, and which element inside it shows each field. */
export interface PlacementArea {
  readonly nodeId: string;
  readonly fields: readonly { readonly fieldId: string; readonly nodeId: string }[];
}

/** One named place on a page where an Entry shows. */
export interface Placement {
  readonly pathname: string;
  readonly label: string;
  /** In page order; the first is the one to scroll to. */
  readonly areas: readonly [PlacementArea, ...PlacementArea[]];
  /** Every field shown here, without repeats. */
  readonly fields: readonly string[];
}

export interface PlaceOnPage { readonly entry: string; readonly placement: Placement }

export interface EntryInfo {
  readonly key: string;
  readonly ref: ContentEntryRef;
  readonly type: string;
  readonly record: ContentEntryRecord;
  readonly title: string;
  readonly subtitle: string;
  /** Position in the site's own order, as shown in a list. */
  readonly index: string;
  readonly state: EntryState;
  /** Visitors see something else, or nothing yet. */
  readonly drafted: boolean;
  /** Taken off the site: visitors no longer see it, and that is as it should be. */
  readonly offline: boolean;
  /** The fields that differ from what visitors see; empty for a new Entry. */
  readonly changed: readonly string[];
  readonly placements: readonly Placement[];
}

export interface TypeInfo {
  readonly key: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly name: string;
  /** It holds one Entry and is not a list. */
  readonly single: boolean;
  readonly model: ContentModelRecord;
  /** Entry keys in site order. */
  readonly entries: readonly string[];
  /** How many Entries visitors see differently, or still see. */
  readonly drafts: number;
  /** The number field the site's lists sort by, and the field they pick a group with. */
  readonly orderField?: string;
  readonly scopeField?: string;
  /** The slug that gives an Entry its own address; other slugs only name another Entry's. */
  readonly addressField?: string;
}

export interface PageGroup {
  readonly kind: "list" | "single" | "page-text";
  readonly type: string;
  /** None for a list of the page that nothing was added to yet. */
  readonly entries: readonly string[];
  /** Shows on every page, such as the header navigation. */
  readonly shared: boolean;
}

/** A list that a rule fills on one page. */
export interface PageList {
  /** The element it fills. */
  readonly nodeId: string;
  /** `typeKey` of the provider and the record of the rule. */
  readonly rule: string;
  readonly type: string;
  /** What the rule asks for at this very place. */
  readonly query: MappingCollectionQuery;
  readonly enclosing?: readonly ContentEntryRef[];
}

export interface SiteIndex {
  readonly sitemap: { readonly providerId: string; readonly recordId: string } | null;
  readonly pages: readonly PageInfo[];
  /** Pathnames of the pages that start the tree. */
  readonly roots: readonly string[];
  readonly types: readonly TypeInfo[];
  readonly diagnostics: readonly SiteCompilerDiagnostic[];
  /** Pages that would look different, or have other metadata, once the drafts are published. */
  readonly draftPages: ReadonlySet<string>;
  /** Entries visitors still see although the project no longer holds them: the next release takes them off the site. */
  readonly removed: readonly { readonly key: string; readonly type: string; readonly title: string }[];
  page(pathname: string): PageInfo | undefined;
  type(key: string): TypeInfo | undefined;
  entry(key: string): EntryInfo | undefined;
  groups(pathname: string): readonly PageGroup[];
  /** The heading a page starts with, when that is one of its own texts. */
  heading(pathname: string): string | undefined;
  /** Every place on one page, in document order. */
  placementsOn(pathname: string): readonly PlaceOnPage[];
  /** Where to look at an Entry, or at one of its fields: on this page, or else on the first page that shows it. */
  mainPlacement(entry: string, pathname: string | undefined, fieldId?: string): Placement | undefined;
  /** The lists that rules fill on a page, in page order. */
  lists(pathname: string): readonly PageList[];
  /** The page's rendered components as a tree. */
  nodes(pathname: string): PageNodes;
  /** The same components as the sections an author would name. */
  outline(pathname: string): PageOutline;
  /** The compiled page itself, with the node ids the places above use. */
  route(pathname: string): SiteCompiledRoute | undefined;
}

export interface SiteIndexInput {
  /** Saved values with unsaved edits laid over them. */
  readonly project: SiteProject;
  /** What the drafts are compared with: the published site, or the saved records where that is unknown. */
  readonly published: SiteProject | null;
  readonly routes: readonly SiteCompiledRoute[];
  readonly diagnostics?: readonly SiteCompilerDiagnostic[];
  readonly manifest: ComponentPackManifest;
  readonly components?: ComponentPresentation;
  readonly entries?: EntryPresentation;
  /** By sitemap page id, the ids of the types whose lists come first on that page. */
  readonly lists?: Readonly<Record<string, readonly string[]>>;
  /** Ids of the types in the order authors find them; the others follow. */
  readonly typeOrder?: readonly string[];
  readonly pageMetadata?: readonly PageMetadataBinding[];
  readonly site?: SiteHead;
}

/** The field most queries of one type agree on, or undefined when none names one. */
function mostUsed(ids: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0];
}

/** Declared to hold one Entry, or used that way: there is one, and no rule would ever choose another. */
function holdsOne(project: SiteProject, providerId: string, model: ContentModelRecord, entries: number): boolean {
  if (model.document.kind === "single") return true;
  const rules = project.providers.mappings.flatMap((provider) => provider.records)
    .filter(({ document: { contentModel } }) => contentModel.providerId === providerId && contentModel.recordId === model.id);
  return entries === 1 && rules.length > 0 && rules.every(({ document: { mode } }) => mode.kind === "collection"
    && !mode.query.fromEnclosing && !mode.query.excludeEnclosing && mode.query.limit === 1 && mode.query.conditions.length + mode.query.sort.length === 0);
}

interface TypeOrder {
  readonly entries: readonly ContentEntryRecord[];
  readonly orderField: ContentFieldDefinition | undefined;
  readonly index: (entry: ContentEntryRecord, position: number) => string;
  readonly scope: ContentFieldDefinition | undefined;
}

/**
 * Entries in the order the site's own lists use, grouped by the field that
 * those lists filter on, unless more of them show every Entry together.
 * `shownAt` counts up through the pages.
 */
function orderEntries(project: SiteProject, providerId: string, model: ContentModelRecord, routeQuery: MappingCollectionQuery | undefined, entries: readonly ContentEntryRecord[], shownAt: (entry: ContentEntryRecord) => number | undefined): TypeOrder {
  const attached = new Set(project.collectionAttachments.map(({ mapping }) => typeKey(mapping.providerId, mapping.recordId)));
  const rules = project.providers.mappings.flatMap((provider) => provider.records.flatMap(({ id, document: { contentModel, mode } }) =>
    contentModel.providerId === providerId && contentModel.recordId === model.id && mode.kind === "collection" ? [{ query: mode.query, list: attached.has(typeKey(provider.id, id)) }] : []));
  const queries = rules.map(({ query }) => query);
  const lists = rules.filter(({ list }) => list).map(({ query }) => query);
  const field = (id: string | undefined) => model.document.fields.find((candidate) => candidate.id === id);
  const sortedBy = queries.flatMap((query) => query.sort[0] ? [query.sort[0].fieldId] : []);
  // A number the authors set for this purpose says more than what most lists happen to sort by.
  const chosen = model.document.fields.find((candidate) => candidate.key === "order" && candidate.kind === "number");
  const sortField = chosen && (sortedBy.length === 0 || sortedBy.includes(chosen.id)) ? chosen : field(mostUsed(sortedBy));
  const filtered = lists.flatMap((query) => query.conditions.filter(({ operator }) => operator === "equals" || operator === "refers-to-enclosing").map((condition) => condition.fieldId));
  const asked = mostUsed(filtered);
  // Omitting the current article still mixes authors. It does not group the list by author.
  const together = lists.filter((query) => !query.fromEnclosing && query.conditions.length === 0).length;
  const scope = filtered.filter((id) => id === asked).length < together ? undefined : field(asked);
  // On ties the page rule takes precedence over incidental lists, such as
  // filters with their own secondary sort. Provider records have no order.
  const sort = [routeQuery, ...queries].find((query) => query?.sort[0]?.fieldId === sortField?.id)?.sort
    ?? (sortField && isScalarQueryField(sortField) ? [{ fieldId: sortField.id, direction: "asc" as const }] : []);
  const query: MappingCollectionQuery = { publication: "include-drafts", conditions: [], sort, pins: [], limit: Math.max(1, entries.length) };
  const evaluated = model.document.kind === "collection" ? evaluateCollectionQuery({ model, providerId, entries, query }) : undefined;
  const sorted = evaluated?.status === "ready" ? evaluated.entries : entries;
  const groupable = scope && (scope.kind === "choice" || scope.kind === "reference") ? scope : undefined;
  const rank = new Map<string, number>();
  const rankOf = (entry: ContentEntryRecord) => {
    if (!groupable) return 0;
    const value = JSON.stringify(entry.values[groupable.id] ?? null);
    if (groupable.kind === "choice") {
      const at = groupable.options.findIndex((option) => JSON.stringify(option.value) === value);
      return at === -1 ? groupable.options.length : at;
    }
    if (!rank.has(value)) rank.set(value, rank.size);
    return rank.get(value)!;
  };
  // A referenced group comes where the site first shows one of its Entries, and after those in the order the rules name them.
  if (groupable?.kind === "reference") entries.map((entry) => ({ entry, at: shownAt(entry) ?? Infinity })).sort((left, right) => left.at - right.at)
    .forEach(({ entry, at }) => { if (at !== Infinity) rankOf(entry); });
  if (groupable?.kind === "reference") for (const candidate of queries) for (const condition of candidate.conditions) {
    if (condition.fieldId === groupable.id && condition.value !== undefined) {
      const value = JSON.stringify(condition.value);
      if (!rank.has(value)) rank.set(value, rank.size);
    }
  }
  const ranks = new Map(sorted.map((entry) => [entry.id, rankOf(entry)]));
  const ordered = [...sorted].sort((left, right) => ranks.get(left.id)! - ranks.get(right.id)!);
  return {
    entries: ordered,
    orderField: sortField?.kind === "number" ? sortField : undefined,
    scope: groupable,
    index(entry, position) {
      const value = sortField?.kind === "number" ? entry.values[sortField.id] : undefined;
      return String(typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : position + 1).padStart(2, "0");
    },
  };
}

function sitemapOf(project: SiteProject): { providerId: string; id: string; document: SitemapDocument } | null {
  const provider = project.providers.sitemaps.find((candidate) => candidate.id === project.activeSitemap.providerId);
  const record = provider?.records.find((candidate) => candidate.id === project.activeSitemap.recordId);
  return provider && record ? { providerId: provider.id, id: record.id, document: record.document } : null;
}

/** Per Content type, the field its pages take their address from. */
function pageAddressFields(project: SiteProject) {
  const fields = new Map<string, { fieldId: string; query?: MappingCollectionQuery }>();
  const read = (nodes: SitemapDocument["root"]) => {
    for (const { source, children } of nodes) {
      if (source.kind === "mapping" && source.route.kind === "entry-field") {
        const { ref, route } = source;
        const rule = project.providers.mappings.find((provider) => provider.id === ref.providerId)?.records.find((record) => record.id === ref.recordId);
        if (rule) fields.set(typeKey(rule.document.contentModel.providerId, rule.document.contentModel.recordId), { fieldId: route.fieldId, query: rule.document.mode.kind === "collection" ? rule.document.mode.query : undefined });
      }
      read(children);
    }
  };
  read(sitemapOf(project)?.document.root ?? []);
  return fields;
}

interface RoutesByAddress { readonly routes: readonly SiteCompiledRoute[]; readonly repeated: ReadonlySet<SiteCompiledRoute> }

/** One page per address: of several, the one visitors already find there. The pages below the others go with them. */
function ownAddresses(all: readonly SiteCompiledRoute[], retyped: (entry: ContentEntryRef) => boolean): RoutesByAddress {
  const byAddress = groupBy(all, ({ pathname }) => pathname);
  if (byAddress.size === all.length) return { routes: all, repeated: new Set() };
  const known = (route: SiteCompiledRoute) => ![route, ...route.ancestors].some(({ selectedEntry }) => selectedEntry && retyped(selectedEntry));
  const way = (pages: readonly Pick<SiteCompiledRoute["ancestors"][number], "nodeId" | "selectedEntry">[]) => JSON.stringify(pages.map(({ nodeId, selectedEntry }) => [nodeId, selectedEntry && entryKey(selectedEntry)]));
  const owners = new Set<SiteCompiledRoute>(), repeated = new Set<SiteCompiledRoute>(), left = new Set<string>();
  // An address begins with those of the pages above, so the shorter ones are settled first.
  for (const [, routes] of [...byAddress].sort(([one], [other]) => one.length - other.length)) {
    const standing = routes.filter(({ ancestors }) => !ancestors.some((_, at) => left.has(way(ancestors.slice(0, at + 1)))));
    const owner = standing.find(known) ?? standing[0];
    if (owner) owners.add(owner);
    for (const route of standing) {
      if (route === owner) continue;
      repeated.add(route);
      left.add(way([...route.ancestors, { nodeId: route.sitemapNode.id, ...(route.selectedEntry ? { selectedEntry: route.selectedEntry } : {}) }]));
    }
  }
  return { routes: all.filter((route) => owners.has(route)), repeated };
}

export function buildSiteIndex(input: SiteIndexInput): SiteIndex {
  const steps = siteIndexSteps(input);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** The same, a page at a time, so that a browser can answer its user in between. */
export function* siteIndexSteps(input: SiteIndexInput): Generator<void, SiteIndex, void> {
  const { project, published, manifest, components = {}, entries: presentation = {}, lists = {}, typeOrder = [], pageMetadata = [], site, diagnostics = [] } = input;
  const usesOn = createFieldUses(project, manifest);
  const publishedValues = new Map<string, ContentEntryRecord>();
  for (const provider of published?.providers.content ?? []) for (const entry of provider.entries) publishedValues.set(entryKey(entryRef(provider.id, entry)), entry);
  const addresses = pageAddressFields(project);
  const { routes, repeated } = ownAddresses(input.routes, (ref) => {
    const live = publishedValues.get(entryKey(ref));
    const field = addresses.get(typeKey(ref.providerId, ref.modelId))?.fieldId;
    const own = project.providers.content.find(({ id }) => id === ref.providerId)?.entries.find((entry) => entry.modelId === ref.modelId && entry.id === ref.recordId);
    return live === undefined || (field !== undefined && live.values[field] !== own?.values[field]);
  });
  const captured: { route: SiteCompiledRoute; nodes: PageNodes; targets: readonly RenderedTarget[]; compiled: SiteCompiledRoute }[] = [];
  const usesByPage = new Map<string, readonly FieldUse[]>();
  for (const compiled of routes) {
    const { route, targets } = renderedRoute(compiled);
    const nodes = pageNodes(targets, manifest);
    captured.push({ route, nodes, targets: nodes.all, compiled });
    usesByPage.set(route.pathname, usesOn(route, nodes.all));
    yield;
  }
  const names = createPlaceNames(manifest, components);

  const singles = new Set<string>();
  const records = new Map<string, { record: ContentEntryRecord; model: ContentModelRecord; fields: EntryTextFields }>();
  for (const provider of project.providers.content) for (const model of provider.models) {
    const own = provider.entries.filter((entry) => entry.modelId === model.id);
    const single = holdsOne(project, provider.id, model, own.length);
    if (single) singles.add(typeKey(provider.id, model.id));
    const fields = entryTextFields(model, single, presentation);
    for (const record of own) records.set(entryKey(entryRef(provider.id, record)), { record, model, fields });
  }
  const resolving = new Set<string>();
  const referenceText = (value: JsonValue): string => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return "";
    const { providerId, modelId, recordId } = value as Partial<ContentEntryRef>;
    if (!providerId || !modelId || !recordId) return "";
    const key = entryKey({ providerId, modelId, recordId });
    const target = records.get(key);
    if (!target || resolving.has(key)) return "";
    resolving.add(key);
    try { return entryText(target.model, target.record, target.fields, referenceText).title; } finally { resolving.delete(key); }
  };
  const texts = new Map<string, EntryText>();
  const textOf = (key: string): EntryText => {
    const known = texts.get(key);
    if (known) return known;
    const { model, record, fields } = records.get(key)!;
    const text = entryText(model, record, fields, referenceText);
    texts.set(key, text);
    return text;
  };

  const removed = [...publishedValues].flatMap(([key, record]) => {
    if (record.lifecycle !== "published" || records.has(key)) return [];
    const { providerId, modelId } = parseEntryKey(key)!, type = typeKey(providerId, modelId);
    const model = project.providers.content.find(({ id }) => id === providerId)?.models.find(({ id }) => id === modelId);
    return model ? [{ key, type, record, title: entryText(model, record, entryTextFields(model, singles.has(type), presentation), referenceText).title }] : [];
  });

  /** How many Entries name each Entry, such as the questions of a category, and the types this happens to. */
  const namedBy = new Map<string, number>();
  const holders = new Set<ContentModelRecord>();
  for (const { model, record } of records.values()) for (const key of namedEntries(model, record)) {
    const target = records.get(key);
    if (!target) continue;
    namedBy.set(key, (namedBy.get(key) ?? 0) + 1);
    holders.add(target.model);
  }

  // --- Places ---------------------------------------------------------------
  const nodesByPage = new Map(captured.map(({ route, nodes }) => [route.pathname, nodes]));
  const routeByPage = new Map(captured.map(({ route }) => [route.pathname, route]));
  const placesByPage = new Map<string, readonly PlaceOnPage[]>();
  const placesByEntry = new Map<string, Placement[]>();
  const shownAt = new Map<string, number>();
  for (const { route, nodes, targets, compiled } of captured) {
    const uses = usesByPage.get(route.pathname) ?? [];
    const position = new Map(targets.map((target, at) => [target.renderedNodeId, at]));
    const prefixed = route.composition.linkedSource !== undefined;
    const attachments = new Map((compiled.materializationSources ?? []).map((source) => [source.renderedNodeId, source.attachmentId]));
    const attachmentOf = (target: RenderedTarget) => attachments.get(prefixed ? target.renderedNodeId.replace(/^host-(?:local|source)-/, "") : target.renderedNodeId);
    const attached = new Map<string, Set<string>>();
    for (const source of compiled.materializationSources ?? []) for (const ref of source.entries) attached.set(source.attachmentId, (attached.get(source.attachmentId) ?? new Set()).add(entryKey(ref)));
    const placeName = (target: RenderedTarget, entry: string): string => {
      const attachment = attachmentOf(target);
      const { title } = textOf(entry);
      const { label, holder } = names.around(nodes, target, title);
      // Many Entries attached side by side are named by the list that holds them, never by themselves.
      if (attachment !== undefined && (attached.get(attachment)?.size ?? 0) > 1) return names.place(nodes, target) ?? label ?? holder ?? names.title(target);
      return names.own(nodes, target, title) ?? label ?? (attachment === undefined ? holder : undefined) ?? names.title(target);
    };
    const found = new Map<string, { entry: string; label: string; areas: Map<string, { fieldId: string; nodeId: string }[]> }>();
    for (const use of uses) {
      const target = nodes.node(use.renderedNodeId);
      if (!target || use.fieldId === undefined) continue;
      const entry = entryKey(use.entry);
      const attachment = attachmentOf(target);
      let root = target;
      if (attachment !== undefined) {
        for (let parent = nodes.parent(root); parent && !names.place(nodes, root) && attachmentOf(parent) === attachment && parent.entries.some((ref) => entryKey(ref) === entry); parent = nodes.parent(root)) root = parent;
      }
      const label = names.propPlaces(target)[use.prop] ?? placeName(root, entry);
      const id = `${entry}\u0000${label}`;
      const place = found.get(id) ?? { entry, label, areas: new Map() };
      place.areas.set(root.renderedNodeId, [...place.areas.get(root.renderedNodeId) ?? [], { fieldId: use.fieldId, nodeId: use.renderedNodeId }]);
      found.set(id, place);
    }
    const at = (nodeId: string) => position.get(nodeId) ?? 0;
    const places = [...found.values()].map(({ entry, label, areas }) => ({
      entry,
      placement: {
        pathname: route.pathname, label,
        areas: [...areas].map(([nodeId, fields]) => ({ nodeId, fields })).sort((left, right) => at(left.nodeId) - at(right.nodeId)) as unknown as Placement["areas"],
        fields: [...new Set([...areas.values()].flatMap((fields) => fields.map((field) => field.fieldId)))],
      } satisfies Placement,
    })).sort((left, right) => at(left.placement.areas[0].nodeId) - at(right.placement.areas[0].nodeId));
    placesByPage.set(route.pathname, places);
    for (const { entry, placement } of places) {
      placesByEntry.set(entry, [...placesByEntry.get(entry) ?? [], placement]);
      if (!shownAt.has(entry)) shownAt.set(entry, shownAt.size);
    }
    yield;
  }

  // --- Entries --------------------------------------------------------------
  const metadataEntries = new Set(pageMetadata.flatMap(({ providerId, modelId, recordId }) => (recordId === undefined ? [] : [entryKey({ providerId, modelId, recordId })])));
  const brokenLinks = new Set<string>();
  for (const [pathname, uses] of usesByPage) for (const { entry, fieldId, prop, renderedNodeId } of uses) {
    if (prop !== "href" || !fieldId) continue;
    const key = entryKey(entry);
    const source = records.get(key);
    const href = nodesByPage.get(pathname)?.node(renderedNodeId)?.props.href;
    // Check literal navigation addresses, never generated routes, files
    // projected from Assets or fragment-only links.
    if (!source || typeof href !== "string" || source.record.values[fieldId] !== href || !href || /^(?:[?#]|\/\/|[a-z][a-z0-9+.-]*:)/i.test(href.trim())) continue;
    const url = URL.parse(href, new URL(visitorPath(pathname, site), "https://site.invalid"));
    const target = url?.pathname.replace(/\/$/, "") || "/";
    if (!url || (!routeByPage.has(target) && !routeByPage.has(decodeURIPath(target)))) brokenLinks.add(key);
  }
  const entries = new Map<string, EntryInfo>();
  const types: TypeInfo[] = [];
  for (const { id: providerId, models, entries: all } of project.providers.content) for (const model of models) {
    const key = typeKey(providerId, model.id);
    const order = orderEntries(project, providerId, model, addresses.get(key)?.query, all.filter((entry) => entry.modelId === model.id), (entry) => shownAt.get(entryKey(entryRef(providerId, entry))));
    const keys: string[] = [];
    let drafts = removed.filter(({ type }) => type === key).length;
    order.entries.forEach((record, position) => {
      const ref = entryRef(providerId, record);
      const id = entryKey(ref);
      const text = textOf(id);
      const held = namedBy.get(id) ?? 0;
      const second = text.subtitle || (records.get(id)!.fields.subtitle.length === 0 && holders.has(model) ? `${held} ${held === 1 ? "entry" : "entries"}` : "");
      const scope = order.scope && model.document.kind === "collection" ? plainText(order.scope, record.values[order.scope.id], referenceText) : "";
      const placements = placesByEntry.get(id) ?? [];
      const live = publishedValues.get(id);
      const changed = live ? changedFields(live.values, record.values) : [];
      const offline = record.lifecycle === "draft" && live?.lifecycle === "draft";
      const drafted = changed.length > 0 || (!offline && (record.lifecycle === "draft" || (published !== null && live?.lifecycle !== "published")));
      const incomplete = diagnoseContentEntryCompleteness(model, record).length > 0;
      const placed = placements.length > 0 || metadataEntries.has(id);
      const leaving = record.lifecycle === "draft" && live?.lifecycle === "published";
      const state: EntryState = offline || leaving ? "draft" : incomplete || brokenLinks.has(id) || !placed ? "attention" : drafted ? "draft" : "published";
      if (drafted) drafts += 1;
      keys.push(id);
      entries.set(id, {
        key: id, ref, type: key, record, title: text.title,
        subtitle: [...new Set([scope, second])].filter((part) => part && part !== text.title).join(" · "),
        index: order.index(record, position), state, drafted, offline, changed, placements,
      });
    });
    const addressField = addresses.get(key)?.fieldId ?? model.document.fields.find((field) => field.kind === "slug" && field.key === "slug")?.id;
    types.push({
      key, providerId, modelId: model.id, name: model.document.name, single: singles.has(key), model, entries: keys, drafts,
      ...(order.orderField ? { orderField: order.orderField.id } : {}), ...(order.scope ? { scopeField: order.scope.id } : {}), ...(addressField ? { addressField } : {}),
    });
  }

  const ranked = new Map(typeOrder.map((id, at) => [id, at]));
  types.sort((left, right) => (ranked.get(left.modelId) ?? ranked.size) - (ranked.get(right.modelId) ?? ranked.size));

  // --- Pages ----------------------------------------------------------------
  const map = sitemapOf(project);
  const pages: PageInfo[] = [];
  const pageByPath = new Map<string, PageInfo>();
  const rowByPath = new Map<string, PageMetadata>();
  const roots: string[] = [];
  const problems = new Map<string, SiteCompilerDiagnostic>();
  for (const item of diagnostics) {
    if (item.pathname && !problems.has(item.pathname)) problems.set(item.pathname, item);
    if (item.nodeId && !problems.has(`node:${item.nodeId}`)) problems.set(`node:${item.nodeId}`, item);
  }
  const routesByNode = groupBy([...routes, ...repeated], (route) => route.sitemapNode.id);
  const fieldText = (row: PageMetadata, fieldId: string | undefined) => {
    const value = fieldId ? records.get(entryKey(row))?.record.values[fieldId] : undefined;
    return typeof value === "string" ? value.trim() : "";
  };
  const position = new Map(types.flatMap((type) => type.entries.map((key, at) => [key, at] as const)));
  const generatedFrom = (route: SiteCompiledRoute | undefined) => route?.selectedEntry ? position.get(entryKey(route.selectedEntry)) ?? position.size : -1;
  const taken = new Set(routes.map((route) => route.pathname));
  /** An address for a page that has none yet: the one it would have, or a stand-in below the page it would repeat. */
  const freeAddress = (wanted: string) => {
    let pathname = wanted;
    while (taken.has(pathname)) pathname = `${pathname === "/" ? "" : pathname}/…`;
    taken.add(pathname);
    return pathname;
  };
  const addPages = (node: SitemapNode, fragments: readonly string[], parentRoutes: readonly SiteCompiledRoute[], parent: string | null, depth: number): string[] => {
    const slugs = [...fragments, node.slug ?? ""];
    const made = routesByNode.get(node.id) ?? [];
    const own = parentRoutes.length === 0 ? made : made.filter((route) => route.ancestors.length === 0 || route.ancestors.at(-1)!.pathname === parent);
    const generated = node.source.kind === "mapping" && node.source.route.kind === "entry-field";
    // Without a problem to report there is just no Entry yet to make a page from.
    if (generated && own.length === 0 && !problems.has(`node:${node.id}`)) return [];
    const rows = own.length ? [...own].sort((left, right) => generatedFrom(left) - generatedFrom(right)) : [undefined];
    return rows.map((row) => {
      const route = row && !repeated.has(row) ? row : undefined;
      const pathname = route?.pathname ?? freeAddress(row?.pathname ?? authoredPath(slugs));
      const entry = generated ? row?.selectedEntry : undefined;
      const metadata = findPageMetadata(pageMetadata, { sitemapProviderId: map!.providerId, sitemapId: map!.id, pageId: node.id }, entry);
      const uses = usesByPage.get(pathname) ?? [];
      const shared = metadata !== undefined && uses.some((use) => use.fieldId === metadata.title && use.entry.recordId === metadata.recordId && use.entry.modelId === metadata.modelId);
      const title = (shared && metadata ? fieldText(metadata, metadata.title) : "") || row?.displayTitle || node.title;
      const at = pages.length;
      pages.push({} as PageInfo);
      const children = row && !route ? [] : node.children.flatMap((child) => addPages(child, slugs, route ? [route] : [], pathname, depth + 1));
      const problem = route ? undefined : problems.get(row?.pathname ?? pathname) ?? problems.get(`node:${node.id}`);
      const system = isSystemPath(pathname);
      if (metadata) rowByPath.set(pathname, metadata);
      const info: PageInfo = {
        pathname, address: readablePath(visitorPath(pathname, site)), title, nodeId: node.id, parent, children, home: depth === 0 && pathname === "/", system, metadataShared: shared,
        ...(entry ? { entry: entryKey(entry) } : {}),
        ...(metadata ? { texts: metadata } : {}),
        ...(metadata && !system ? { metadata } : {}),
        ...(route ? {} : { problem: problem && PAGE_PROBLEMS[problem.code] || CODE_PROBLEM, ...(problem ? { problemDetail: problem.message } : {}) }),
      };
      pages[at] = info;
      pageByPath.set(pathname, info);
      return pathname;
    });
  };
  if (map) for (const node of map.document.root) roots.push(...addPages(node, [], [], null, 0));

  const draftPages = new Set<string>();
  const ownFields = new Map<string, Set<string>>();
  for (const [pathname, row] of rowByPath) {
    const key = entryKey(row);
    const fields = metadataFieldIds(row);
    ownFields.set(key, new Set([...ownFields.get(key) ?? [], ...fields]));
    const info = entries.get(key);
    if (info?.drafted && (info.changed.length === 0 || info.changed.some((id) => fields.includes(id)))) draftPages.add(pathname);
  }
  for (const info of entries.values()) {
    if (!info.drafted) continue;
    const shown = new Set([...info.placements.flatMap((place) => place.fields), ...ownFields.get(info.key) ?? []]);
    // A field no page shows still decides something about all of them, such as the order of a list.
    const everywhere = info.changed.length === 0 || info.changed.some((id) => !shown.has(id));
    for (const place of info.placements) if (everywhere || place.fields.some((id) => info.changed.includes(id))) draftPages.add(place.pathname);
  }
  // A page without an address of its own shows no Entry, not even the one it is made from.
  for (const { pathname, entry, problem } of pages) if (problem !== undefined && entry !== undefined && entries.get(entry)?.drafted) draftPages.add(pathname);

  // --- Where to look at an Entry ---------------------------------------------
  const everyPage = captured.length;
  const insideByPage = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
  const insideOf = (pathname: string) => {
    const known = insideByPage.get(pathname) ?? entriesInside(placesByPage.get(pathname) ?? [], nodesByPage.get(pathname));
    insideByPage.set(pathname, known);
    return known;
  };
  const prose = new Set(manifest.components.flatMap(({ id, fields }) => fields.flatMap(({ prop, editor }) => (editor.kind === "text" && editor.mode === "markdown-source" ? [`${id}\u0000${prop}`] : []))));
  const holdsProse = (entry: string, { pathname, areas }: Placement) => areas.some(({ fields }) => fields.some(({ fieldId, nodeId }) => (usesByPage.get(pathname) ?? [])
    .some((use) => use.renderedNodeId === nodeId && use.fieldId === fieldId && entryKey(use.entry) === entry && prose.has(`${use.componentId}\u0000${use.prop}`))));
  const mainPlacement = (entry: string, wanted: string | undefined, fieldId?: string): Placement | undefined => {
    const all = placesByEntry.get(entry) ?? [];
    const showing = all.filter(({ fields }) => fieldId === undefined || fields.includes(fieldId));
    const pathname = showing.some((place) => place.pathname === wanted) ? wanted : showing[0]?.pathname;
    const places = showing.filter((place) => place.pathname === pathname);
    // What surrounds every page, such as its header, says less about an Entry than what the page itself makes of it.
    const own = places.filter(({ label }) => everyPage === 1 || new Set(all.flatMap((place) => (place.label === label ? [place.pathname] : []))).size < everyPage);
    if (own.length < 2) return own[0] ?? places[0];
    const weigh = (place: Placement) => [place.fields.length, Number(place.areas.some(({ nodeId }) => insideOf(place.pathname).has(nodeId))), Number(holdsProse(entry, place))];
    return own.map((place) => ({ place, weight: weigh(place) }))
      .sort((left, right) => right.weight.reduce((found, value, at) => found || value - left.weight[at]!, 0))[0]!.place;
  };

  // --- What one page holds --------------------------------------------------
  const pagesOf = new Map([...placesByEntry].map(([key, places]) => [key, new Set(places.map((place) => place.pathname)).size]));
  const typeByKey = new Map(types.map((type) => [type.key, type]));
  const listsByPage = new Map<string, readonly PageList[]>();
  const listsOn = (pathname: string): readonly PageList[] => {
    const known = listsByPage.get(pathname) ?? (nodesByPage.get(pathname)?.all ?? []).flatMap((node) => project.collectionAttachments
      .filter(({ composition, target }) => composition.providerId === node.providerId && composition.recordId === node.recordId && target.nodeId === node.nodeId)
      .flatMap(({ mapping }) => {
        const rule = project.providers.mappings.find(({ id }) => id === mapping.providerId)?.records.find(({ id }) => id === mapping.recordId)?.document;
        const type = rule && typeByKey.get(typeKey(rule.contentModel.providerId, rule.contentModel.recordId));
        if (!type || rule.mode.kind !== "collection") return [];
        const enclosing = enclosingEntries(node, routeByPage.get(pathname)!);
        const query = queryInside(rule.mode.query, type.model, enclosing);
        return [{ enclosing, nodeId: node.renderedNodeId, rule: typeKey(mapping.providerId, mapping.recordId), type: type.key, query }];
      }));
    listsByPage.set(pathname, known);
    return known;
  };
  /** Lists that show nothing yet and take whatever is added, each as a place that holds its type instead of an Entry. */
  const emptyLists = (pathname: string, places: readonly PlaceOnPage[], own: string | undefined): readonly PlaceOnPage[] => {
    const shown = new Set([own, ...places.map(({ entry }) => entries.get(entry)?.type)]);
    return listsOn(pathname).flatMap(({ nodeId, type, query }) => {
      if (shown.has(type) || query.fromEnclosing || query.excludeEnclosing || query.pins.length > 0 || query.limit === 1 || typeByKey.get(type)?.single !== false) return [];
      shown.add(type);
      return [{ entry: type, placement: { pathname, label: "", areas: [{ nodeId, fields: [] }], fields: [] } }];
    });
  };
  const groupsByPage = new Map<string, readonly PageGroup[]>();
  const groupsOf = (pathname: string): readonly PageGroup[] => {
    const known = groupsByPage.get(pathname);
    if (known) return known;
    const page = pageByPath.get(pathname);
    const owner = page?.texts && entryKey(page.texts);
    const filled = placesByPage.get(pathname) ?? [];
    const empty = emptyLists(pathname, filled, page?.entry === undefined ? undefined : entries.get(page.entry)?.type);
    const spot = new Map((nodesByPage.get(pathname)?.all ?? []).map((node, at) => [node.renderedNodeId, at]));
    const spotOf = ({ placement }: PlaceOnPage) => spot.get(placement.areas[0].nodeId) ?? 0;
    const places = empty.length ? [...filled, ...empty].sort((left, right) => spotOf(left) - spotOf(right)) : filled;
    const groups = new Map<string, { kind: PageGroup["kind"]; type: string; shared: boolean; entries: string[] }>();
    const add = (entry: string) => {
      const info = entries.get(entry);
      const type = info && typeByKey.get(info.type);
      if (!info || !type) return;
      // A page made from an Entry is about that one. The others of its type are only links on it.
      if (page?.entry !== undefined && entry !== page.entry && info.type === entries.get(page.entry)?.type) return;
      const kind: PageGroup["kind"] = entry === owner && !page!.metadataShared ? "page-text" : type.single ? "single" : "list";
      const shared = kind !== "page-text" && everyPage > 1 && pagesOf.get(entry) === everyPage;
      const id = `${kind}\u0000${type.key}\u0000${shared}`;
      const group = groups.get(id) ?? { kind, type: type.key, shared, entries: [] };
      if (!group.entries.includes(entry)) group.entries.push(entry);
      groups.set(id, group);
    };
    for (const place of places) {
      if (!empty.includes(place)) { add(place.entry); continue; }
      const type = place.entry;
      groups.set(type, { kind: "list", type, entries: [type], shared: everyPage > 1 && captured.every(({ route }) => listsOn(route.pathname).some((list) => list.type === type)) });
    }
    if (owner && ![...groups.values()].some((group) => group.entries.includes(owner))) add(owner);
    const inOrder = (left: string, right: string) => (position.get(left) ?? 0) - (position.get(right) ?? 0);
    const first = page && lists[page.nodeId] || [];
    const rank = (group: PageGroup) => {
      const at = first.indexOf(typeByKey.get(group.type)!.modelId);
      return at < 0 ? first.length : at;
    };
    // The page's own, the text that names it, then what every page shares: single entries before lists.
    const part = ({ kind, shared }: PageGroup) => (shared ? 2 + Number(kind === "list") : Number(kind === "page-text"));
    const result = insideFirst([...groups.values()], places, empty.length ? entriesInside(filled, nodesByPage.get(pathname), empty) : insideOf(pathname))
      .map((group): PageGroup => ({ ...group, entries: group.entries.filter((entry) => entry !== group.type).sort(inOrder) }))
      .sort((left, right) => part(left) - part(right) || rank(left) - rank(right));
    groupsByPage.set(pathname, result);
    return result;
  };

  const headingOf = (pathname: string): string | undefined => {
    const groups = groupsOf(pathname);
    const first = (placesByPage.get(pathname) ?? []).find(({ entry }) => !groups.some((group) => group.shared && group.entries.includes(entry)));
    if (!first || !groups.some((group) => group.kind === "page-text" && group.entries.includes(first.entry))) return undefined;
    const { model, record } = records.get(first.entry)!;
    return first.placement.areas[0].fields.flatMap(({ fieldId }) => {
      const field = model.document.fields.find((candidate) => candidate.id === fieldId);
      return field?.kind === "text" ? plainText(field, record.values[fieldId]) || [] : [];
    })[0];
  };

  // A page whose list showed a removed Entry loses it.
  if (removed.length) for (const pathname of routeByPage.keys()) {
    const loses = listsOn(pathname).some(({ type, query, enclosing }) => {
      const own = removed.filter((entry) => entry.type === type);
      if (own.length === 0) return false;
      const { providerId, model } = typeByKey.get(type)!;
      const owner = (ref: ContentEntryRef) => {
        const provider = published!.providers.content.find(({ id }) => id === ref.providerId);
        const model = provider?.models.find(({ id }) => id === ref.modelId);
        const record = publishedValues.get(entryKey(ref));
        return model && record ? { model, record } : undefined;
      };
      const before = evaluateCollectionQuery({ model, providerId, enclosing, owner, entries: published!.providers.content.find(({ id }) => id === providerId)!.entries, query });
      return own.some(({ record }) => before.entries.includes(record));
    });
    if (loses) draftPages.add(pathname);
    yield;
  }

  let outlines: ReturnType<typeof createPageOutlines> | undefined;
  const index: SiteIndex = {
    sitemap: map && { providerId: map.providerId, recordId: map.id }, pages, roots, types, diagnostics, draftPages,
    removed: removed.map(({ key, type, title }) => ({ key, type, title })),
    page: (pathname) => pageByPath.get(pathname),
    type: (key) => typeByKey.get(key),
    entry: (key) => entries.get(key),
    groups: groupsOf,
    heading: headingOf,
    placementsOn: (pathname) => placesByPage.get(pathname) ?? [],
    mainPlacement,
    lists: listsOn,
    nodes: (pathname) => nodesByPage.get(pathname) ?? pageNodes([], manifest),
    outline: (pathname) => (outlines ??= createPageOutlines({ index, project, manifest, components }))(pathname),
    route: (pathname) => routeByPage.get(pathname),
  };
  return index;
}

/** For each element that shows an Entry, the other Entries shown inside it. What an empty list would show stands inside the element it fills. */
function entriesInside(places: readonly PlaceOnPage[], nodes: PageNodes | undefined, empty: readonly PlaceOnPage[] = []): ReadonlyMap<string, ReadonlySet<string>> {
  const shownAt = new Map<string, Set<string>>();
  for (const { entry, placement } of places) for (const { nodeId } of placement.areas) shownAt.set(nodeId, (shownAt.get(nodeId) ?? new Set()).add(entry));
  const inside = new Map<string, Set<string>>();
  const mark = (entry: string, from: RenderedTarget | undefined) => {
    for (let around = from; around; around = nodes!.parent(around)) {
      const holders = shownAt.get(around.renderedNodeId);
      if (holders && !holders.has(entry)) inside.set(around.renderedNodeId, (inside.get(around.renderedNodeId) ?? new Set()).add(entry));
    }
  };
  for (const { entry, placement } of places) for (const { nodeId } of placement.areas) {
    const node = nodes?.node(nodeId);
    if (node) mark(entry, nodes!.parent(node));
  }
  for (const { entry, placement } of empty) mark(entry, nodes?.node(placement.areas[0].nodeId));
  return inside;
}

/**
 * Groups in page order, except that what fills a list comes before the entries that only hold it: questions before
 * their categories. Shared content stands apart from the page's own, so holding one of its lists says nothing about it.
 */
function insideFirst<T extends { readonly entries: readonly string[]; readonly shared: boolean }>(groups: readonly T[], places: readonly PlaceOnPage[], inside: ReadonlyMap<string, ReadonlySet<string>>): T[] {
  const groupOf = new Map(groups.flatMap((group) => group.entries.map((entry) => [entry, group] as const)));
  const holds = new Map<T, Set<T>>();
  for (const { entry, placement } of places) for (const { nodeId } of placement.areas) for (const held of inside.get(nodeId) ?? []) {
    const holder = groupOf.get(entry), inner = groupOf.get(held);
    if (holder && inner && holder !== inner && holder.shared === inner.shared) holds.set(holder, (holds.get(holder) ?? new Set()).add(inner));
  }
  const ordered = new Set<T>();
  const place = (group: T, waiting: ReadonlySet<T>) => {
    if (ordered.has(group) || waiting.has(group)) return;
    for (const inner of groups) if (holds.get(group)?.has(inner)) place(inner, new Set([...waiting, group]));
    ordered.add(group);
  };
  for (const group of groups) place(group, new Set());
  return [...ordered];
}

/** A file path, such as `/404.html`, is served by the host and never linked from the page tree. */
function isSystemPath(pathname: string): boolean {
  return /\/404\/?$/.test(pathname) || isFilePath(pathname);
}
