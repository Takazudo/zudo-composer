import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { isValueValidForField, type ContentEntryRef } from "../../content/model";
import type { SiteCompiledRoute } from "../compiler/types";
import type { SiteProject } from "../model/types";
import { createSourceBindings } from "./bindings";
import type { RenderedTarget } from "./targets";

/** One prop of a rendered component that shows a value of an Entry. */
export interface FieldUse {
  readonly entry: ContentEntryRef;
  /** Absent when the prop shows which Entry it is rather than one of its fields. */
  readonly fieldId?: string;
  readonly pathname: string;
  readonly renderedNodeId: string;
  readonly prop: string;
  readonly nodeId: string;
  readonly componentId: string;
  readonly projection: readonly string[];
}

const keyOf = (...parts: readonly string[]) => parts.join("\u0000");

/** Reads what the components of a page show of the project's Content, in page order. It covers neither the head nor files. */
export function createFieldUses(project: SiteProject, manifest: ComponentPackManifest) {
  const bindings = createSourceBindings(project);
  const props = new Map(manifest.components.map((component) => [component.id, component.fields.map(({ prop }) => prop)]));
  const fields = new Map(project.providers.content.flatMap(({ id, models }) => models.map((model) => [keyOf(id, model.id), new Map(model.document.fields.map((field) => [field.id, field]))] as const)));
  const entries = new Map(project.providers.content.flatMap(({ id, entries }) => entries.map((entry) => [keyOf(id, entry.modelId, entry.id), entry] as const)));
  const exists = ({ providerId, modelId, recordId }: ContentEntryRef, fieldId: string | undefined) =>
    entries.has(keyOf(providerId, modelId, recordId)) && (fieldId === undefined || fields.get(keyOf(providerId, modelId))?.has(fieldId) === true);

  return (route: SiteCompiledRoute, targets: readonly RenderedTarget[]): readonly FieldUse[] => {
    const boundIn = bindings(route);
    const uses: FieldUse[] = [];
    for (const target of targets) {
      const bound = boundIn(target);
      for (const prop of props.get(target.componentId) ?? []) {
        const seen = new Set<string>();
        for (const { binding, entry: owner } of bound(prop)) {
          // Filter membership is data for the list, never a visible tag.
          if (binding.projection?.kind === "reference-slugs") continue;
          let entry = owner;
          let fieldId = binding.sourceFieldId;
          if (fieldId && binding.projection?.kind === "reference-field") {
            const field = fields.get(keyOf(owner.providerId, owner.modelId))?.get(fieldId);
            const value = entries.get(keyOf(owner.providerId, owner.modelId, owner.recordId))?.values[fieldId];
            if (field?.kind !== "reference" || !isValueValidForField(field, value)) continue;
            entry = value as unknown as ContentEntryRef;
            fieldId = binding.projection.fieldId;
          }
          if (!exists(entry, fieldId)) continue;
          const projection = binding.projection?.kind === "object-field" ? [...binding.projection.fieldIds] : [];
          const shown = keyOf(entry.providerId, entry.modelId, entry.recordId, fieldId ?? "", ...projection);
          if (seen.has(shown)) continue;
          seen.add(shown);
          uses.push({ entry: { ...entry }, fieldId, pathname: route.pathname, renderedNodeId: target.renderedNodeId, prop, nodeId: target.nodeId, componentId: target.componentId, projection });
        }
      }
    }
    return uses;
  };
}
