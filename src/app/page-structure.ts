import type { OutlineNode } from "../components/outline-tree";
import type { CompositionNode } from "../composer/model/types";
import { activeSiteProjectComponentManifest } from "./site-project-manifest";
import type { SitemapDocument, SitemapNode } from "../sitemapper/model/types";
import type { SiteProject, SiteProjectCollectionAttachment } from "../site-project/model/types";
import type { ContentEntryRecord } from "../content/model";
import type { MappingDocument } from "../mapping/model";
import { evaluateCollectionQuery } from "../mapping/resolver/collection";
import type { PageSourceLabel } from "../features/sitemapper/ui/canvas/page-source";

const key = (...parts: string[]) => JSON.stringify(parts);

function compositionOwner(project: SiteProject, page: SitemapNode) {
  const source = page.source;
  if (source.kind === "unassigned") return undefined;
  if (source.kind === "composition") return source.ref;
  return project.providers.mappings.find(item => item.id === source.ref.providerId)
    ?.records.find(row => row.id === source.ref.recordId)?.document.composition;
}

function attachmentsOf(project: SiteProject, owner: { providerId: string; recordId: string }) {
  const lists = new Map<string, SiteProjectCollectionAttachment[]>();
  for (const item of [...project.collectionAttachments].sort((a, b) => a.order - b.order)) {
    if (item.composition.providerId !== owner.providerId || item.composition.recordId !== owner.recordId) continue;
    const at = key(item.target.nodeId, item.target.slotId);
    lists.set(at, [...lists.get(at) ?? [], item]);
  }
  return lists;
}

const MAX_LIST_ENTRIES = 50;
/** Entries a collection attachment shows, in rendered order; an unresolvable list shows none. */
function attachedEntries(project: SiteProject, mapping: MappingDocument): readonly ContentEntryRecord[] {
  if (mapping.mode.kind !== "collection") return [];
  const provider = project.providers.content.find(row => row.id === mapping.contentModel.providerId);
  const model = provider?.models.find(row => row.id === mapping.contentModel.recordId);
  if (!provider || !model) return [];
  const result = evaluateCollectionQuery({ model, providerId: provider.id, entries: provider.entries, query: mapping.mode.query });
  return result.status === "ready" ? result.entries.slice(0, MAX_LIST_ENTRIES) : [];
}

/**
 * The page's source-owned placement tree: each composition node under its
 * component title, each slot under the pack's slot label, and each collection
 * attachment named on the slot that receives it. A page bound to a Global
 * template shows that template's frame, with the page's own nodes placed in
 * the template's outlet slot.
 */
export type ComponentPresentation = Readonly<Record<string, { readonly labelProp?: string; readonly transparent?: boolean }>>;

