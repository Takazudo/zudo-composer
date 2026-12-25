// What the editor knows about one compiled site: its pages as a tree, every
// Entry as a list row, and where each Entry shows. Built from the same compiled
// routes the preview renders, so a place named here is an element on the page.

import type { ComponentPackManifest, JsonValue } from "@zudo-composer/component-contract";
import { diagnoseContentEntryCompleteness } from "../../content/library";
import type { ContentEntryRecord, ContentEntryRef, ContentFieldDefinition, ContentModelRecord } from "../../content/model";
import { evaluateCollectionQuery, isScalarQueryField } from "../../mapping/resolver/collection";
import type { MappingCollectionQuery } from "../../mapping/model";
import type { SiteCompiledRoute, SiteCompilerDiagnostic } from "../../site-project/compiler/types";
import type { SiteProject } from "../../site-project/model/types";
import { indexFieldOccurrences, type FieldUse } from "../../site-project/rendered/occurrences";
import { renderedRoute, type RenderedTarget } from "../../site-project/rendered/targets";
import type { SitemapDocument, SitemapNode } from "../../sitemapper/model/types";
import { authoredPath } from "../../sitemapper/routes/expand";
import type { MetadataBinding } from "../page-metadata";
import type { ComponentPresentation } from "../page-structure";
import { changedFields } from "./entry-drafts";
import { entryKey, entryRef, typeKey } from "./entry-refs";
import { entryText, entryTextFields, plainText, type EntryPresentation, type EntryTextFields } from "./entry-text";

export type EntryState = "published" | "draft" | "attention";

export interface PageInfo {
  /** Visitor path, unique in the site. */
  readonly pathname: string;
  readonly title: string;
  readonly nodeId: string;
  readonly parent: string | null;
  readonly children: readonly string[];
  readonly home: boolean;
  /** Not linked from the page tree, such as the 404 page. */
  readonly system: boolean;
  /** The Entry a generated page was made from. */
  readonly entry?: string;
  /** Which Entry fields hold this page's title, description and social fields. */
  readonly metadata?: MetadataBinding;
  /** The title also shows on the page itself, so one edit changes both. */
  readonly metadataShared: boolean;
  /** Why this page cannot be shown yet. */
  readonly problem?: string;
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
  /** The fields that differ from what visitors see; empty for a new Entry. */
  readonly changed: readonly string[];
  readonly placements: readonly Placement[];
}

export interface TypeInfo {
  readonly key: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly name: string;
  readonly single: boolean;
  readonly model: ContentModelRecord;
  /** Entry keys in site order. */
  readonly entries: readonly string[];
  readonly drafts: number;
  /** The number field the site's lists sort by, and the field they pick a group with. */
  readonly orderField?: string;
  readonly scopeField?: string;
}

export interface PageGroup {
  readonly kind: "list" | "single" | "page-text";
  readonly type: string;
  readonly entries: readonly string[];
  /** Shows on every page, such as the header navigation. */
  readonly shared: boolean;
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
  page(pathname: string): PageInfo | undefined;
  type(key: string): TypeInfo | undefined;
  entry(key: string): EntryInfo | undefined;
  groups(pathname: string): readonly PageGroup[];
  /** Every place on one page, in document order. */
  placementsOn(pathname: string): readonly { readonly entry: string; readonly placement: Placement }[];
  targets(pathname: string): readonly RenderedTarget[];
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
  readonly pageMetadata?: readonly MetadataBinding[];
}

/** Rendered targets in the order a visitor meets them: siblings follow their slot's place in the component. */
function documentOrder(targets: readonly RenderedTarget[], manifest: ComponentPackManifest): readonly RenderedTarget[] {
  const slots = new Map(manifest.components.map((component) => [component.id, component.slots.map((slot) => slot.id)]));
  const children = new Map<string | null, RenderedTarget[]>();
  for (const target of targets) children.set(target.parentRenderedNodeId, [...children.get(target.parentRenderedNodeId) ?? [], target]);
  const ordered: RenderedTarget[] = [];
  const visit = (target: RenderedTarget) => {
    ordered.push(target);
    const names = slots.get(target.componentId) ?? [];
    const at = (child: RenderedTarget) => { const index = names.indexOf(child.slotId ?? ""); return index === -1 ? names.length : index; };
    for (const child of [...children.get(target.renderedNodeId) ?? []].sort((left, right) => at(left) - at(right))) visit(child);
  };
  for (const root of children.get(null) ?? []) visit(root);
  return ordered.length === targets.length ? ordered : targets;
}

