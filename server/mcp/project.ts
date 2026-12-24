import { imagePin, imageSchema, visibleImage } from "./image-policy";
import { assetPinKey, type AssetVersionRef } from "../../src/assets/model";
import { createHash } from "node:crypto";
import type { ContentEntryRef } from "../../src/content/model";
import { compileAuthoringWorkspaceSnapshot, type CompileAuthoringWorkspaceSnapshotOptions } from "../authoring-workspace/capture";
import { indexFieldOccurrences } from "../../src/site-project/rendered/occurrences";
import { hostDocumentTargets } from "../host-document/render";

interface ModelScope {
  providerId: string;
  modelId: string;
  recordIds: readonly string[];
  fieldIds: readonly string[];
  readOnlyFieldIds?: readonly string[];
  labelFieldId?: string;
  detailFieldId?: string;
}
export interface SavedReadPolicy {
  preset?: "project-authoring";
  workspaceId: string;
  principal: string;
  grantId: string;
  permissionRevision: string;
  site: string;
  pages: readonly { path: string; label: string; metadata?: {
    owner: ContentEntryRef; templateId: string; titleSuffix: string;
    fields: Partial<Record<"title" | "description" | "keywords" | "ogTitle" | "ogDescription" | "ogImage", string>>;
  } }[];
  models: readonly ModelScope[];
  assets: readonly { providerId: string; assetId: string; versionId: string }[];
}
const modelKey = (row: Pick<ContentEntryRef, "providerId" | "modelId">) => JSON.stringify([row.providerId, row.modelId]);
const recordKey = (row: ContentEntryRef) => JSON.stringify([row.providerId, row.modelId, row.recordId]);
const opaque = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const scalar = new Set(["text", "long-text", "markdown", "number", "boolean", "date", "slug", "color", "url", "choice"]);