export function pageStructure(project: SiteProject, page: SitemapNode, route: string, presentation: ComponentPresentation = {}): OutlineNode[] {
  const owner = compositionOwner(project, page);
  const records = owner && project.providers.compositions.find(row => row.id === owner.providerId)?.records;
  const record = owner && records?.find(row => row.id === owner.recordId);
  if (!owner || !record) return [];
  const manifest = new Map(activeSiteProjectComponentManifest.components.map(item => [item.id, item]));
  type Outlet = { parentId: string; slotId: string; nodes: () => OutlineNode[] };
  type Bound = { mapping: MappingDocument; entry: ContentEntryRecord };
  const compositionRecord = (ref: { providerId: string; recordId: string }) =>
    project.providers.compositions.find(row => row.id === ref.providerId)?.records.find(row => row.id === ref.recordId);
  const boundValue = (bound: Bound | undefined, nodeId: string, prop: string) => {
    const binding = bound?.mapping.bindings.find(item => item.target.nodeId === nodeId && item.target.prop === prop);
    return binding && "sourceFieldId" in binding && binding.sourceFieldId && binding.projection.kind === "value" ? bound!.entry.values[binding.sourceFieldId] : undefined;
  };
  const tree = (nodes: readonly CompositionNode[], at: { providerId: string; recordId: string }, scope: string, outlet?: Outlet, bound?: Bound, depth = 0): OutlineNode[] => {
    const attached = attachmentsOf(project, at);
    // Each attached list repeats its item composition once per resolved Entry, as the site renders it.
    const expand = (item: SiteProjectCollectionAttachment): OutlineNode[] => {
      const mapping = project.providers.mappings.find(row => row.id === item.mapping.providerId)?.records.find(row => row.id === item.mapping.recordId)?.document;
      const itemRecord = mapping && compositionRecord(mapping.composition);
      if (!mapping || !itemRecord || depth >= 8) return [];
      return attachedEntries(project, mapping).flatMap(entry => tree(itemRecord.document.root, mapping.composition, key(scope, item.id, entry.id), undefined, { mapping, entry }, depth + 1));
    };
    const visit = (node: CompositionNode): OutlineNode[] => {
      const component = manifest.get(node.componentId);
      const display = presentation[node.componentId];
      const slots = Object.entries(node.slots);
      const extraSlots = [...attached.values()].flat().filter(item => item.target.nodeId === node.id).map(item => item.target.slotId);
      if (outlet && node.id === outlet.parentId) extraSlots.push(outlet.slotId);
      for (const slot of extraSlots) if (!slots.some(([id]) => id === slot)) slots.push([slot, []]);
      const lists = (slot: string) => attached.get(key(node.id, slot)) ?? [];
      const contents = (slot: string, nested: readonly CompositionNode[]) => [...nested.flatMap(visit),
        ...(outlet && node.id === outlet.parentId && slot === outlet.slotId ? outlet.nodes() : []), ...lists(slot).flatMap(expand)];
      // A transparent wrapper adds no outline row; its slot contents take its place.
      if (display?.transparent) return slots.flatMap(([slot, nested]) => contents(slot, nested));
      const children = slots.map(([slot, nested]): OutlineNode => {
        const inner = contents(slot, nested);
        const named = lists(slot).map(item => project.providers.mappings.find(row => row.id === item.mapping.providerId)
          ?.records.find(row => row.id === item.mapping.recordId)?.document.name ?? item.mapping.recordId);
        return { id: key(scope, node.id, slot), variant: "slot", kind: inner.length ? "group" : "leaf",
          title: component?.slots.find(item => item.id === slot)?.label ?? slot,
          ...(named.length ? { hint: named.join(" · ") } : {}), children: inner };
      });
      const kindTitle = component?.title ?? node.componentId;
      const raw = display?.labelProp ? boundValue(bound, node.id, display.labelProp) ?? node.props[display.labelProp] : undefined;
      const label = typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 160) : undefined;
      return [{ id: key(scope, node.id), kind: children.length ? "group" : "leaf", title: label ?? kindTitle,
        slug: node.componentId, children }];
    };
    return nodes.flatMap(visit);
  };
  const own = () => tree(record.document.root, owner, "page");
  const binding = record.document.binding;
  const template = binding && records?.find(row => row.id === binding.sourceRecordId);
  const publication = template?.document.publication;
  const framed = template && publication?.kind === "global-template" && publication.outlet.id === binding.outletId
    ? [{ id: key("template", template.id), kind: "group" as const, title: template.document.name, hint: "Global template",
      children: tree(template.document.root, { providerId: owner.providerId, recordId: template.id }, "template",
        { parentId: publication.outlet.target.parentId, slotId: publication.outlet.target.slotId, nodes: own }) }]
    : own();
  return [{ id: key("page", page.id), kind: "category", title: "Page", slug: route, children: framed }];
}

/** What renders each page, for the read-only map's node labels. */
export function pageSources(project: SiteProject, document: SitemapDocument): Map<string, PageSourceLabel> {
  const labels = new Map<string, PageSourceLabel>();
  const visit = (page: SitemapNode) => {
    const source = page.source;
    if (source.kind === "composition") {
      const record = project.providers.compositions.find(row => row.id === source.ref.providerId)
        ?.records.find(row => row.id === source.ref.recordId);
      labels.set(page.id, { kind: "composition", name: record?.document.name ?? source.ref.recordId });
    } else if (source.kind === "mapping") {
      const record = project.providers.mappings.find(row => row.id === source.ref.providerId)
        ?.records.find(row => row.id === source.ref.recordId);
      labels.set(page.id, { kind: "mapping", name: record?.document.name ?? source.ref.recordId });
    }
    page.children.forEach(visit);
  };
  document.root.forEach(visit);
  return labels;
}