/** The field most queries of one type agree on, or undefined when none names one. */
function mostUsed(ids: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0];
}

interface TypeOrder {
  readonly entries: readonly ContentEntryRecord[];
  readonly orderField: ContentFieldDefinition | undefined;
  readonly index: (entry: ContentEntryRecord, position: number) => string;
  readonly scope: ContentFieldDefinition | undefined;
}

/** Entries in the order the site's own lists use, grouped by the field those lists filter on. */
function orderEntries(project: SiteProject, providerId: string, model: ContentModelRecord, entries: readonly ContentEntryRecord[]): TypeOrder {
  const queries = project.providers.mappings.flatMap((provider) => provider.records)
    .filter((record) => record.document.contentModel.providerId === providerId && record.document.contentModel.recordId === model.id)
    .flatMap((record) => record.document.mode.kind === "collection" ? [record.document.mode.query] : []);
  const field = (id: string | undefined) => model.document.fields.find((candidate) => candidate.id === id);
  const sortField = field(mostUsed(queries.flatMap((query) => query.sort[0] ? [query.sort[0].fieldId] : [])))
    ?? model.document.fields.find((candidate) => candidate.key === "order" && candidate.kind === "number");
  const scope = field(mostUsed(queries.flatMap((query) => query.conditions.filter((condition) => condition.operator === "equals").map((condition) => condition.fieldId))));
  const sort = queries.find((query) => query.sort[0]?.fieldId === sortField?.id)?.sort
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
  // Queries name a scope in the order the site lists it, so that order ranks a referenced group.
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

/** Names the place an Entry shows: its section when that has a name, else what holds it. */
function createPlaceNames(manifest: ComponentPackManifest, components: ComponentPresentation) {
  const titles = new Map(manifest.components.map((component) => [component.id, component.title]));
  const own = (target: RenderedTarget) => {
    const prop = components[target.componentId]?.labelProp;
    const value = prop ? target.props[prop] : undefined;
    return typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : undefined;
  };
  const title = (target: RenderedTarget) => titles.get(target.componentId) ?? target.componentId;
  const transparent = (target: RenderedTarget) => components[target.componentId]?.transparent === true;
  return { own, title, transparent };
}

function sitemapOf(project: SiteProject): { providerId: string; id: string; document: SitemapDocument } | null {
  const provider = project.providers.sitemaps.find((candidate) => candidate.id === project.activeSitemap.providerId);
  const record = provider?.records.find((candidate) => candidate.id === project.activeSitemap.recordId);
  return provider && record ? { providerId: provider.id, id: record.id, document: record.document } : null;
}

export function buildSiteIndex(input: SiteIndexInput): SiteIndex {
  const { project, published, manifest, components = {}, entries: presentation = {}, pageMetadata = [], diagnostics = [] } = input;
  const captured = input.routes.map((route) => {
    const rendered = renderedRoute(route);
    return { route: rendered.route, targets: documentOrder(rendered.targets, manifest), compiled: route };
  });
  const occurrences = indexFieldOccurrences(project, manifest, captured, { revision: "index", coverage: "complete", allows: () => true });
  const names = createPlaceNames(manifest, components);

  // --- Places ---------------------------------------------------------------
  const targetsByPage = new Map(captured.map(({ route, targets }) => [route.pathname, targets]));
  const routeByPage = new Map(captured.map(({ route }) => [route.pathname, route]));
  const usesByPage = new Map<string, readonly FieldUse[]>();
  const placesByPage = new Map<string, { entry: string; placement: Placement }[]>();
  const placesByEntry = new Map<string, Placement[]>();
  for (const { route, targets, compiled } of captured) {
    const uses = occurrences.forPage("index", route.pathname).uses;
    usesByPage.set(route.pathname, uses);
    const byId = new Map(targets.map((target) => [target.renderedNodeId, target]));
    const position = new Map(targets.map((target, at) => [target.renderedNodeId, at]));
    const prefixed = route.composition.linkedSource !== undefined;
    const attachments = new Map((compiled.materializationSources ?? []).map((source) => [source.renderedNodeId, source.attachmentId]));
    const attachmentOf = (target: RenderedTarget) => attachments.get(prefixed ? target.renderedNodeId.replace(/^host-(?:local|source)-/, "") : target.renderedNodeId);
    const attached = new Map<string, Set<string>>();
    for (const source of compiled.materializationSources ?? []) for (const ref of source.entries) attached.set(source.attachmentId, (attached.get(source.attachmentId) ?? new Set()).add(entryKey(ref)));
    const parentOf = (target: RenderedTarget) => target.parentRenderedNodeId === null ? undefined : byId.get(target.parentRenderedNodeId);
    /** The nearest named section around an element, else the component that holds it. */
    const around = (target: RenderedTarget): { label?: string; holder?: string } => {
      let holder: string | undefined;
      for (let at = parentOf(target); at; at = parentOf(at)) {
        const label = names.own(at);
        if (label) return { label, holder };
        if (!holder && !names.transparent(at)) holder = names.title(at);
      }
      return { holder };
    };
    const placeName = (target: RenderedTarget): string => {
      const attachment = attachmentOf(target);
      const { label, holder } = around(target);
      // Many Entries attached side by side are named by the list that holds them, never by themselves.
      if (attachment !== undefined && (attached.get(attachment)?.size ?? 0) > 1) return label ?? holder ?? names.title(target);
      return names.own(target) ?? label ?? (attachment === undefined ? holder : undefined) ?? names.title(target);
    };
    const found = new Map<string, { entry: string; label: string; areas: Map<string, { fieldId: string; nodeId: string }[]> }>();
    for (const use of uses) {
      const target = byId.get(use.renderedNodeId);
      if (!target || use.fieldId === undefined) continue;
      const entry = entryKey(use.entry);
      const attachment = attachmentOf(target);
      let root = target;
      if (attachment !== undefined) {
        for (let parent = parentOf(root); parent && attachmentOf(parent) === attachment && parent.entries.some((ref) => entryKey(ref) === entry); parent = parentOf(root)) root = parent;
      }
      const label = placeName(root);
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
    for (const { entry, placement } of places) placesByEntry.set(entry, [...placesByEntry.get(entry) ?? [], placement]);
  }

  // --- Entries --------------------------------------------------------------
  const publishedValues = new Map<string, ContentEntryRecord>();
  for (const provider of published?.providers.content ?? []) for (const entry of provider.entries) publishedValues.set(entryKey(entryRef(provider.id, entry)), entry);
  const metadataEntries = new Set(pageMetadata.map((row) => entryKey({ providerId: row.providerId, modelId: row.modelId, recordId: row.recordId })));
  const records = new Map<string, { record: ContentEntryRecord; model: ContentModelRecord; fields: EntryTextFields }>();
  const orders = new Map<string, { providerId: string; model: ContentModelRecord; order: TypeOrder }>();
  for (const provider of project.providers.content) for (const model of provider.models) {
    const own = provider.entries.filter((entry) => entry.modelId === model.id);
    orders.set(typeKey(provider.id, model.id), { providerId: provider.id, model, order: orderEntries(project, provider.id, model, own) });
    const fields = entryTextFields(model, presentation);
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
  const entries = new Map<string, EntryInfo>();
  const types: TypeInfo[] = [];
  for (const [key, { providerId, model, order }] of orders) {
    const keys: string[] = [];
    let drafts = 0;
    order.entries.forEach((record, position) => {
      const ref = entryRef(providerId, record);
      const id = entryKey(ref);
      const text = entryText(model, record, records.get(id)!.fields, referenceText);
      const scope = order.scope && model.document.kind === "collection" ? plainText(order.scope, record.values[order.scope.id], referenceText) : "";
      const placements = placesByEntry.get(id) ?? [];
      const live = publishedValues.get(id);
      const changed = live ? changedFields(live.values, record.values) : [];
      const drafted = record.lifecycle === "draft" || (published !== null && live?.lifecycle !== "published") || changed.length > 0;
      const incomplete = diagnoseContentEntryCompleteness(model, record).length > 0;
      const placed = placements.length > 0 || metadataEntries.has(id);
      const state: EntryState = incomplete || !placed ? "attention" : drafted ? "draft" : "published";
      if (drafted) drafts += 1;
      keys.push(id);
      entries.set(id, {
        key: id, ref, type: key, record, title: text.title,
        subtitle: [...new Set([scope, text.subtitle])].filter((part) => part && part !== text.title).join(" · "),
        index: order.index(record, position), state, drafted, changed, placements,
      });
    });
    types.push({
      key, providerId, modelId: model.id, name: model.document.name, single: model.document.kind === "single", model, entries: keys, drafts,
      ...(order.orderField ? { orderField: order.orderField.id } : {}), ...(order.scope ? { scopeField: order.scope.id } : {}),
    });
  }

  // --- Pages ----------------------------------------------------------------
  const map = sitemapOf(project);
  const pages: PageInfo[] = [];
  const pageByPath = new Map<string, PageInfo>();
  const roots: string[] = [];
  const problems = new Map<string, string>();
  for (const item of diagnostics) {
    if (item.pathname && !problems.has(item.pathname)) problems.set(item.pathname, item.message);
    if (item.nodeId && !problems.has(`node:${item.nodeId}`)) problems.set(`node:${item.nodeId}`, item.message);
  }
  const routesByNode = new Map<string, SiteCompiledRoute[]>();
  for (const route of input.routes) routesByNode.set(route.sitemapNode.id, [...routesByNode.get(route.sitemapNode.id) ?? [], route]);
  const fieldText = (row: MetadataBinding, fieldId: string | undefined) => {
    const value = fieldId ? records.get(entryKey({ providerId: row.providerId, modelId: row.modelId, recordId: row.recordId }))?.record.values[fieldId] : undefined;
    return typeof value === "string" ? value.trim() : "";
  };
  const position = new Map(types.flatMap((type) => type.entries.map((key, at) => [key, at] as const)));
  const generatedFrom = (route: SiteCompiledRoute | undefined) => route?.selectedEntry ? position.get(entryKey(route.selectedEntry)) ?? position.size : -1;
  const addPages = (node: SitemapNode, fragments: readonly string[], parentRoutes: readonly SiteCompiledRoute[], parent: string | null, depth: number): string[] => {
    const slugs = [...fragments, node.slug ?? ""];
    const routes = routesByNode.get(node.id) ?? [];
    const own = parentRoutes.length === 0 ? routes : routes.filter((route) => route.ancestors.length === 0 || route.ancestors.at(-1)!.pathname === parent);
    const rows = own.length ? [...own].sort((left, right) => generatedFrom(left) - generatedFrom(right)) : [undefined];
    return rows.map((route) => {
      const pathname = route?.pathname ?? authoredPath(slugs);
      const metadata = pageMetadata.find((row) => row.pageId === node.id && row.sitemapId === map!.id && row.sitemapProviderId === map!.providerId
        && (!route?.selectedEntry || rowMatches(row, route.selectedEntry)));
      const uses = usesByPage.get(pathname) ?? [];
      const shared = metadata !== undefined && uses.some((use) => use.fieldId === metadata.title && use.entry.recordId === metadata.recordId && use.entry.modelId === metadata.modelId);
      const title = (shared && metadata ? fieldText(metadata, metadata.title) : "") || route?.displayTitle || node.title;
      const at = pages.length;
      pages.push({} as PageInfo);
      const children = node.children.flatMap((child) => addPages(child, slugs, route ? [route] : [], pathname, depth + 1));
      const problem = route ? undefined : problems.get(pathname) ?? problems.get(`node:${node.id}`) ?? "This page cannot be shown yet.";
      const info: PageInfo = {
        pathname, title, nodeId: node.id, parent, children, home: depth === 0 && pathname === "/", system: isSystemPath(pathname), metadataShared: shared,
        ...(route?.selectedEntry && node.source.kind === "mapping" && node.source.route.kind === "entry-field" ? { entry: entryKey(route.selectedEntry) } : {}),
        ...(metadata ? { metadata } : {}),
        ...(problem ? { problem } : {}),
      };
      pages[at] = info;
      pageByPath.set(pathname, info);
      return pathname;
    });
  };
  if (map) for (const node of map.document.root) roots.push(...addPages(node, [], [], null, 0));

  const draftPages = new Set<string>();
  const ownFields = new Map<string, Set<string>>();
  for (const page of pages) {
    const row = page.metadata;
    if (!row) continue;
    const key = entryKey({ providerId: row.providerId, modelId: row.modelId, recordId: row.recordId });
    const fields = [row.title, row.description, row.keywords, row.ogTitle, row.ogDescription, row.ogImage].filter((id) => id !== undefined);
    ownFields.set(key, new Set([...ownFields.get(key) ?? [], ...fields]));
    const info = entries.get(key);
    if (info?.drafted && (info.changed.length === 0 || info.changed.some((id) => fields.includes(id)))) draftPages.add(page.pathname);
  }
  for (const info of entries.values()) {
    if (!info.drafted) continue;
    const shown = new Set([...info.placements.flatMap((place) => place.fields), ...ownFields.get(info.key) ?? []]);
    // A field no page shows still decides something about all of them, such as the order of a list.
    const everywhere = info.changed.length === 0 || info.changed.some((id) => !shown.has(id));
    for (const place of info.placements) if (everywhere || place.fields.some((id) => info.changed.includes(id))) draftPages.add(place.pathname);
  }

  // --- What one page holds --------------------------------------------------
  const everyPage = captured.length;
  const pagesOf = new Map([...placesByEntry].map(([key, places]) => [key, new Set(places.map((place) => place.pathname)).size]));
  const groupsByPage = new Map<string, readonly PageGroup[]>();
  const groupsOf = (pathname: string): readonly PageGroup[] => {
    const known = groupsByPage.get(pathname);
    if (known) return known;
    const page = pageByPath.get(pathname);
    const owner = page?.metadata && entryKey({ providerId: page.metadata.providerId, modelId: page.metadata.modelId, recordId: page.metadata.recordId });
    const groups = new Map<string, { kind: PageGroup["kind"]; type: string; shared: boolean; entries: string[] }>();
    const add = (entry: string) => {
      const info = entries.get(entry);
      const type = info && types.find((candidate) => candidate.key === info.type);
      if (!info || !type) return;
      const kind: PageGroup["kind"] = entry === owner && !page!.metadataShared ? "page-text" : type.single ? "single" : "list";
      const shared = kind !== "page-text" && everyPage > 1 && pagesOf.get(entry) === everyPage;
      const id = `${kind}\u0000${type.key}\u0000${shared}`;
      const group = groups.get(id) ?? { kind, type: type.key, shared, entries: [] };
      if (!group.entries.includes(entry)) group.entries.push(entry);
      groups.set(id, group);
    };
    for (const { entry } of placesByPage.get(pathname) ?? []) add(entry);
    if (owner && ![...groups.values()].some((group) => group.entries.includes(owner))) add(owner);
    const inOrder = (left: string, right: string) => (position.get(left) ?? 0) - (position.get(right) ?? 0);
    const result = [...groups.values()].map((group) => ({ ...group, entries: group.entries.sort(inOrder) }));
    groupsByPage.set(pathname, result);
    return result;
  };

  const typeByKey = new Map(types.map((type) => [type.key, type]));
  return {
    sitemap: map && { providerId: map.providerId, recordId: map.id }, pages, roots, types, diagnostics, draftPages,
    page: (pathname) => pageByPath.get(pathname),
    type: (key) => typeByKey.get(key),
    entry: (key) => entries.get(key),
    groups: groupsOf,
    placementsOn: (pathname) => placesByPage.get(pathname) ?? [],
    targets: (pathname) => targetsByPage.get(pathname) ?? [],
    route: (pathname) => routeByPage.get(pathname),
  };
}

function rowMatches(row: MetadataBinding, entry: ContentEntryRef): boolean {
  return row.providerId === entry.providerId && row.modelId === entry.modelId && row.recordId === entry.recordId;
}

/** A file path, such as `/404.html`, is served by the host and never linked from the page tree. */
function isSystemPath(pathname: string): boolean {
  return /\/404(?:\.html)?\/?$/.test(pathname) || /\.[a-z0-9]+$/i.test(pathname);
}
