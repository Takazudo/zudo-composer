import type { SiteProject } from "../../src/site-project/model/types";
import type { SiteCompiledRoute } from "../../src/site-project/compiler/types";
import type { HostDocumentTarget } from "./types";

/** Captured provenance only: unused Mappings never establish a rendered value's owner. */
export function createHostSourceBindings(project: SiteProject) {
  const mappings = project.providers.mappings.flatMap(provider => provider.records.map(record => ({ providerId: provider.id, ...record })));
  return (node: HostDocumentTarget, currentRoute: SiteCompiledRoute, prop: string) => mappings.flatMap(record => {
    if (record.document.composition.providerId !== node.providerId || record.document.composition.recordId !== node.recordId) return [];
    const renderedId = currentRoute.composition.linkedSource ? node.renderedNodeId.replace(/^host-(?:local|source)-/, "") : node.renderedNodeId;
    const materialized = currentRoute.materializationSources?.find(source => source.renderedNodeId === renderedId && source.providerId === node.providerId && source.recordId === node.recordId && source.nodeId === node.nodeId);
    const attachments = materialized ? project.collectionAttachments.filter(attachment => attachment.id === materialized.attachmentId) : [];
    const mappingRef = materialized ? attachments.length === 1 ? attachments[0]!.mapping : undefined : currentRoute.source.kind === "mapping" && node.providerId === currentRoute.composition.local.providerId && node.recordId === currentRoute.composition.local.recordId ? currentRoute.source.ref : undefined;
    if (!mappingRef || mappingRef.providerId !== record.providerId || mappingRef.recordId !== record.id) return [];
    const entries = node.entries;
    return record.document.bindings.filter(binding => binding.target.nodeId === node.nodeId && binding.target.prop === prop).flatMap(binding => entries.filter(entry => entry.providerId === record.document.contentModel.providerId && entry.modelId === record.document.contentModel.recordId).map(entry => ({ binding, entry })));
  });
}
