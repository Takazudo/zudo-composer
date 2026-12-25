import { createHash } from "node:crypto";
import type { JsonValue } from "@zudo-composer/component-contract";
import { canonicalStringifyJson } from "../../src/site-project/model/canonical";
import { isJsonSafe } from "../../src/shared";
import { findPageMetadata, metadataFieldIds, type PageMetadataBinding } from "../../src/site-project/page-head";
import { z } from "zod";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { AuthoringWorkspaceSnapshot, compileAuthoringWorkspaceSnapshot } from "../authoring-workspace/capture";
import type { ContentEntryRef } from "../../src/content/model";
import type { HostContentContext, HostContentUse } from "../../src/shared/host-content-preview";
import { describeHostFieldSources } from "./field-sources";
import { hostDocumentTargets } from "./render";
const entrySchema = z.object({ providerId: z.string().min(1), modelId: z.string().min(1), recordId: z.string().min(1) }).strict();
export const hostContentContextInput = z.object({ workspaceId: z.string().min(1), entry: entrySchema }).strict();
export const hostContentDocumentInput = hostContentContextInput.extend({ revision: z.string().regex(/^[a-f0-9]{64}$/), sitemapProviderId: z.string().min(1), sitemapId: z.string().min(1), pageId: z.string().min(1), pathname: z.string().startsWith("/"),
  draft: z.object({ generation: z.number().int().nonnegative(), values: z.record(z.string(), z.unknown()), clear: z.array(z.string()).max(128) }).strict().optional(),
}).strict();
const refuse = (code: string, message: string): never => { throw Object.assign(new Error(message), { code }); };
const sameEntry = (a: ContentEntryRef, b: ContentEntryRef) => a.providerId === b.providerId && a.modelId === b.modelId && a.recordId === b.recordId;
const field = z.string().min(1);
const metadataPolicy = z.object({ workspaceId: field, templatePolicy: z.object({ pageMetadata: z.array(entrySchema.partial({ recordId: true }).extend({
  sitemapProviderId: field, sitemapId: field, pageId: field, templateId: field, templateName: field.optional(),
  title: field, description: field.optional(), keywords: field.optional(), ogTitle: field.optional(),
  ogDescription: field.optional(), ogImage: field.optional(), suffix: z.string().optional(), publicSocialImage: field.optional(),
})) }) });

