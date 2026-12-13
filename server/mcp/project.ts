import { createHash } from "node:crypto";
import type { ContentEntryRef } from "../../src/content/model";
import { compileAuthoringWorkspaceSnapshot, type CompileAuthoringWorkspaceSnapshotOptions } from "../authoring-workspace/capture";
import { indexFieldOccurrences } from "../host-document/occurrences";
import { hostDocumentTargets } from "../host-document/render";

interface ModelScope {
  providerId: string;
  modelId: string;
  recordIds: readonly string[];
  fieldIds: readonly string[];
  labelFieldId?: string;
  detailFieldId?: string;
}
export interface SavedReadPolicy {
  workspaceId: string;
  principal: string;
  grantId: string;
  permissionRevision: string;
  site: string;
  pages: readonly { path: string; label: string }[];
  models: readonly ModelScope[];
  assets: readonly { providerId: string; assetId: string; versionId: string }[];
}
const modelKey = (row: Pick<ContentEntryRef, "providerId" | "modelId">) => JSON.stringify([row.providerId, row.modelId]);
const recordKey = (row: ContentEntryRef) => JSON.stringify([row.providerId, row.modelId, row.recordId]);
const opaque = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const scalar = new Set(["text", "long-text", "markdown", "number", "boolean", "date", "slug", "color", "url", "choice"]);

/** Explicit entire scalar fields only. Nested objects and references need separate disclosure decisions. */
export async function projectSavedRead(options: CompileAuthoringWorkspaceSnapshotOptions, policy: SavedReadPolicy) {
  const scope = structuredClone(policy);
  const snapshot = structuredClone(options.snapshot);
  if (scope.workspaceId !== snapshot.workspaceId) throw new Error("Wrong workspace.");
  const compiled = await compileAuthoringWorkspaceSnapshot({ ...options, snapshot });
  return projectRows(compiled, options.pack.manifest, snapshot, scope);
}

export function projectRows(compiled: Awaited<ReturnType<typeof compileAuthoringWorkspaceSnapshot>>,
  manifest: CompileAuthoringWorkspaceSnapshotOptions["pack"]["manifest"],
  snapshot: CompileAuthoringWorkspaceSnapshotOptions["snapshot"], scope: SavedReadPolicy) {
  const revision = snapshot.digest;
  const pages = new Map(scope.pages.map(page => [page.path, page.label]));
  const grants = new Map(scope.models.map(row => [modelKey(row), row]));
  if (pages.size !== scope.pages.length || grants.size !== scope.models.length) throw new Error("Ambiguous read scope.");
  const models = compiled.project.providers.content.flatMap(provider => provider.models.flatMap(row => {
    const model = { providerId: provider.id, modelId: row.id };
    const rule = grants.get(modelKey(model));
    if (!rule) return [];
    const fields = row.document.fields.filter(field => scalar.has(field.kind) && rule.fieldIds.includes(field.id)).map(field => ({
      fieldId: field.id, label: field.label, kind: field.kind, required: field.required, editable: false,
      schema: field.kind === "choice" ? { type: "string", enum: field.options.map(option => option.value) }
        : { type: field.kind === "number" || field.kind === "boolean" ? field.kind : "string" },
    }));
    const records = provider.entries.filter(entry => entry.modelId === row.id && rule.recordIds.includes(entry.id));
    const descriptor = { model, label: row.document.name, cardinality: row.document.kind === "single" ? "single" : "list",
      fields, count: records.length, canCreate: false };
    return [{ descriptor, records, rule }];
  }));
  const allowed = new Map(models.flatMap(({ descriptor, records }) => records.map(record =>
    [recordKey({ ...descriptor.model, recordId: record.id }), descriptor.fields] as const)));
  const routes = compiled.build.routes.filter(route => pages.has(route.pathname)).map(route => ({ route, targets: hostDocumentTargets(route) }));
  const index = indexFieldOccurrences(compiled.project, manifest, routes, {
    revision, coverage: "partial", allows: use => allowed.get(recordKey(use.entry))?.some(field => field.fieldId === use.fieldId) === true,
  });
  const allLocations = new Map<string, { path: string; locationId: string; label: string; entry: ContentEntryRef; fieldIds: string[]; kind: string }[]>();
  const pageRows = routes.map(({ route, targets }) => {
    const path = route.pathname;
    const groups = new Set<string>();
    const locations = index.forPage(revision, path).uses.map(use => {
      groups.add(modelKey(use.entry));
      const location = { path, locationId: opaque([revision, use]), label: use.prop, entry: use.entry,
        fieldIds: use.fieldId ? [use.fieldId] : [], kind: "body" };
      const id = recordKey(use.entry);
      const items = allLocations.get(id) ?? [];
      items.push(location);
      allLocations.set(id, items);
      return location;
    });
    const parent = route.ancestors.at(-1)?.pathname;
    return {
      page: { path, label: pages.get(path)!, parent: parent && pages.has(parent) ? parent : null, hasMetadata: false },
      composition: targets.map(target => ({ nodeId: opaque([path, target.renderedNodeId]),
        parentId: target.parentRenderedNodeId ? opaque([path, target.parentRenderedNodeId]) : null, label: target.componentId })),
      groups: models.filter(({ descriptor }) => groups.has(modelKey(descriptor.model))).map(({ descriptor: { model, label, cardinality, canCreate } }) =>
        ({ model, label, cardinality, canCreate })),
      locations, metadata: null, coverage: "partial",
    };
  });
  const entries = models.flatMap(({ descriptor, records, rule }) => records.map(row => {
    const entry = { ...descriptor.model, recordId: row.id };
    const values = Object.fromEntries(Object.entries(row.values).filter(([id]) => descriptor.fields.some(field => field.fieldId === id)));
    const text = (id?: string) => id && Object.hasOwn(values, id) && typeof values[id] === "string" ? String(values[id]) : "";
    const locations = allLocations.get(recordKey(entry)) ?? [];
    return { record: { entry, label: text(rule.labelFieldId).slice(0, 200) || row.id, detail: text(rule.detailFieldId).slice(0, 500),
      generation: row.generation, lifecycle: row.lifecycle }, fields: descriptor.fields, values,
      impact: { locations: locations.slice(0, 100), coverage: "partial", issues: [] } };
  }));
  const assets = snapshot.assets.lock.pins.flatMap(pin => {
    const asset = { providerId: pin.providerId, assetId: pin.assetId, versionId: pin.versionId };
    if (!scope.assets.some(ref => ref.providerId === asset.providerId && ref.assetId === asset.assetId && ref.versionId === asset.versionId)) return [];
    const row = snapshot.assets.snapshot.records.find(record => record.id === asset.assetId);
    if (!row || row.document.state !== "active") return [];
    return [{ asset, fileName: row.document.fileName, mime: pin.mimeType, byteLength: pin.byteLength, kind: "managed",
      selectable: false, folderId: null, sha256: pin.checksum }];
  });
  return { workspaceId: scope.workspaceId, principal: scope.principal, grantId: scope.grantId, permissionRevision: scope.permissionRevision,
    site: scope.site, revision, pages: pageRows, models: models.map(row => row.descriptor), entries, assets,
    assetUsage: assets.map(({ asset }) => ({ asset, impact: { coverage: "unknown", locations: [], issues: [] } })) };
}