/** Existing scopes remain scalar-only. Image fields require both project opt-in and exact version grants. */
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
  const authoring = scope.preset === "project-authoring";
  const approved = new Map<string, { asset: AssetVersionRef; fileName: string; mime: string; byteLength: number; kind: string; selectable: boolean; folderId: null; sha256: string }>();
  if (authoring) for (const { providerId, assetId, versionId } of scope.assets) {
    const ref = { providerId, assetId, versionId };
    const result = imagePin(snapshot.assets.snapshot, ref);
    if (!result) continue;
    const { pin, selectable } = result;
    const name = snapshot.assets.snapshot.records.find(row => row.id === ref.assetId)!.document.fileName;
    approved.set(assetPinKey(ref), { asset: ref, fileName: name.split(/[\\/]/).at(-1)!.slice(0, 200), mime: pin.mimeType,
      byteLength: pin.byteLength, kind: "managed", selectable, folderId: null, sha256: pin.checksum });
  }
  const canSelect = [...approved.values()].some(row => row.selectable);
  const pages = new Map(scope.pages.map(page => [page.path, page.label]));
  const grants = new Map(scope.models.map(row => [modelKey(row), row]));
  if (pages.size !== scope.pages.length || grants.size !== scope.models.length) throw new Error("Ambiguous read scope.");
  const models = compiled.project.providers.content.flatMap(provider => provider.models.flatMap(row => {
    const model = { providerId: provider.id, modelId: row.id };
    const rule = grants.get(modelKey(model));
    if (!rule) return [];
    const fields = row.document.fields.filter(field => (scalar.has(field.kind) || (authoring && field.kind === "asset-use" && field.use === "image")) && rule.fieldIds.includes(field.id)).map(field => ({
      fieldId: field.id, label: field.label, kind: field.kind, required: field.required, editable: authoring && !rule.readOnlyFieldIds?.includes(field.id) && (field.kind !== "asset-use" || canSelect),
      schema: field.kind === "asset-use" ? imageSchema : field.kind === "choice" ? { type: "string", enum: field.options.map(option => option.value) }
        : { type: field.kind === "number" || field.kind === "boolean" ? field.kind : "string" },
    }));
    const records = provider.entries.filter(entry => entry.modelId === row.id && rule.recordIds.includes(entry.id));
    const descriptor = { model, label: row.document.name, cardinality: row.document.kind === "single" ? "single" : "list",
      fields, count: records.length, canCreate: false };
    return [{ descriptor, records, rule }];
  }));
  const allowed = new Map(models.flatMap(({ descriptor, records }) => records.map(record =>
    [recordKey({ ...descriptor.model, recordId: record.id }), descriptor.fields.filter(field => {
      if (field.kind !== "asset-use") return true;
      const image = visibleImage(record.values[field.fieldId], ref => approved.has(assetPinKey(ref)));
      return !image || !("state" in image);
    })] as const)));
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
    const declaration = authoring ? scope.pages.find(item => item.path === path)?.metadata : undefined;
    const editable: string[] = [];
    if (declaration) {
      const entry = declaration.owner;
      const id = recordKey(entry);
      for (const [label, field] of Object.entries(declaration.fields)) {
        const descriptor = allowed.get(id)?.find(item => item.fieldId === field);
        if (!descriptor) continue;
        const location = { path, locationId: opaque([revision, path, id, field]), label, entry, fieldIds: [field], kind: "head" };
        if (descriptor.editable) editable.push(label);
        locations.push(location);
        allLocations.set(id, [...(allLocations.get(id) ?? []), location]);
        groups.add(modelKey(entry));
      }
    }
    const metadata = declaration && editable.length ? { owner: declaration.owner, templateId: declaration.templateId,
      titleSuffix: declaration.titleSuffix, editable } : null;
    const parent = route.ancestors.at(-1)?.pathname;
    return {
      page: { path, label: pages.get(path)!, parent: parent && pages.has(parent) ? parent : null, hasMetadata: !!metadata },
      composition: targets.map(target => ({ nodeId: opaque([path, target.renderedNodeId]),
        parentId: target.parentRenderedNodeId ? opaque([path, target.parentRenderedNodeId]) : null, label: target.componentId })),
      groups: models.filter(({ descriptor }) => groups.has(modelKey(descriptor.model))).map(({ descriptor: { model, label, cardinality, canCreate } }) =>
        ({ model, label, cardinality, canCreate })),
      locations, metadata, coverage: "partial",
    };
  });
  const usage = new Map<string, typeof pageRows[number]["locations"]>();
  const entries = models.flatMap(({ descriptor, records, rule }) => records.map(row => {
    const entry = { ...descriptor.model, recordId: row.id };
    const values: Record<string, unknown> = {};
    const fields = descriptor.fields.map(field => {
      const id = field.fieldId;
      if (field.kind !== "asset-use") {
        if (Object.hasOwn(row.values, id)) values[id] = row.values[id];
        return field;
      }
      const image = visibleImage(row.values[id], ref => approved.has(assetPinKey(ref)));
      values[id] = image;
      if (image && "state" in image) return { ...field, editable: false };
      if (image) {
        const key = assetPinKey(image.asset);
        const matches = (allLocations.get(recordKey(entry)) ?? []).filter(use => use.fieldIds.includes(id));
        usage.set(key, [...(usage.get(key) ?? []), ...matches]);
      }
      return field;
    });
    const text = (id?: string) => id && Object.hasOwn(values, id) && typeof values[id] === "string" ? String(values[id]) : "";
    const locations = allLocations.get(recordKey(entry)) ?? [];
    return { record: { entry, label: text(rule.labelFieldId).slice(0, 200) || row.id, detail: text(rule.detailFieldId).slice(0, 500),
      generation: row.generation, lifecycle: row.lifecycle }, fields, values,
      impact: { locations: locations.slice(0, 100), coverage: "partial", issues: [] } };
  }));
  const assets = authoring ? [...approved.values()] : snapshot.assets.lock.pins.flatMap(pin => {
    const asset = { providerId: pin.providerId, assetId: pin.assetId, versionId: pin.versionId };
    if (!scope.assets.some(ref => ref.providerId === asset.providerId && ref.assetId === asset.assetId && ref.versionId === asset.versionId)) return [];
    const row = snapshot.assets.snapshot.records.find(record => record.id === asset.assetId);
    if (!row || row.document.state !== "active") return [];
    return [{ asset, fileName: row.document.fileName, mime: pin.mimeType, byteLength: pin.byteLength, kind: "managed",
      selectable: false, folderId: null, sha256: pin.checksum }];
  });
  return { ...(authoring ? { preset: scope.preset } : {}), workspaceId: scope.workspaceId, principal: scope.principal, grantId: scope.grantId, permissionRevision: scope.permissionRevision,
    site: scope.site, revision, pages: pageRows, models: models.map(row => row.descriptor), entries, assets,
    assetUsage: assets.map(({ asset }) => {
      const locations = usage.get(assetPinKey(asset)) ?? [];
      return { asset, impact: { coverage: locations.length ? "partial" : "unknown", locations, issues: [] } };
    }) };
}
