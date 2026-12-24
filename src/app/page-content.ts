import type { ContentEntryRecord, ContentEntryRef } from "../content/model";
import { evaluateCollectionQuery } from "../mapping/resolver/collection";
import { compareUnicodeCodePoints } from "../site-project/model/canonical";
import type { SiteProject } from "../site-project/model/types";
import type { SitemapNode } from "../sitemapper/model/types";
import { entrySegment } from "../sitemapper/routes/expand";
import { isSitemapDisplayTitleFieldKind } from "../sitemapper/model";
import { formatIntent } from "./route-intents";

export function pageContent(project: SiteProject, page: SitemapNode, preferred?: ContentEntryRef & { templateId?: string; title?: string }, groups?: AttachedGroup[]) {
  const source = page.source;
  if (source.kind !== "mapping") {
    // The compiled host still verifies the selected entry occurs on this exact route.
    const candidates = (groups ?? attachedGroups(project, page)).flatMap(group => group.entries.map(row => row.owner));
    const preview = preferred && candidates.find(({ providerId, entry }) => providerId === preferred.providerId &&
      entry.modelId === preferred.modelId && entry.id === preferred.recordId);
    if (!preview && preferred?.templateId && preferred.title && source.kind === "composition") {
      const entry = project.providers.content.find(row => row.id === preferred.providerId)?.entries.find(row =>
        row.modelId === preferred.modelId && row.id === preferred.recordId && row.lifecycle === "published");
      if (entry) return { preview: { providerId: preferred.providerId, entry }, note: "Declared page metadata." };
    }
    return { preview: preview ?? candidates[0], note: "No direct content mapping." };
  }
  const mapping = project.providers.mappings.find(provider => provider.id === source.ref.providerId)
    ?.records.find(record => record.id === source.ref.recordId)?.document;
  if (!mapping) return { note: "The mapping is unavailable." };
  const { providerId, recordId: modelId } = mapping.contentModel;
  const provider = project.providers.content.find(item => item.id === providerId);
  const model = provider?.models.find(record => record.id === modelId)?.document;
  if (!provider || !model) return { note: "The content model is unavailable." };
  const entries = provider.entries.filter(entry => entry.modelId === modelId);
  const target = { route: "content", providerId, modelId } as const;
  const selection = source.route.kind === "selected-entry" ? source.route.entry : undefined;
  if (selection && (selection.providerId !== providerId || selection.modelId !== modelId ||
      !entries.some(entry => entry.id === selection.recordId))) return { note: "The selected entry is unavailable." };
  if (model.kind === "single" && entries.length !== 1) return { note: "A single entry is required." };
  const entryId = selection?.recordId ?? (model.kind === "single" ? entries[0]?.id : undefined);
  const mode = mapping.mode;
  const entry = entryId ? entries.find(row => row.id === entryId)! : undefined;
  return {
    preview: entry ? { providerId, entry } : undefined,
    href: formatIntent(entryId ? { ...target, entryId } : target),
    card: entry ? { ...entrySummary(model.fields, mapping.bindings, entry), href: formatIntent({ ...target, entryId: entry.id }) } : undefined,
    label: model.name,
    note: selection ? "Fixed entry" : model.kind === "single" ? "Single entry" : mode.kind === "collection"
      ? "Filtered list · limit " + mode.query.limit + " · " + mode.query.pins.length + " pinned. Content shows the full list."
      : "Open the list to choose an entry.",
  };
}

interface AttachedGroup {
  collection?: { providerId: string; modelId: string; count: number };
  label: string;
  placement: string;
  note: string;
  href?: string;
  entries: { label: string; heading: string; description: string; href: string; pinned: boolean; owner: { providerId: string; entry: ContentEntryRecord } }[];
}