export function describeHostContent(snapshot: AuthoringWorkspaceSnapshot, compiled: Awaited<ReturnType<typeof compileAuthoringWorkspaceSnapshot>>, manifest: ComponentPackManifest, input: z.infer<typeof hostContentContextInput>, previewPolicy?: unknown): HostContentContext {
  if (snapshot.workspaceId !== input.workspaceId) return refuse("wrong-workspace", "Workspace changed.");
  const provider = snapshot.project.providers.content.find(provider => provider.id === input.entry.providerId);
  const record = provider?.entries.find(entry => entry.id === input.entry.recordId && entry.modelId === input.entry.modelId);
  if (!record || !provider?.models.some(model => model.id === input.entry.modelId)) return refuse("not-found", "The qualified saved Content entry is unavailable.");
  const routes = compiled.build.routes.map(route => ({ route, targets: hostDocumentTargets(route) }));
  const sources = describeHostFieldSources(snapshot.project, manifest, routes, snapshot.digest);
  const uses: HostContentUse[] = [];
  // Only server-supplied source policy can associate a head-only owner with a static route.
  const policy = metadataPolicy.safeParse(previewPolicy).data;
  const declarations = policy?.workspaceId === snapshot.workspaceId ? policy.templatePolicy.pageMetadata : [];
  const active = compiled.build.activeSitemap;
  const model = provider.models.find(row => row.id === record.modelId)!;
  for (const { route, targets } of routes) {
    const matches = targets.flatMap(target => sources(route, target).flatMap(field => field.sources.filter(source => sameEntry(source.entry, input.entry)).map(source => ({ target: { renderedNodeId: target.renderedNodeId, providerId: target.providerId, recordId: target.recordId, nodeId: target.nodeId }, ...(source.fieldId ? { fieldId: source.fieldId } : {}), fieldLabel: source.fieldLabel, prop: field.prop }))));
    if (!matches.length && !route.selectedEntry && record.lifecycle === "published") {
      const rule = findPageMetadata(declarations as readonly PageMetadataBinding[], { sitemapProviderId: active.providerId, sitemapId: active.recordId, pageId: route.sitemapNode.id });
      if (!rule || !sameEntry(rule, input.entry)) continue;
      const ids = [...metadataFieldIds(rule)];
      if (new Set(ids).size !== ids.length || ids.some(id => !model.document.fields.some(item => item.id === id))) continue;
      uses.push({ sitemapProviderId: active.providerId, sitemapId: active.recordId, pageId: route.sitemapNode.id,
        pathname: route.pathname, title: route.displayTitle, targets: [], metadataFields: ids });
    }
    if (matches.length) uses.push({ sitemapProviderId: compiled.build.activeSitemap.providerId, sitemapId: compiled.build.activeSitemap.recordId, pageId: route.sitemapNode.id, pathname: route.pathname, title: route.displayTitle, targets: [...new Map(matches.map(match => [JSON.stringify(match), match])).values()] });
  }
  return { mode: "saved-page", workspaceId: snapshot.workspaceId, revision: snapshot.digest, entry: { ...input.entry }, record: structuredClone(record), pack: { packId: manifest.packId, packVersion: manifest.packVersion }, renderer: { id: snapshot.renderer.id, version: snapshot.renderer.version, digest: snapshot.renderer.digest }, uses,
    unsupported: "Unsaved Content drafts require explicit overlay selection. Standalone Mapping fragments are unsupported. Uses include compiled bindings and explicitly declared static metadata. Other host dependencies are not inferred." };
}
export function selectHostContentUse(context: HostContentContext, input: z.infer<typeof hostContentDocumentInput>): HostContentUse {
  if (context.workspaceId !== input.workspaceId || !sameEntry(context.entry, input.entry)) return refuse("wrong-target", "The qualified Content owner differs.");
  if (context.revision !== input.revision) return refuse("stale-plan", "Saved Content context changed. Refresh affected pages.");
  const matches = context.uses.filter(use => use.sitemapProviderId === input.sitemapProviderId && use.sitemapId === input.sitemapId && use.pageId === input.pageId && use.pathname === input.pathname);
  if (matches.length !== 1) return refuse("not-found", "Choose one captured affected page for this Content entry.");
  const use = matches[0]!;
  if (use.metadataFields && input.draft && [...Object.keys(input.draft.values), ...input.draft.clear]
    .some(id => !use.metadataFields!.includes(id))) return refuse("wrong-target", "Only declared metadata fields can be previewed on this page.");
  return use;
}

/** Called only after saved-route membership has been checked. Never publish this derived capture. */
export function overlayHostContent(snapshot: AuthoringWorkspaceSnapshot, input: z.infer<typeof hostContentDocumentInput>) {
  if (!input.draft) return snapshot;
  if (input.revision !== snapshot.digest || input.workspaceId !== snapshot.workspaceId) return refuse("stale-plan", "Saved preview changed.");
  const { digest: baseRevision, ...body } = structuredClone(snapshot);
  const provider = body.project.providers.content.find(item => item.id === input.entry.providerId);
  const record = provider?.entries.find(item => item.id === input.entry.recordId && item.modelId === input.entry.modelId);
  const model = provider?.models.find(item => item.id === input.entry.modelId);
  if (!record || !model || record.generation !== input.draft.generation || !baseRevision) return refuse("stale-plan", "Entry changed.");
  const { values, clear } = input.draft;
  const ids = [...Object.keys(values), ...clear];
  if (!ids.length || ids.length > 128 || ids.length !== new Set(ids).size || !isJsonSafe(values) ||
      ids.some(id => !model.document.fields.some(field => field.id === id))) return refuse("invalid-request", "Invalid preview fields.");
  record.values = { ...record.values, ...structuredClone(values) as Record<string, JsonValue> };
  for (const id of clear) delete record.values[id];
  return { ...body, digest: createHash("sha256").update(canonicalStringifyJson(body as unknown as JsonValue)).digest("hex") };
}
