import type { OutlineNode } from "../components/outline-tree";
import type { CompositionNode } from "../composer/model/types";
import { activeSiteProjectComponentManifest } from "./site-project-manifest";
import type { SitemapDocument, SitemapNode } from "../sitemapper/model/types";
import type { SiteProject } from "../site-project/model/types";
import type { PageSourceLabel } from "../features/sitemapper/ui/canvas/page-source";

const key = (...parts: string[]) => JSON.stringify(parts);

function compositionOwner(project: SiteProject, page: SitemapNode) {
  const source = page.source;
  if (source.kind === "unassigned") return undefined;
  if (source.kind === "composition") return source.ref;
  return project.providers.mappings.find(item => item.id === source.ref.providerId)
    ?.records.find(row => row.id === source.ref.recordId)?.document.composition;
}

function attachmentLabels(project: SiteProject, owner: { providerId: string; recordId: string }) {
  const labels = new Map<string, string[]>();
  for (const item of project.collectionAttachments) {
    if (item.composition.providerId !== owner.providerId || item.composition.recordId !== owner.recordId) continue;
    const mapping = project.providers.mappings.find(row => row.id === item.mapping.providerId)
      ?.records.find(row => row.id === item.mapping.recordId)?.document;
    const at = key(item.target.nodeId, item.target.slotId);
    labels.set(at, [...labels.get(at) ?? [], mapping?.name ?? item.mapping.recordId]);
  }
  return labels;
}

/**
 * The page's source-owned placement tree: each composition node under its
 * component title, each slot under the pack's slot label, and each collection
 * attachment named on the slot that receives it. A page bound to a Global
 * template shows that template's frame, with the page's own nodes placed in
 * the template's outlet slot.
 */
export function pageStructure(project: SiteProject, page: SitemapNode, route: string): OutlineNode[] {
  const owner = compositionOwner(project, page);
  const records = owner && project.providers.compositions.find(row => row.id === owner.providerId)?.records;
  const record = owner && records?.find(row => row.id === owner.recordId);
  if (!owner || !record) return [];
  const manifest = new Map(activeSiteProjectComponentManifest.components.map(item => [item.id, item]));
  type Outlet = { parentId: string; slotId: string; nodes: () => OutlineNode[] };
  const tree = (nodes: readonly CompositionNode[], at: { providerId: string; recordId: string }, scope: string, outlet?: Outlet): OutlineNode[] => {
    const attached = attachmentLabels(project, at);
    const visit = (node: CompositionNode): OutlineNode => {
      const component = manifest.get(node.componentId);
      const slots = Object.entries(node.slots);
      if (outlet && node.id === outlet.parentId && !slots.some(([slot]) => slot === outlet.slotId)) slots.push([outlet.slotId, []]);
      const children = slots.map(([slot, nested]): OutlineNode => {
        const lists = attached.get(key(node.id, slot)) ?? [];
        const inner = [...nested.map(visit), ...(outlet && node.id === outlet.parentId && slot === outlet.slotId ? outlet.nodes() : [])];
        return { id: key(scope, node.id, slot), variant: "slot", kind: inner.length ? "group" : "leaf",
          title: component?.slots.find(item => item.id === slot)?.label ?? slot,
          ...(lists.length ? { hint: lists.join(" · ") } : {}), children: inner };
      });
      return { id: key(scope, node.id), kind: children.length ? "group" : "leaf", title: component?.title ?? node.componentId,
        slug: node.componentId, children };
    };
    return nodes.map(visit);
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