/** One group per attachment. This is query membership, not proof of rendered coverage. */
export function attachedGroups(project: SiteProject, page: SitemapNode): AttachedGroup[] {
  const source = page.source;
  if (source.kind === "unassigned") return [];
  const mappingFor = (ref: { providerId: string; recordId: string }) =>
    project.providers.mappings.find(item => item.id === ref.providerId)?.records.find(row => row.id === ref.recordId)?.document;
  const owner = source.kind === "composition" ? source.ref : mappingFor(source.ref)?.composition;
  if (!owner) return [];
  return project.collectionAttachments.filter(item => item.composition.providerId === owner.providerId &&
    item.composition.recordId === owner.recordId).sort((a, b) => a.order - b.order || compareUnicodeCodePoints(a.id, b.id))
    .map((item): AttachedGroup => {
      const placement = item.target.nodeId + " / " + item.target.slotId;
      const mapping = mappingFor(item.mapping);
      const blocked = (note: string) => ({ label: mapping?.name ?? "Unavailable list", placement, note, entries: [] });
      if (mapping?.mode.kind !== "collection") return blocked("The collection mapping is unavailable.");
      const { providerId, recordId: modelId } = mapping.contentModel;
      const provider = project.providers.content.find(row => row.id === providerId);
      const model = provider?.models.find(row => row.id === modelId);
      if (!provider || !model) return blocked("The content model is unavailable.");
      const query = mapping.mode.query;
      const result = evaluateCollectionQuery({ providerId, model, entries: provider.entries, query });
      if (result.status === "blocked") return blocked(result.diagnostics.map(issue => issue.message).join(" "));
      const target = { route: "content", providerId, modelId } as const;
      const fields = model.document.fields;
      const label = (id: string) => fields.find(field => field.id === id)?.label ?? id;
      const sort = query.sort.map(row => label(row.fieldId) + " " + row.direction).join(", ") || "Entry ID";
      const filters = query.conditions.map(row => label(row.fieldId) + " " + row.operator +
        (row.operator === "exists" ? "" : " " + JSON.stringify(row.value))).join(", ");
      const count = result.entries.length;
      const note = [count ? count + " matching" : "No matching entries", query.publication === "published-only" ? "Published only" : "Includes drafts",
        filters, "Sorted by " + sort, "Limit " + query.limit, query.pins.length + " pinned"].filter(Boolean).join(" · ");
      return { collection: { providerId, modelId, count: provider.entries.filter(row => row.modelId === modelId).length }, label: mapping.name, placement, note, href: formatIntent(target), entries: result.entries.map(entry => {
        return { owner: { providerId, entry }, ...entrySummary(fields, mapping.bindings, entry),
          href: formatIntent({ ...target, entryId: entry.id }),
          pinned: query.pins.some(pin => pin.recordId === entry.id) };
      }) };
    });
}

/** Heading and description from up to three mapped text fields, so a list row and a mapped page read alike. */
function entrySummary(fields: readonly { id: string; kind: string }[], bindings: readonly { sourceFieldId?: string }[], entry: ContentEntryRecord) {
  const text = fields.filter(field => field.kind === "text" && bindings.some(binding => binding.sourceFieldId === field.id))
    .map(field => entry.values[field.id]).filter(value => typeof value === "string" && value.trim()).slice(0, 3);
  return { label: [...text, entry.id].join(" · "), heading: String(text[0] ?? entry.id),
    description: text.length ? [...text.slice(1), entry.id].join(" · ") : "" };
}

/** Resolve direct and mapped page ownership without matching unqualified record IDs. */
export function compositionPages(project: SiteProject, providerId: string, recordId: string) {
  const rows = [];
  for (const provider of project.providers.sitemaps) for (const map of provider.records) {
    const stack = [...map.document.root];
    while (stack.length) {
      const page = stack.shift()!;
      stack.unshift(...page.children);
      const source = page.source;
      if (source.kind === "unassigned") continue;
      const owner = source.kind === "composition" ? source.ref : project.providers.mappings
        .find(item => item.id === source.ref.providerId)?.records.find(row => row.id === source.ref.recordId)?.document.composition;
      if (!owner || owner.providerId !== providerId || owner.recordId !== recordId) continue;
      const ref = { sitemapProviderId: provider.id, sitemapId: map.id, pageId: page.id };
      rows.push({ ref, title: page.title, preview: pageContent(project, page).preview,
        href: formatIntent({ route: "sitemapper", providerId: provider.id, sitemapId: map.id, pageId: page.id }) });
    }
  }
  return rows;
}

// Project only leaf routes. The compiler remains authoritative for the actual pathname.
export function detailPages(project: SiteProject, page: SitemapNode) {
  const source = page.source;
  if (source.kind !== "mapping" || source.route.kind !== "entry-field" || page.children.length) return [];
  const route = source.route;
  const mapping = project.providers.mappings.find(row => row.id === source.ref.providerId)
    ?.records.find(row => row.id === source.ref.recordId)?.document;
  if (mapping?.mode.kind !== "collection") return [];
  const { providerId, recordId: modelId } = mapping.contentModel;
  const provider = project.providers.content.find(row => row.id === providerId);
  const model = provider?.models.find(row => row.id === modelId);
  if (!provider || model?.document.kind !== "collection") return [];
  const fields = model.document.fields;
  if (!fields.some(field => field.id === route.fieldId && field.kind === "slug") ||
      (route.titleFieldId && !fields.some(field => field.id === route.titleFieldId && isSitemapDisplayTitleFieldKind(field.kind)))) return [];
  const result = evaluateCollectionQuery({ providerId, model, entries: provider.entries,
    query: { ...mapping.mode.query, publication: "published-only" } });
  if (result.status === "blocked") return [];
  const seen = new Set<string>();
  const details = [];
  for (const entry of result.entries) {
    const slug = entrySegment(entry.values[route.fieldId]);
    if (!slug.ok || seen.has(slug.segment)) return [];
    seen.add(slug.segment);
    const title = route.titleFieldId && entry.values[route.titleFieldId];
    const ref = { providerId, modelId, recordId: entry.id };
    const node: SitemapNode = { ...page, title: typeof title === "string" && title.trim() ? title : page.title,
      slug: [page.slug, slug.segment].filter(Boolean).join("/"),
      source: { ...source, route: { kind: "selected-entry", entry: ref } } };
    details.push({ ref, node });
  }
  return details;
}
