import type { JsonObject } from "@zudo-composer/component-contract";
import type { CompositionNode } from "../../composer/model/types";
import type { ContentEntryRef } from "../../content/model";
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

/** Namespace a compiled route's node IDs the way a host document renders them, and list every rendered target. */
export function renderedRoute(route: SiteCompiledRoute): { route: SiteCompiledRoute; targets: RenderedTarget[] } {
  const rendered = structuredClone(route);
  const targets: RenderedTarget[] = [];
  const visit = (nodes: readonly CompositionNode[], owner: { providerId: string; recordId: string }, parent: string | null, slot: string | null, prefix: string) => {
    const seen = new Set<string>();
    const walk = (children: readonly CompositionNode[], parentId: string | null, slotId: string | null) => {
      for (const node of children) {
        const canonicalId = node.id;
        if (seen.has(canonicalId)) throw new Error(`Ambiguous rendered target within owner: ${canonicalId}`);
        seen.add(canonicalId);
        const source = route.materializationSources?.find(value => value.renderedNodeId === canonicalId);
        node.id = `${prefix}${canonicalId}`;
        // Root Sitemap Mapping evaluation owns only its local Composition.
        // Attached materializations carry their own entries (including empty
        // provenance); linked Global templates never inherit the route entry.
        const entries = source ? source.entries : route.source.kind === "mapping" && route.selectedEntry
          && owner.providerId === route.composition.local.providerId && owner.recordId === route.composition.local.recordId ? [route.selectedEntry] : [];
        targets.push({ renderedNodeId: node.id, providerId: source?.providerId ?? owner.providerId, recordId: source?.recordId ?? owner.recordId, nodeId: source?.nodeId ?? canonicalId, componentId: node.componentId, parentRenderedNodeId: parentId, slotId, props: node.props, entries });
        for (const [childSlot, descendants] of Object.entries(node.slots)) walk(descendants, node.id, childSlot);
      }
    };
    walk(nodes, parent, slot);
  };
  const linked = rendered.composition.linkedSource;
  if (linked) {
    visit(linked.document.root, linked.ref, null, null, "host-source-");
    // Delivery verifies the outlet against the template's own record, so both take the new name.
    const { publication } = linked.document;
    if (publication?.kind === "global-template" && publication.outlet.target.parentId === linked.outlet.target.parentId) publication.outlet.target = { ...publication.outlet.target, parentId: `host-source-${publication.outlet.target.parentId}` };
    linked.outlet.target.parentId = `host-source-${linked.outlet.target.parentId}`;
  }
  visit(rendered.composition.document.root, rendered.composition.local, linked?.outlet.target.parentId ?? null, linked?.outlet.target.slotId ?? null, linked ? "host-local-" : "");
  // Only an immediate, unmaterialized local parent is an editable placement.
  // Never climb through shared children to infer a broader operation.
  for (const target of targets) {
    if (!target.entries.length) continue;
    const parent = targets.find(value => value.renderedNodeId === target.parentRenderedNodeId);
    if (!parent || parent.entries.length || parent.providerId !== route.composition.local.providerId || parent.recordId !== route.composition.local.recordId) continue;
    const grandparent = targets.find(value => value.renderedNodeId === parent.parentRenderedNodeId);
    target.placement = { providerId: parent.providerId, recordId: parent.recordId, nodeId: parent.nodeId, parentNodeId: grandparent?.nodeId ?? null, slotId: parent.slotId };
  }
  return { route: rendered, targets };
}
