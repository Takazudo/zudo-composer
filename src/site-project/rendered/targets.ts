import type { JsonObject } from "@zudo-composer/component-contract";
import type { CompositionNode } from "../../composer/model/types";
import type { ContentEntryRef } from "../../content/model";
import { groupBy } from "../../shared/group-by";
import type { SiteCompiledRoute } from "../compiler/types";

/** One rendered component of a compiled route, traced back to the record that owns it. */
export interface RenderedTarget {
  renderedNodeId: string;
  providerId: string;
  recordId: string;
  nodeId: string;
  componentId: string;
  parentRenderedNodeId: string | null;
  slotId: string | null;
  /** Local page placeholder that owns this materialized root's arrangement. */
  placement?: { providerId: string; recordId: string; nodeId: string; parentNodeId: string | null; slotId: string | null };
  props: JsonObject;
  entries: readonly ContentEntryRef[];
}

/** Namespace a compiled route's node IDs the way a host document renders them, and list every rendered target. Props are shared with the route. */
export function renderedRoute(route: SiteCompiledRoute): { route: SiteCompiledRoute; targets: RenderedTarget[] } {
  const { local, document, linkedSource: linked } = route.composition;
  const targets: RenderedTarget[] = [];
  const sources = groupBy(route.materializationSources ?? [], ({ renderedNodeId }) => renderedNodeId);
  const visit = (nodes: readonly CompositionNode[], owner: { providerId: string; recordId: string }, parent: string | null, slot: string | null, prefix: string) => {
    const seen = new Set<string>();
    const walk = (children: readonly CompositionNode[], parentId: string | null, slotId: string | null): CompositionNode[] => children.map((node) => {
      const canonicalId = node.id;
      if (seen.has(canonicalId)) throw new Error(`Ambiguous rendered target within owner: ${canonicalId}`);
      seen.add(canonicalId);
      const source = sources.get(canonicalId)?.[0];
      const id = `${prefix}${canonicalId}`;
      // Root Sitemap Mapping evaluation owns only its local Composition.
      // Attached materializations carry their own entries (including empty
      // provenance); linked Global templates never inherit the route entry.
      const entries = source ? source.entries : route.source.kind === "mapping" && route.selectedEntry
        && owner.providerId === local.providerId && owner.recordId === local.recordId ? [route.selectedEntry] : [];
      targets.push({ renderedNodeId: id, providerId: source?.providerId ?? owner.providerId, recordId: source?.recordId ?? owner.recordId, nodeId: source?.nodeId ?? canonicalId, componentId: node.componentId, parentRenderedNodeId: parentId, slotId, props: node.props, entries });
      return { ...node, id, slots: Object.fromEntries(Object.entries(node.slots).map(([childSlot, descendants]) => [childSlot, walk(descendants, id, childSlot)])) };
    });
    return walk(nodes, parent, slot);
  };
  const linkedSource = linked && renamedTemplate(linked, visit(linked.document.root, linked.ref, null, null, "host-source-"));
  const root = visit(document.root, local, linkedSource?.outlet.target.parentId ?? null, linkedSource?.outlet.target.slotId ?? null, linkedSource ? "host-local-" : "");
  // Only an immediate, unmaterialized local parent is an editable placement.
  // Never climb through shared children to infer a broader operation.
  const byId = new Map(targets.map((target) => [target.renderedNodeId as string | null, target]));
  for (const target of targets) {
    if (!target.entries.length) continue;
    const parent = byId.get(target.parentRenderedNodeId);
    if (!parent || parent.entries.length || parent.providerId !== local.providerId || parent.recordId !== local.recordId) continue;
    const grandparent = byId.get(parent.parentRenderedNodeId);
    target.placement = { providerId: parent.providerId, recordId: parent.recordId, nodeId: parent.nodeId, parentNodeId: grandparent?.nodeId ?? null, slotId: parent.slotId };
  }
  return { route: { ...route, composition: { ...route.composition, document: { ...document, root }, ...(linkedSource ? { linkedSource } : {}) } }, targets };
}

/** Delivery verifies the outlet against the template's own record, so both take the new name. */
function renamedTemplate(linked: NonNullable<SiteCompiledRoute["composition"]["linkedSource"]>, root: CompositionNode[]): typeof linked {
  const { publication } = linked.document;
  const { target } = linked.outlet;
  const renamed = { ...target, parentId: `host-source-${target.parentId}` };
  const published = publication?.kind === "global-template" && publication.outlet.target.parentId === target.parentId
    ? { publication: { ...publication, outlet: { ...publication.outlet, target: { ...publication.outlet.target, parentId: renamed.parentId } } } } : {};
  return { ...linked, outlet: { ...linked.outlet, target: renamed }, document: { ...linked.document, ...published, root } };
}
