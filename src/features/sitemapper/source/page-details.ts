// What the read-only details panel says about one source-owned page.
// The details-panel idea follows zudo-website-planner (details/page-details.tsx) at Takazudo/zudo-website-planner@438e9e3a.

import { attachedGroups, detailPages, pageContent } from "../../../app/page-content";
import { formatIntent } from "../../../app/route-intents";
import type { ContentAssetRef, ContentEntryRecord } from "../../../content/model";
import type { SiteProject } from "../../../site-project/model/types";
import { isSitemapDisplayTitleFieldKind } from "../../../sitemapper/model";
import type { SitemapDocument, SitemapNode } from "../../../sitemapper/model/types";
import { collectAssetRefs, countPages, pageTrail } from "./structure-tools";

export interface DetailLink {
  readonly label: string;
  readonly detail?: string;
  readonly href?: string;
}

export interface DetailProperty {
  readonly label: string;
  readonly value: string;
}

export interface SourcePageDetails {
  readonly id: string;
  readonly title: string;
  readonly route: string;
  readonly kind: "home" | "branch" | "page" | "collection" | "unassigned";
  readonly template: DetailLink;
  readonly source: string;
  readonly parent?: DetailLink;
  readonly childPages: number;
  readonly descendantPages: number;
  readonly entries: number;
  readonly content: readonly DetailLink[];
  readonly assets: readonly (ContentAssetRef & { href: string })[];
  readonly properties: readonly DetailProperty[];
  readonly notes?: string;
}

const MAX_CONTENT_LINKS = 12;

/** Mapping-expanded entry count per page id: one stacked collection node each. */
export function collectionCounts(project: SiteProject, document: SitemapDocument): Map<string, number> {
  const counts = new Map<string, number>();
  const visit = (page: SitemapNode) => {
    const rows = detailPages(project, page).length;
    if (rows) counts.set(page.id, rows);
    page.children.forEach(visit);
  };
  document.root.forEach(visit);
  return counts;
}

function template(project: SiteProject, page: SitemapNode): DetailLink {
  const source = page.source;
  if (source.kind === "unassigned") return { label: "Unassigned", detail: "No composition renders this page yet." };
  if (source.kind === "composition") {
    const record = project.providers.compositions.find((row) => row.id === source.ref.providerId)?.records.find((row) => row.id === source.ref.recordId);
    return { label: record?.document.name ?? source.ref.recordId, detail: "Composition",
      href: formatIntent({ route: "composer", providerId: source.ref.providerId, compositionId: source.ref.recordId }) };
  }
  const mapping = project.providers.mappings.find((row) => row.id === source.ref.providerId)?.records.find((row) => row.id === source.ref.recordId)?.document;
  const route = source.route.kind === "entry-field" ? "One page per entry" : source.route.kind === "selected-entry" ? "One selected entry" : "Single page";
  return { label: mapping?.name ?? source.ref.recordId, detail: `Mapping · ${route}`,
    href: formatIntent({ route: "mapping", providerId: source.ref.providerId, mappingId: source.ref.recordId }) };
}

export function sourcePageDetails(
  project: SiteProject,
  document: SitemapDocument,
  pageId: string,
  routes: ReadonlyMap<string, string>,
  sitemap: { providerId: string; sitemapId: string },
): SourcePageDetails | null {
  const trail = pageTrail(document, pageId);
  const page = trail?.at(-1);
  if (!trail || !page) return null;
  const parentPage = trail.at(-2);
  const expanded = detailPages(project, page);
  const groups = attachedGroups(project, page);
  const preview = pageContent(project, page, undefined, groups).preview;
  const content: DetailLink[] = [];
  const seen = new Set<string>();
  const add = (providerId: string, modelId: string, entryId: string, label: string, detail?: string) => {
    const id = JSON.stringify([providerId, modelId, entryId]);
    if (seen.has(id) || content.length >= MAX_CONTENT_LINKS) return;
    seen.add(id);
    content.push({ label, detail, href: formatIntent({ route: "content", providerId, modelId, entryId }) });
  };
  const values: unknown[] = [];
  if (preview) {
    add(preview.providerId, preview.entry.modelId, preview.entry.id, entryTitle(project, preview.providerId, preview.entry), preview.entry.lifecycle === "published" ? "Published" : "Draft");
    values.push(preview.entry.values);
  }
  for (const row of expanded) add(row.ref.providerId, row.ref.modelId, row.ref.recordId, row.node.title, "Collection entry");
  for (const group of groups) for (const entry of group.entries) {
    add(entry.owner.providerId, entry.owner.entry.modelId, entry.owner.entry.id, entry.heading, group.label);
    values.push(entry.owner.entry.values);
  }
  const source = page.source;
  const kind = trail.length === 1 ? "home" : expanded.length ? "collection" : page.children.length ? "branch" : source.kind === "unassigned" ? "unassigned" : "page";
  const properties: DetailProperty[] = [
    { label: "Page ID", value: page.id },
    { label: "Slug", value: page.slug ?? (trail.length === 1 ? "(home)" : "(none)") },
    { label: "Source kind", value: source.kind },
  ];
  if (preview) properties.push({ label: "Content status", value: preview.entry.lifecycle === "published" ? "Published" : "Draft" });
  if (expanded.length) properties.push({ label: "Collection entries", value: String(expanded.length) });
  if (groups.length) properties.push({ label: "Attached lists", value: String(groups.length) });
  return {
    id: page.id,
    title: page.title,
    route: routes.get(page.id) ?? "/",
    kind,
    template: template(project, page),
    source: source.kind === "unassigned" ? "Not assigned in source" : `${source.ref.providerId}/${source.ref.recordId}`,
    parent: parentPage ? { label: parentPage.title, detail: routes.get(parentPage.id),
      href: formatIntent({ route: "sitemapper", providerId: sitemap.providerId, sitemapId: sitemap.sitemapId, pageId: parentPage.id }) } : undefined,
    childPages: page.children.length,
    descendantPages: countPages(page) - 1,
    entries: expanded.length,
    content,
    assets: collectAssetRefs(values).map((ref) => ({ ...ref, href: formatIntent({ route: "assets", providerId: ref.providerId, assetId: ref.assetId }) })),
    properties,
    notes: page.notes,
  };
}

/** The entry's first non-empty title-kind field, so a bound entry reads like the attached lists around it. */
export function entryTitle(project: SiteProject, providerId: string, entry: ContentEntryRecord): string {
  const fields = project.providers.content.find(row => row.id === providerId)?.models
    .find(record => record.id === entry.modelId)?.document.fields ?? [];
  for (const field of fields) {
    const value = entry.values[field.id];
    if (isSitemapDisplayTitleFieldKind(field.kind) && typeof value === "string" && value.trim()) return value.trim();
  }
  return entry.id;
}
