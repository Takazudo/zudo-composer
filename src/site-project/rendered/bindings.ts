import type { ContentEntryRef } from "../../content/model";
import type { MappingBinding } from "../../mapping/model/types";
import { groupBy } from "../../shared/group-by";
import type { SiteCompiledRoute } from "../compiler/types";
import type { SiteProject, SiteProjectRecordRef } from "../model/types";
import type { RenderedTarget } from "./targets";

export interface SourceBinding { readonly binding: MappingBinding; readonly entry: ContentEntryRef }

const keyOf = (...parts: readonly string[]) => parts.join("\u0000");

/** Captured provenance only: unused Mappings never establish a rendered value's owner. */
export function createSourceBindings(project: SiteProject) {
  const rules = new Map(project.providers.mappings.flatMap(({ id: providerId, records }) => records.map(({ id, document }) =>
    [keyOf(providerId, id), { document, byTarget: groupBy(document.bindings, ({ target }) => keyOf(target.nodeId, target.prop)) }] as const)));
  const attachments = groupBy(project.collectionAttachments, ({ id }) => id);
  return (route: SiteCompiledRoute) => {
    const { local, linkedSource } = route.composition;
    const sources = groupBy(route.materializationSources ?? [], ({ renderedNodeId }) => renderedNodeId);
    const ruleOf = (node: RenderedTarget): SiteProjectRecordRef | undefined => {
      const renderedId = linkedSource ? node.renderedNodeId.replace(/^host-(?:local|source)-/, "") : node.renderedNodeId;
      const source = sources.get(renderedId)?.find(({ providerId, recordId, nodeId }) => providerId === node.providerId && recordId === node.recordId && nodeId === node.nodeId);
      if (!source) return route.source.kind === "mapping" && node.providerId === local.providerId && node.recordId === local.recordId ? route.source.ref : undefined;
      const own = attachments.get(source.attachmentId) ?? [];
      return own.length === 1 ? own[0]!.mapping : undefined;
    };
    /** The bindings that fill the props of one component, each with every Entry it reads. */
    return (node: RenderedTarget): ((prop: string) => readonly SourceBinding[]) => {
      const ref = ruleOf(node);
      const rule = ref && rules.get(keyOf(ref.providerId, ref.recordId));
      if (!rule || rule.document.composition.providerId !== node.providerId || rule.document.composition.recordId !== node.recordId) return () => [];
      const { contentModel } = rule.document;
      // A nested list may repeat the same type as an ancestor. Only
      // the innermost Entry filled this component's props.
      const entries = node.entries.slice(-1).filter((entry) => entry.providerId === contentModel.providerId && entry.modelId === contentModel.recordId);
      return (prop) => (rule.byTarget.get(keyOf(node.nodeId, prop)) ?? []).flatMap((binding) => entries.map((entry) => ({ binding, entry })));
    };
  };
}
