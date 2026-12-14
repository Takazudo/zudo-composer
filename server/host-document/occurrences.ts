import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { ContentEntryRef } from "../../src/content/model";
import type { SiteCompiledRoute } from "../../src/site-project/compiler/types";
import type { SiteProject } from "../../src/site-project/model/types";
import type { HostDocumentTarget } from "./types";
import { createHostSourceBindings } from "./field-bindings";

export interface FieldUse {
  entry: ContentEntryRef;
  fieldId?: string;
  pathname: string;
  renderedNodeId: string;
  prop: string;
  nodeId: string;
  componentId: string;
  projection: readonly string[];
}
type CapturedRoute = { route: SiteCompiledRoute; targets: readonly HostDocumentTarget[] };
type Access = { revision: string; allows: (use: Readonly<FieldUse>) => boolean; coverage: "complete" | "partial" };
const identity = (entry: ContentEntryRef, fieldId?: string) => JSON.stringify([entry.providerId, entry.modelId, entry.recordId, fieldId ?? null]);

/** A per-capture index of body bindings. It never authorizes deletion or implies head or asset coverage. */
export function indexFieldOccurrences(project: SiteProject, manifest: ComponentPackManifest, routes: readonly CapturedRoute[], access: Access) {
  const bindings = createHostSourceBindings(project);
  const byField = new Map<string, FieldUse[]>();
  const byPage = new Map<string, FieldUse[]>();
  const paths = new Set<string>();
  const collisions = new Set<string>();
  const seen = new Set<string>();
  const revision = access.revision;
  let complete = access.coverage === "complete";
  for (const { route } of routes) {
    if (paths.has(route.pathname)) collisions.add(route.pathname);
    paths.add(route.pathname);
  }
  for (const { route, targets } of routes) {
    if (collisions.has(route.pathname)) { complete = false; continue; }
    for (const target of targets) {
      const definition = manifest.components.find(component => component.id === target.componentId);
      if (!definition) { complete = false; continue; }
      for (const { prop } of definition.fields) {
        for (const { binding, entry } of bindings(target, route, prop)) {
          const provider = project.providers.content.find(item => item.id === entry.providerId);
          const model = provider?.models.find(item => item.id === entry.modelId);
          const fieldId = binding.sourceFieldId;
          if (!model || !provider?.entries.some(item => item.modelId === entry.modelId && item.id === entry.recordId)
            || (fieldId && !model.document.fields.some(field => field.id === fieldId))) {
            complete = false;
            continue;
          }
          const use: FieldUse = {
            entry: { ...entry }, fieldId, pathname: route.pathname, renderedNodeId: target.renderedNodeId,
            prop, nodeId: target.nodeId, componentId: target.componentId,
            projection: binding.projection?.kind === "object-field" ? [...binding.projection.fieldIds] : [],
          };
          const key = identity(entry, fieldId);
          const occurrence = JSON.stringify([key, use.pathname, use.renderedNodeId, prop, use.projection]);
          if (seen.has(occurrence)) continue;
          seen.add(occurrence);
          for (const [map, id] of [[byField, key], [byPage, route.pathname]] as const) {
            const list = map.get(id) ?? [];
            list.push(use);
            map.set(id, list);
          }
        }
      }
    }
  }
  function select(current: string, rows: readonly FieldUse[] = []) {
    if (!revision || current !== revision) return { status: "stale" as const, uses: [], pageCount: 0, locationCount: 0 };
    const uses = rows.filter(use => access.allows(structuredClone(use)));
    return { status: complete && uses.length === rows.length ? "complete" as const : "partial" as const,
      pageCount: new Set(uses.map(use => use.pathname)).size, locationCount: uses.length, uses: structuredClone(uses) };
  }
  return {
    forPage: (current: string, pathname: string) => select(current, byPage.get(pathname)),
    forField: (current: string, entry: ContentEntryRef, fieldId?: string) => select(current, byField.get(identity(entry, fieldId))),
  };
}
