import type { SiteProject } from "../../src/site-project/model/types";
import type { SiteCompiledRoute } from "../../src/site-project/compiler/types";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { HostDocumentTarget, HostFieldSource } from "./types";

import { createHostSourceBindings } from "./field-bindings";
import { indexFieldOccurrences } from "./occurrences";
export { createHostSourceBindings } from "./field-bindings";

/** Human source discovery is independent of Assistant policy and field edit support. */
export function describeHostFieldSources(project: SiteProject, manifest: ComponentPackManifest, routes: readonly { route: SiteCompiledRoute; targets: readonly HostDocumentTarget[] }[], revision: string) {
  const bindings = createHostSourceBindings(project);
  const index = indexFieldOccurrences(project, manifest, routes, { revision, coverage: "complete", allows: () => true });
  return (route: SiteCompiledRoute, target: HostDocumentTarget): HostFieldSource[] =>
    (manifest.components.find(component => component.id === target.componentId)?.fields ?? []).flatMap(field => {
      const sources = bindings(target, route, field.prop);
      if (!sources.length) return [];
      return [{ prop: field.prop, label: field.label,
        ...(sources.length > 1 ? { reason: "Multiple captured sources contribute to this field; inspect each source before editing." } : {}),
        sources: sources.map(({ binding, entry }) => {
          const provider = project.providers.content.find(provider => provider.id === entry.providerId);
          const record = provider?.entries.find(record => record.id === entry.recordId && record.modelId === entry.modelId);
          const sourceField = !binding.source ? provider?.models.find(model => model.id === entry.modelId)?.document.fields.find(field => field.id === binding.sourceFieldId) : undefined;
          const reason = binding.source ? "Entry identity is read-only metadata." : !record || !sourceField ? "The captured Content source is unavailable." : binding.transform.kind !== "identity" || binding.projection?.kind !== "value" ? "This value is transformed or structured by Mapping; edit its Content source, not the rendered value." : undefined;
          const affected = index.forField(revision, entry, binding.sourceFieldId);
          const affectedUses = affected.uses.map(({ pathname, renderedNodeId, prop }) => ({ pathname, renderedNodeId, prop }));
          return { entry, ...(!binding.source ? { fieldId: binding.sourceFieldId } : {}), fieldLabel: binding.source ? "Entry identity" : sourceField?.label ?? binding.sourceFieldId, ...(reason ? { reason } : {}), affectedUses, pageCount: affected.pageCount, locationCount: affected.locationCount, coverage: affected.status };
        }),
      }];
    });
}
