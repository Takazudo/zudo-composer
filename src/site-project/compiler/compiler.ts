import type { CompositionRecord } from "../../composer/library/types";
import type { ComponentCatalog, CompositionDocument, CompositionNode } from "../../composer/model/types";
import { materializeGlobalTemplateView } from "../../composer/reuse/materialize";
import { resolveGlobalTemplate } from "../../composer/reuse/resolver";
import type { GlobalTemplateResolutionOutcome } from "../../composer/reuse/types";
import { planLinkedJsxModules } from "../../composer/source/plan-linked-jsx";
import type { ContentEntrySnapshot } from "../../content/library/types";
import type { ContentEntryRecord, ContentEntryRef, ContentModelRecord } from "../../content/model/types";
import { evaluateResolvedMapping, resolveMappingDefinition } from "../../mapping/resolver/resolver";
import { evaluateCollectionQuery, type EnclosingEntries } from "../../mapping/resolver/collection";
import type { MappingRouteProjectionResolver } from "../../mapping/resolver/projections";
import type { MappingDefinitionResolution, MappingRecord } from "../../mapping/model/types";
import type { SitemapNode } from "../../sitemapper/model/types";
import { authoredPath, expandSitemapRoutes } from "../../sitemapper/routes/expand";
import type { DerivedSitemapRoute, SitemapRouteDiagnostic } from "../../sitemapper/routes/types";
import { resolveSitemapNavigation, sameSitemapEntry } from "../../sitemapper/routes/navigation";
import { resolveSiteProjectAsset, resolveCompositionAsset } from "../assets/impact";
import { validateAssetReferenceLock, resolvePinnedAsset, isImmutableAssetUrl } from "../../assets/references";
import { groupBy } from "../../shared/group-by";
import { copyJson } from "../../shared/json";
import { compareUnicodeCodePoints } from "../model/canonical";
import { createInMemorySiteProjectAdapters } from "../model/memory";
import type { SiteProject, SiteProjectRecordRef } from "../model/types";
import { pageEntries } from "./enclosing";
import type {
  CompileSiteProjectOptions,
  SiteCompiledModule,
  SiteCompiledRoute,
  SiteCompilerDiagnostic,
  SiteProjectCompilation,
} from "./types";

interface IndexedNode {
  node: SitemapNode;
  path: string;
  pathname: string;
}

type ContentPreparation =
  | { status: "resolved"; model: ContentModelRecord; snapshot: ContentEntrySnapshot }
  | { status: "not-found" }
  | { status: "provider-error"; reason: string };

type MaterializationSource = NonNullable<SiteCompiledRoute["materializationSources"]>[number];
interface MaterializationSources { all: MaterializationSource[]; byRenderedNode: Map<string, MaterializationSource> }
/** What the page around a list lends to it: its Entries, and which of an Entry's pages a link takes. */
interface ListSurroundings { enclosing: EnclosingEntries; links: MappingRouteProjectionResolver }

interface PreparedMapping {
  ref: SiteProjectRecordRef;
  mapping: MappingRecord;
  definition: MappingDefinitionResolution;
  content: ContentPreparation;
}

function selector(domain: string, providerId: string, collection: string, recordId: string): string {
  return `$["providers"][${JSON.stringify(domain)}][?(@.id==${JSON.stringify(providerId)})][${JSON.stringify(collection)}][?(@.id==${JSON.stringify(recordId)})]`;
}

function nodeSelector(active: SiteProjectRecordRef, nodeId: string): string {
  return `${selector("sitemaps", active.providerId, "records", active.recordId)}["document"]["root"]..[?(@.id==${JSON.stringify(nodeId)})]`;
}

function entrySelector(ref: SiteProjectRecordRef): string {
  return selector("content", ref.providerId, "entries", ref.recordId);
}

function mappingSelector(ref: SiteProjectRecordRef): string {
  return selector("mappings", ref.providerId, "records", ref.recordId);
}

function compositionSelector(ref: SiteProjectRecordRef): string {
  return selector("compositions", ref.providerId, "records", ref.recordId);
}

function refKey(ref: SiteProjectRecordRef): string { return `${ref.providerId}\u0000${ref.recordId}`; }
function entryRefKey(ref: ContentEntryRef): string { return `${ref.providerId}\u0000${ref.modelId}\u0000${ref.recordId}`; }
function findCompositionNode(nodes: readonly CompositionNode[], id: string): CompositionNode | undefined { for (const node of nodes) { if (node.id === id) return node; for (const children of Object.values(node.slots)) { const found = findCompositionNode(children, id); if (found) return found; } } return undefined; }
function repeatIdentityPart(value: string): string { return `${value.length.toString(36)}_${value}`; }
function repeatedNodeId(attachmentId: string, entryId: string, nodeId: string): string { return `__zudo_collection_${repeatIdentityPart(attachmentId)}_${repeatIdentityPart(entryId)}_${repeatIdentityPart(nodeId)}`; }
function renameRepeatedNodes(nodes: readonly CompositionNode[], attachmentId: string, entryId: string): void {
  for (const node of nodes) {
    node.id = repeatedNodeId(attachmentId, entryId, node.id);
    for (const children of Object.values(node.slots)) renameRepeatedNodes(children, attachmentId, entryId);
  }
}
function countNodes(nodes: readonly CompositionNode[]): number { return nodes.reduce((count, node) => count + 1 + Object.values(node.slots).reduce((sum, children) => sum + countNodes(children), 0), 0); }
function nodeIds(nodes: readonly CompositionNode[]): string[] { return nodes.flatMap((node) => [node.id, ...Object.values(node.slots).flatMap(nodeIds)]); }
const MAX_MATERIALIZED_NODES = 10_000;

function compareOptional(left: string | undefined, right: string | undefined): number {
  return compareUnicodeCodePoints(left ?? "", right ?? "");
}

function compareDiagnostics(left: SiteCompilerDiagnostic, right: SiteCompilerDiagnostic): number {
  return compareUnicodeCodePoints(left.path, right.path)
    || compareOptional(left.pathname, right.pathname)
    || compareOptional(left.nodeId, right.nodeId)
    || compareOptional(left.entry?.providerId, right.entry?.providerId)
    || compareOptional(left.entry?.recordId, right.entry?.recordId)
    || compareUnicodeCodePoints(left.code, right.code)
    || compareUnicodeCodePoints(left.message, right.message);
}

function compareRoutes(left: SiteCompiledRoute, right: SiteCompiledRoute): number {
  return compareUnicodeCodePoints(left.pathname, right.pathname)
    || compareUnicodeCodePoints(left.sitemapNode.id, right.sitemapNode.id)
    || compareOptional(left.selectedEntry?.providerId, right.selectedEntry?.providerId)
    || compareOptional(left.selectedEntry?.recordId, right.selectedEntry?.recordId);
}

function compareModules(left: SiteCompiledModule, right: SiteCompiledModule): number {
  return compareUnicodeCodePoints(left.moduleSpecifier, right.moduleSpecifier)
    || compareUnicodeCodePoints(left.recordId, right.recordId)
    || compareUnicodeCodePoints(left.kind, right.kind)
    || compareUnicodeCodePoints(left.code, right.code);
}

function indexNodes(nodes: readonly SitemapNode[], active: SiteProjectRecordRef, target: Map<string, IndexedNode>, ancestors: readonly string[] = []): void {
  for (const node of nodes) {
    const fragments = [...ancestors, node.slug ?? ""];
    target.set(node.id, { node, path: nodeSelector(active, node.id), pathname: authoredPath(fragments) });
    indexNodes(node.children, active, target, fragments);
  }
}

function escapedIdentityPart(value: string): string {
  let output = "";
  for (const point of value) output += `${point.codePointAt(0)!.toString(16).padStart(6, "0")}-`;
  return output || "empty-";
}

function stableHash(value: string, seed: bigint): string {
  let hash = seed;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

function routeIdentity(
  project: SiteProject,
  route: DerivedSitemapRoute,
  active: SiteProjectRecordRef,
  occupied: Set<string>,
): string {
  const values = [project.id, active.providerId, active.recordId, route.nodeId, route.selectedEntry, route.ancestors.map(({ nodeId, selectedEntry }) => ({ nodeId, selectedEntry })), route.pathname];
  const input = JSON.stringify(values);
  const base = `site-route-${stableHash(input, 0xcbf29ce484222325n)}${stableHash(input, 0x84222325cbf29ce4n)}`;
  let id = base;
  let collision = 0;
  while (occupied.has(id)) {
    collision += 1;
    id = `${base}-${collision}`;
  }
  occupied.add(id);
  return id;
}

function cloneDocument(document: CompositionDocument): CompositionDocument {
  return copyJson(document);
}

function projectRouteDiagnostic(diagnostic: SitemapRouteDiagnostic, indexed: IndexedNode, entryProviderId?: string): SiteCompilerDiagnostic {
  return {
    severity: "blocking",
    code: diagnostic.code,
    message: diagnostic.message,
    path: indexed.path,
    nodeId: diagnostic.nodeId,
    pathname: diagnostic.path ?? indexed.pathname,
    ...(diagnostic.entryId ? { entry: { providerId: entryProviderId ?? "unknown", recordId: diagnostic.entryId } } : {}),
  };
}

function resolutionMessage(resolution: Exclude<GlobalTemplateResolutionOutcome, { status: "resolved" }>): string {
  switch (resolution.status) {
    case "unbound": return "The linked Composition unexpectedly resolved as unbound.";
    case "missing-template": return "The linked Global template could not be resolved.";
    case "missing-outlet": return "The linked Global template outlet is missing.";
    case "invalid-template": return "The linked source is not a valid Global template.";
    case "nested-template": return "A linked Global template cannot itself be linked.";
    case "self-reference": return "The Composition links to itself as a Global template.";
    case "incompatible-local-root": return resolution.message;
  }
}

function bindingCycle(
  providerId: string,
  localId: string,
  local: CompositionRecord,
  resolve: (ref: SiteProjectRecordRef) => CompositionRecord | undefined,
): readonly string[] | undefined {
  const visited = new Map<string, number>();
  const chain: string[] = [];
  let currentId = localId;
  let current: CompositionRecord | undefined = local;
  while (current) {
    const seenAt = visited.get(currentId);
    if (seenAt !== undefined) return [...chain.slice(seenAt), currentId];
    visited.set(currentId, chain.length);
    chain.push(currentId);
    const next = current.document.binding?.sourceRecordId;
    if (!next) return undefined;
    currentId = next;
    current = resolve({ providerId, recordId: next });
  }
  return undefined;
}

function dependencyClosure(
  providerId: string,
  local: CompositionRecord,
  resolve: (ref: SiteProjectRecordRef) => CompositionRecord | undefined,
): readonly CompositionRecord[] {
  const records: CompositionRecord[] = [];
  const seen = new Set<string>();
  let next = local.document.binding?.sourceRecordId;
  while (next && !seen.has(next)) {
    seen.add(next);
    const record = resolve({ providerId, recordId: next });
    if (!record) break;
    records.push(record);
    next = record.document.binding?.sourceRecordId;
  }
  return records.sort((left, right) => compareUnicodeCodePoints(left.id, right.id));
}

function moduleSpecifier(providerId: string, routeRecordId: string, recordId: string): string {
  return recordId === routeRecordId
    ? `@site-project/routes/${routeRecordId}`
    : `@site-project/compositions/${escapedIdentityPart(providerId)}${escapedIdentityPart(recordId)}`;
}

function asModule(plan: Extract<ReturnType<typeof planLinkedJsxModules>["records"][number], { status: "generated" }>): SiteCompiledModule {
  return {
    recordId: plan.recordId,
    moduleSpecifier: plan.moduleSpecifier,
    kind: plan.kind,
    code: plan.code,
  };
}

/** Every component with the props its pack gives it, as a render sees them. */
function withDefaults(nodes: readonly CompositionNode[], catalog: ComponentCatalog): CompositionNode[] {
  return nodes.map((node) => ({
    ...node,
    props: { ...catalog.get(node.componentId)?.defaults, ...node.props },
    slots: Object.fromEntries(Object.entries(node.slots).map(([slotId, children]) => [slotId, withDefaults(children, catalog)])),
  }));
}

/** The project with its files pinned and its component defaults filled in, and what a release refuses about it. */
function resolveAssets(project: SiteProject, { policy, assetLock, componentCatalog }: Pick<CompileSiteProjectOptions, "policy" | "assetLock" | "componentCatalog">): { project: SiteProject; refusals: readonly SiteCompilerDiagnostic[] } {
  if (policy !== "release" && !assetLock) {
    // Nothing to pin, and nobody asks what is missing: the files need no inspection.
    const compositions = project.providers.compositions.map((provider) => ({ ...provider, records: provider.records.map((record) => ({ ...record, document: { ...record.document, root: withDefaults(record.document.root, componentCatalog) } })) }));
    return { project: { ...project, providers: { ...project.providers, compositions } }, refusals: [] };
  }
  const assets = resolveSiteProjectAsset(project, componentCatalog, { lock: assetLock });
  const refuse = (code: string, message: string, path = "$.assetLock"): SiteCompilerDiagnostic => ({ severity: "blocking", code, message, path });
  const refusals = (): readonly SiteCompilerDiagnostic[] => {
    if (policy !== "release") return [];
    if (!assets.index.complete) return [refuse("asset-impact-incomplete", `Managed Assets inspection is incomplete. ${assets.index.advisory.map(({ reason }) => reason).join(" ")}`)];
    if (assets.index.advisory.some(({ value }) => value && isImmutableAssetUrl(value))) return [refuse("asset-lock-required", "An immutable Assets URL has no verified lock association.")];
    return assets.index.references.filter(({ ref }) => !assetLock || !resolvePinnedAsset(ref, assetLock))
      .map(({ location }) => refuse("asset-lock-required", "Required managed Assets must be captured in an exact-version lock before release compilation.", JSON.stringify(location)));
  };
  return { project: assets.project, refusals: refusals() };
}

/**
 * Compile a validated, portable SiteProject snapshot into deterministic route
 * and linked-JSX manifests. All reads are completed from one detached in-memory
 * snapshot; no provider, runtime component, or platform API is imported.
 */
export async function compileSiteProject(
  project: SiteProject,
  options: CompileSiteProjectOptions,
): Promise<SiteProjectCompilation> {
  const { policy = "release", assetLock, componentCatalog } = options;
  if (assetLock && !validateAssetReferenceLock(assetLock)) return { status: "blocked", routes: [], diagnostics: [{ severity: "blocking", code: "asset-lock-invalid", message: "The exact-version Assets lock is invalid.", path: "$.assetLock" }] };
  const assets = resolveAssets(project, { policy, assetLock, componentCatalog });
  if (assets.refusals.length) return { status: "blocked", routes: [], diagnostics: assets.refusals };
  const adapters = createInMemorySiteProjectAdapters(assets.project);
  const snapshot = adapters.project;
  const active = snapshot.activeSitemap;
  const diagnostics: SiteCompilerDiagnostic[] = [];
  const indexedNodes = new Map<string, IndexedNode>();
  indexNodes(adapters.activeSitemap.document.root, active, indexedNodes);

  const mappingRefs = new Map<MappingRecord, SiteProjectRecordRef>();
  for (const item of adapters.mappings.catalog.list()) mappingRefs.set(item.record, item.ref);
  const preparedByRecord = new Map<MappingRecord, Promise<PreparedMapping>>();

  const mappingCompositionCatalog = {
    async resolve(ref: SiteProjectRecordRef) {
      const record = adapters.compositions.catalog.resolve(ref);
      return record ? { status: "resolved" as const, record } : { status: "not-found" as const };
    },
  };
  const mappingContentCatalog = {
    async resolveModel(ref: SiteProjectRecordRef) {
      const record = adapters.content.catalog.resolveModel(ref);
      return record ? { status: "resolved" as const, record } : { status: "not-found" as const };
    },
  };

  const prepareMapping = (mapping: MappingRecord): Promise<PreparedMapping> => {
    const cached = preparedByRecord.get(mapping);
    if (cached) return cached;
    const promise = (async () => {
      const ref = mappingRefs.get(mapping) ?? { providerId: "", recordId: mapping.id };
      const modelRef = mapping.document.contentModel;
      const model = adapters.content.catalog.resolveModel(modelRef);
      const entries = model ? adapters.content.catalog.listEntries(modelRef).map((item) => item.record) : [];
      const content: ContentPreparation = model
        ? {
            status: "resolved",
            model,
            snapshot: {
              model,
              entries,
              count: entries.length,
              diagnostics: [],
            },
          }
        : { status: "not-found" };
      const definition = await resolveMappingDefinition(
        mapping,
        { content: mappingContentCatalog, compositions: mappingCompositionCatalog },
        componentCatalog,
      );
      return { ref, mapping, definition, content };
    })();
    preparedByRecord.set(mapping, promise);
    return promise;
  };

  const owner = (ref: ContentEntryRef) => {
    const record = adapters.content.catalog.resolveEntry(ref);
    const model = adapters.content.catalog.resolveModel({ providerId: ref.providerId, recordId: ref.modelId });
    return record && model ? { record, model } : undefined;
  };
  // The editor can leave unfinished values out. Release always validates them.
  const unfinished = policy === "authoring-preview" && options.unfinishedEntries === true;
  const references = { resolveEntry: adapters.content.catalog.resolveEntry, includeDrafts: unfinished };
  const issueText = (rule: MappingRecord, item: { message: string; sourceFieldId?: string; fieldId?: string }) =>
    `Rule "${rule.id}" (${item.sourceFieldId ?? item.fieldId ?? rule.document.name}): ${item.message}`;

  const attachmentsByOwner = groupBy(snapshot.collectionAttachments, ({ composition }) => refKey(composition));
  const materializationSources = new Map<string, MaterializationSources>();
  /** Fills the lists of `document` in place: it belongs to the page being compiled. */
  const materializeCollectionAttachments = async (
    ownerRef: SiteProjectRecordRef,
    document: CompositionDocument,
    routeContext: { pathname: string; nodeId: string },
    { enclosing, links }: ListSurroundings,
    stack: readonly string[] = [],
    nodeBudget = MAX_MATERIALIZED_NODES,
  ): Promise<CompositionDocument | undefined> => {
    const ownerKey = refKey(ownerRef);
    if (stack.includes(ownerKey)) {
      diagnostics.push({ severity: "blocking", code: "attachment-cycle", message: `Collection attachment cycle: ${[...stack, ownerKey].join(" -> ")}.`, path: "$.collectionAttachments", ...routeContext });
      return undefined;
    }
    const sourceNodeCount = countNodes(document.root);
    if (sourceNodeCount > nodeBudget) {
      diagnostics.push({ severity: "blocking", code: "attachment-materialization-limit", message: `Collection attachment materialization exceeds the ${MAX_MATERIALIZED_NODES.toLocaleString("en-US")} component-node limit.`, path: "$.collectionAttachments", ...routeContext });
      return undefined;
    }
    const attachments = attachmentsByOwner.get(ownerKey) ?? [];
    const occupied = new Set<string>();
    const occupiedNodeIds = new Set(nodeIds(document.root));
    let total = sourceNodeCount;
    for (const attachment of attachments) {
      const attachmentPath = `$.collectionAttachments[?(@.id==${JSON.stringify(attachment.id)})]`;
      const slotKey = `${attachment.target.nodeId}\u0000${attachment.target.slotId}`;
      if (occupied.has(slotKey)) { diagnostics.push({ severity: "blocking", code: "attachment-slot-conflict", message: "Multiple collection attachments target the same named slot.", path: attachmentPath, ...routeContext }); return undefined; }
      occupied.add(slotKey);
      const targetNode = findCompositionNode(document.root, attachment.target.nodeId);
      const targetComponent = targetNode ? componentCatalog.get(targetNode.componentId) : undefined;
      const slot = targetComponent?.slots.find((candidate) => candidate.id === attachment.target.slotId);
      if (!targetNode || !slot) { diagnostics.push({ severity: "blocking", code: "attachment-target-invalid", message: "Collection attachment target node/named slot is unavailable.", path: attachmentPath, ...routeContext }); return undefined; }
      const mapping = adapters.mappings.catalog.resolve(attachment.mapping);
      if (!mapping) { diagnostics.push({ severity: "blocking", code: "attachment-mapping-not-found", message: "Collection attachment Mapping was not found.", path: attachmentPath, ...routeContext }); return undefined; }
      if (mapping.document.mode.kind !== "collection") { diagnostics.push({ severity: "blocking", code: "attachment-mapping-not-collection", message: "Collection attachment Mapping is not in collection mode.", path: attachmentPath, ...routeContext }); return undefined; }
      const prepared = await prepareMapping(mapping);
      if (prepared.definition.status !== "ready" || !prepared.definition.composition || prepared.content.status !== "resolved") { diagnostics.push({ severity: "blocking", code: "attachment-mapping-blocked", message: prepared.definition.diagnostics.map(item => issueText(mapping, item)).join(" ") || "Collection attachment Mapping definition could not be resolved.", path: attachmentPath, ...routeContext }); return undefined; }
      if (prepared.definition.composition.document.binding) { diagnostics.push({ severity: "blocking", code: "attachment-linked-source-unsupported", message: "Collection attachments require a detached Mapping Composition.", path: attachmentPath, ...routeContext }); return undefined; }
      const query = evaluateCollectionQuery({ model: prepared.content.model, providerId: mapping.document.contentModel.providerId, entries: prepared.content.snapshot.entries, enclosing, owner, unfinished, query: { ...mapping.document.mode.query, publication: policy === "authoring-preview" ? mapping.document.mode.query.publication : "published-only" } });
      for (const item of query.diagnostics) if (item.severity === "blocking") diagnostics.push({ severity: "blocking", code: `attachment-${item.code}`, message: issueText(mapping, item), path: attachmentPath, ...routeContext, ...(item.entryId ? { entry: { providerId: mapping.document.contentModel.providerId, recordId: item.entryId } } : {}) });
      if (query.status === "blocked") return undefined;
      const roots: CompositionNode[] = [];
      for (const entry of query.entries) {
        const remaining = nodeBudget - total;
        if (countNodes(prepared.definition.composition.document.root) > remaining) { diagnostics.push({ severity: "blocking", code: "attachment-materialization-limit", message: `Collection attachment materialization exceeds the ${MAX_MATERIALIZED_NODES.toLocaleString("en-US")} component-node limit.`, path: attachmentPath, ...routeContext }); return undefined; }
        const evaluation = evaluateResolvedMapping(prepared.definition, entry, { routeResolver: links, references, unfinished });
        if (evaluation.status !== "ready" || !evaluation.document) { diagnostics.push({ severity: "blocking", code: "attachment-entry-mapping-blocked", message: evaluation.entryDiagnostics.filter(item => item.severity === "blocking").map(item => issueText(mapping, item)).join(" "), path: attachmentPath, ...routeContext, entry: { providerId: mapping.document.contentModel.providerId, recordId: entry.id } }); return undefined; }
        // Most lists hold no list of their own, which leaves nothing to fill in.
        const nested = !attachmentsByOwner.has(refKey(mapping.document.composition)) ? evaluation.document : await materializeCollectionAttachments(mapping.document.composition, evaluation.document, routeContext, { enclosing: [{ providerId: mapping.document.contentModel.providerId, modelId: entry.modelId, recordId: entry.id }, ...enclosing], links }, [...stack, ownerKey], remaining);
        if (!nested) return undefined;
        const repeatedCount = countNodes(nested.root);
        if (repeatedCount > remaining) { diagnostics.push({ severity: "blocking", code: "attachment-materialization-limit", message: `Collection attachment materialization exceeds the ${MAX_MATERIALIZED_NODES.toLocaleString("en-US")} component-node limit.`, path: attachmentPath, ...routeContext }); return undefined; }
        const originalIds = nodeIds(nested.root);
        const repeatedIds = originalIds.map((id) => repeatedNodeId(attachment.id, entry.id, id));
        const repeatedIdSet = new Set(repeatedIds);
        if (repeatedIdSet.size !== repeatedIds.length || repeatedIds.some((id) => occupiedNodeIds.has(id))) { diagnostics.push({ severity: "blocking", code: "attachment-node-id-conflict", message: `Stable repeated node identity for Entry "${entry.id}" conflicts with an authored or generated node.`, path: attachmentPath, ...routeContext, entry: { providerId: mapping.document.contentModel.providerId, recordId: entry.id } }); return undefined; }
        for (const id of repeatedIds) occupiedNodeIds.add(id);
        const sources: MaterializationSources = materializationSources.get(routeContext.pathname) ?? { all: [], byRenderedNode: new Map() };
        for (const [at, originalNodeId] of originalIds.entries()) {
          const prior = sources.byRenderedNode.get(originalNodeId);
          const source: MaterializationSource = { renderedNodeId: repeatedIds[at]!, providerId: prior?.providerId ?? mapping.document.composition.providerId, recordId: prior?.recordId ?? mapping.document.composition.recordId, nodeId: prior?.nodeId ?? originalNodeId, attachmentId: prior?.attachmentId ?? attachment.id, entries: [{ providerId: mapping.document.contentModel.providerId, modelId: entry.modelId, recordId: entry.id }, ...(prior?.entries ?? [])] };
          sources.all.push(source);
          if (!sources.byRenderedNode.has(source.renderedNodeId)) sources.byRenderedNode.set(source.renderedNodeId, source);
        }
        materializationSources.set(routeContext.pathname, sources);
        renameRepeatedNodes(nested.root, attachment.id, entry.id);
        if (slot.accepts && nested.root.some((node) => !slot.accepts!.includes(node.componentId))) { diagnostics.push({ severity: "blocking", code: "attachment-slot-incompatible", message: `Mapped roots for Entry "${entry.id}" are not accepted by the target slot.`, path: attachmentPath, ...routeContext }); return undefined; }
        roots.push(...nested.root);
        total += repeatedCount;
      }
      const existing = targetNode.slots[attachment.target.slotId] ?? [];
      if (slot.cardinality === "single" && existing.length + roots.length > 1) { diagnostics.push({ severity: "blocking", code: "attachment-slot-cardinality", message: "Collection output exceeds the target slot's single cardinality.", path: attachmentPath, ...routeContext }); return undefined; }
      if (slot.max !== undefined && existing.length + roots.length > slot.max) { diagnostics.push({ severity: "blocking", code: "attachment-slot-cardinality", message: `Collection output exceeds the target slot's maximum of ${slot.max} ${slot.max === 1 ? "child" : "children"}.`, path: attachmentPath, ...routeContext }); return undefined; }
      targetNode.slots[attachment.target.slotId] = [...existing, ...roots];
    }
    return document;
  };

  /** A page's own composition, or the template around it, with its lists filled in and its files pinned. It fills `document` in place. */
  const finishedDocument = async (ref: SiteProjectRecordRef, document: CompositionDocument, { path, ...routeContext }: { path: string; pathname: string; nodeId: string }, around: ListSurroundings, nodeBudget?: number): Promise<CompositionDocument | undefined> => {
    const filled = await materializeCollectionAttachments(ref, document, routeContext, around, [], nodeBudget);
    if (!filled || (policy !== "release" && !assetLock)) return filled;
    const { document: pinned, index } = resolveCompositionAsset(filled, componentCatalog, { lock: assetLock });
    const unresolved = index.references.some((reference) => !assetLock || !resolvePinnedAsset(reference.ref, assetLock));
    if (policy === "release" && (!index.complete || unresolved || index.advisory.some(({ value }) => value && isImmutableAssetUrl(value)))) {
      diagnostics.push({ severity: "blocking", code: "asset-lock-required", message: "Materialized Assets is incomplete or absent from the exact-version lock.", path, ...routeContext });
      return undefined;
    }
    return pinned;
  };

  const expansion = await expandSitemapRoutes({
    policy,
    document: adapters.activeSitemap.document,
    catalog: {
      async resolveMapping(ref) {
        const record = adapters.mappings.catalog.resolve(ref);
        return record ? { status: "resolved", record } : { status: "not-found" };
      },
      async resolveDefinitionReadiness(mapping) {
        // A selected-entry page bypasses query evaluation, but it cannot turn
        // a list that requires an enclosing Entry into a standalone page.
        const { mode } = mapping.document;
        if (mode.kind === "collection") {
          const { fromEnclosing, conditions, excludeEnclosing } = mode.query;
          const fieldId = fromEnclosing?.fieldId ?? conditions.find(condition => condition.operator === "refers-to-enclosing")?.fieldId;
          if (fieldId || excludeEnclosing) return {
            status: "blocked",
            diagnostics: [{ code: "enclosing-entry-missing", message: issueText(mapping, { fieldId, message: "A list requiring an enclosing Entry cannot supply a Sitemap page." }) }],
          };
        }
        const prepared = await prepareMapping(mapping);
        return prepared.definition.status === "ready"
          ? { status: "ready" }
          : { status: "blocked", diagnostics: prepared.definition.diagnostics };
      },
      async resolveContentSnapshot(mapping) {
        return (await prepareMapping(mapping)).content;
      },
    },
  });

  const pagesByEntry = groupBy(expansion.routes, ({ selectedEntry }) => selectedEntry && entryRefKey(selectedEntry));
  const pagesByPath = groupBy(expansion.routes, ({ pathname }) => pathname);
  /** Of an Entry's several pages, a link takes the one under the same Entries as the page at `pathname`. */
  const routeProjectionResolver = (pathname?: string): MappingRouteProjectionResolver => ({
    resolve(ref) {
      const current = pathname === undefined ? undefined : pagesByPath.get(pathname)?.[0];
      const context = current ? [...current.ancestors, { nodeId: current.nodeId, selectedEntry: current.selectedEntry }] : [];
      const candidates = (pagesByEntry.get(entryRefKey(ref)) ?? []).filter((route) => route.ancestors.every((part) => {
        const existing = context.find((item) => item.nodeId === part.nodeId);
        return !existing || sameSitemapEntry(existing.selectedEntry, part.selectedEntry);
      }));
      if (!candidates.length) return { status: "unavailable" };
      if (candidates.length !== 1) return { status: "ambiguous" };
      return { status: "resolved", href: candidates[0]!.pathname };
    },
  });

  for (const item of expansion.diagnostics) {
    if (item.severity === "nonblocking") continue;
    const indexed = indexedNodes.get(item.nodeId);
    if (!indexed) continue;
    const source = indexed.node.source;
    const mapping = source.kind === "mapping" ? adapters.mappings.catalog.resolve(source.ref) : undefined;
    diagnostics.push(projectRouteDiagnostic(item, indexed, mapping?.document.contentModel.providerId));
  }

  // Preserve the precise Mapping diagnostics even when expansion cannot emit a route.
  for (const indexed of indexedNodes.values()) {
    if (indexed.node.source.kind !== "mapping") continue;
    const mapping = adapters.mappings.catalog.resolve(indexed.node.source.ref);
    if (!mapping) continue;
    const prepared = await prepareMapping(mapping);
    for (const item of prepared.definition.diagnostics) {
      diagnostics.push({
        severity: "blocking",
        code: `mapping-${item.code}`,
        message: issueText(mapping, item),
        path: `${mappingSelector(prepared.ref)}["document"]["bindings"]${item.bindingId ? `..[?(@.id==${JSON.stringify(item.bindingId)})]` : ""}`,
        pathname: indexed.pathname,
        nodeId: indexed.node.id,
      });
    }
  }

  const occupiedIdsByProvider = new Map<string, Set<string>>();
  for (const provider of snapshot.providers.compositions) occupiedIdsByProvider.set(provider.id, new Set(provider.records.map((record) => record.id)));
  const routes: SiteCompiledRoute[] = [];

  const wanted = (page: { readonly pathname: string }) => options.pathname === undefined || page.pathname === options.pathname;

  for (const expanded of expansion.routes) {
    if (!wanted(expanded)) continue;
    await options.pause?.();
    const indexed = indexedNodes.get(expanded.nodeId);
    if (!indexed) continue;
    const { node } = indexed;
    if (node.source.kind === "unassigned") {
      diagnostics.push({ severity: "blocking", code: "unassigned-page", message: "The Sitemap page has no assigned source.", path: indexed.path, pathname: expanded.pathname, nodeId: node.id });
      continue;
    }

    let source: SiteCompiledRoute["source"];
    let localRef: SiteProjectRecordRef;
    let localRecord: CompositionRecord | undefined;
    let localDocument: CompositionDocument | undefined;
    let selectedEntry = expanded.selectedEntry;
    const displayTitle = expanded.displayTitle;
    const links = routeProjectionResolver(expanded.pathname);

    if (node.source.kind === "composition") {
      source = { kind: "composition", ref: { ...node.source.ref } };
      localRef = { ...node.source.ref };
      localRecord = adapters.compositions.catalog.resolve(localRef);
      localDocument = localRecord ? cloneDocument(localRecord.document) : undefined;
      if (!localRecord) diagnostics.push({ severity: "blocking", code: "composition-not-found", message: "The assigned Composition was not found.", path: `${indexed.path}["source"]["ref"]`, pathname: expanded.pathname, nodeId: node.id });
    } else {
      source = { kind: "mapping", ref: { ...node.source.ref } };
      const mapping = adapters.mappings.catalog.resolve(node.source.ref);
      if (!mapping) continue;
      const prepared = await prepareMapping(mapping);
      const definition = prepared.definition;
      if (definition.status !== "ready" || !definition.composition || prepared.content.status !== "resolved") continue;
      localRef = { ...mapping.document.composition };
      localRecord = definition.composition;
      let entry: ContentEntryRecord | undefined;
      if (node.source.route.kind === "single") {
        if (prepared.content.snapshot.entries.length !== 1) {
          diagnostics.push({
            severity: "blocking",
            code: "single-entry-count",
            message: `Single route Mapping requires exactly one Entry; found ${prepared.content.snapshot.entries.length}.`,
            path: mappingSelector(prepared.ref),
            pathname: expanded.pathname,
            nodeId: node.id,
          });
          continue;
        }
        entry = prepared.content.snapshot.entries[0];
      } else {
        entry = prepared.content.snapshot.entries.find((candidate) => candidate.id === expanded.entryId);
      }
      if (!entry) {
        const missingEntry = expanded.entryId ? { providerId: mapping.document.contentModel.providerId, recordId: expanded.entryId } : undefined;
        diagnostics.push({ severity: "blocking", code: "entry-not-found", message: "The route Entry was not found in the prepared Content snapshot.", path: indexed.path, pathname: expanded.pathname, nodeId: node.id, ...(missingEntry ? { entry: missingEntry } : {}) });
        continue;
      }
      selectedEntry = { providerId: mapping.document.contentModel.providerId, modelId: entry.modelId, recordId: entry.id };
      const evaluation = evaluateResolvedMapping(definition, entry, { routeResolver: links, references, unfinished });
      for (const item of evaluation.entryDiagnostics.filter((candidate) => candidate.severity === "blocking")) {
        diagnostics.push({ severity: "blocking", code: `mapping-${item.code}`, message: issueText(mapping, item), path: entrySelector(selectedEntry), pathname: expanded.pathname, nodeId: node.id, entry: selectedEntry });
      }
      if (evaluation.status !== "ready" || !evaluation.document) continue;
      localDocument = evaluation.document;
    }

    if (!localRecord || !localDocument) continue;
    const at = { path: indexed.path, pathname: expanded.pathname, nodeId: node.id };
    localDocument = await finishedDocument(localRef!, localDocument, at, { enclosing: pageEntries({ ancestors: expanded.ancestors, selectedEntry }), links });
    if (!localDocument) continue;
    const providerId = localRef!.providerId;
    const cycle = bindingCycle(providerId, localRef!.recordId, { ...localRecord, document: localDocument }, (ref) => adapters.compositions.catalog.resolve(ref));
    if (cycle) {
      diagnostics.push({
        severity: "blocking",
        code: "template-binding-cycle",
        message: `Composition binding cycle: ${cycle.join(" -> ")}.`,
        path: `${compositionSelector(localRef!)}["document"]["binding"]`,
        pathname: expanded.pathname,
        nodeId: node.id,
        ...(selectedEntry ? { entry: selectedEntry } : {}),
      });
      continue;
    }

    const occupiedIds = occupiedIdsByProvider.get(providerId) ?? new Set<string>();
    occupiedIdsByProvider.set(providerId, occupiedIds);
    const routeRecordId = routeIdentity(snapshot, expanded, active, occupiedIds);
    const routeRecord: CompositionRecord = {
      ...localRecord,
      id: routeRecordId,
      document: { ...localDocument, id: routeRecordId },
    };
    const templates = dependencyClosure(providerId, routeRecord, (ref) => adapters.compositions.catalog.resolve(ref));
    const dependencies: CompositionRecord[] = [];
    for (const record of templates) {
      const ref = { providerId, recordId: record.id };
      if (!attachmentsByOwner.has(refKey(ref))) { dependencies.push(record); continue; }
      // Every page shares the template, so its lists know nothing of the page they are drawn on.
      const document = await finishedDocument(ref, cloneDocument(record.document), at, { enclosing: [], links: routeProjectionResolver() }, MAX_MATERIALIZED_NODES - countNodes(localDocument.root));
      if (document) dependencies.push({ ...record, document });
    }
    if (dependencies.length !== templates.length) continue;
    let resolution: GlobalTemplateResolutionOutcome | undefined;
    let linkedSource: SiteCompiledRoute["composition"]["linkedSource"];
    if (routeRecord.document.binding) {
      const direct = dependencies.find((record) => record.id === routeRecord.document.binding!.sourceRecordId);
      if (!direct) {
        diagnostics.push({ severity: "blocking", code: "template-source-not-found", message: "The linked Global template source was not found.", path: `${compositionSelector(localRef!)}["document"]["binding"]`, pathname: expanded.pathname, nodeId: node.id, ...(selectedEntry ? { entry: selectedEntry } : {}) });
        continue;
      }
      resolution = resolveGlobalTemplate({ consumer: routeRecord, source: direct, manifest: componentCatalog });
      if (resolution.status !== "resolved") {
        diagnostics.push({ severity: "blocking", code: `template-${resolution.status}`, message: resolutionMessage(resolution), path: `${compositionSelector(localRef!)}["document"]["binding"]`, pathname: expanded.pathname, nodeId: node.id, ...(selectedEntry ? { entry: selectedEntry } : {}) });
        continue;
      }
      const materialized = materializeGlobalTemplateView(routeRecord, resolution);
      if (materialized.status !== "resolved") {
        diagnostics.push({ severity: "blocking", code: "template-materialization-failed", message: "The linked Global template could not be materialized.", path: `${compositionSelector(localRef!)}["document"]["binding"]`, pathname: expanded.pathname, nodeId: node.id, ...(selectedEntry ? { entry: selectedEntry } : {}) });
        continue;
      }
      linkedSource = {
        ref: { providerId, recordId: direct.id },
        outlet: {
          id: resolution.outlet.id,
          label: resolution.outlet.label,
          target: { ...resolution.outlet.target },
        },
        document: materialized.sourceDocument,
      };
    }

    const resolutions = resolution ? new Map([[routeRecordId, resolution]]) : undefined;
    const batch = planLinkedJsxModules({
      allowUnresolvedAssetDownloads: policy === "authoring-preview",
      checkOnly: options.withoutSource,
      manifest: componentCatalog,
      records: [...dependencies, routeRecord],
      ...(resolutions ? { resolutions } : {}),
      moduleSpecifier: (recordId) => moduleSpecifier(providerId, routeRecordId, recordId),
    });
    const blocked = batch.records.find((plan) => plan.status === "blocked");
    if (blocked?.status === "blocked") {
      const code = blocked.diagnostic.kind === "dependency" ? blocked.diagnostic.code : "jsx-generation-failed";
      diagnostics.push({ severity: "blocking", code, message: `JSX module generation failed for Composition "${blocked.recordId}".`, path: compositionSelector(blocked.recordId === routeRecordId ? localRef! : { providerId, recordId: blocked.recordId }), pathname: expanded.pathname, nodeId: node.id, ...(selectedEntry ? { entry: selectedEntry } : {}) });
      continue;
    }
    const modules = options.withoutSource ? [] : batch.records.filter((plan) => plan.status === "generated").map(asModule).sort(compareModules);
    routes.push({
      ...(materializationSources.has(expanded.pathname) ? { materializationSources: materializationSources.get(expanded.pathname)!.all } : {}),
      pathname: expanded.pathname,
      displayTitle,
      ancestors: expanded.ancestors,
      sitemapNode: { id: node.id, path: indexed.path },
      source,
      ...(selectedEntry ? { selectedEntry } : {}),
      composition: {
        local: localRef!,
        routeRecordId,
        document: localDocument,
        ...(linkedSource ? { linkedSource } : {}),
      },
      modules,
    });
  }

  routes.sort(compareRoutes);
  const modulesBySpecifier = new Map<string, SiteCompiledModule>();
  for (const route of routes) {
    for (const module of route.modules) {
      const previous = modulesBySpecifier.get(module.moduleSpecifier);
      if (!previous) modulesBySpecifier.set(module.moduleSpecifier, module);
      else if (previous.code !== module.code || previous.kind !== module.kind || previous.recordId !== module.recordId) {
        diagnostics.push({
          severity: "blocking",
          code: "module-plan-conflict",
          message: `Module specifier ${JSON.stringify(module.moduleSpecifier)} was planned with different code.`,
          path: compositionSelector(route.composition.local),
          pathname: route.pathname,
          nodeId: route.sitemapNode.id,
          ...(route.selectedEntry ? { entry: route.selectedEntry } : {}),
        });
      }
    }
  }
  diagnostics.sort(compareDiagnostics);
  const made = new Set(routes.map(({ sitemapNode, pathname }) => `${sitemapNode.id}\u0000${pathname}`));
  const navigation = resolveSitemapNavigation(adapters.activeSitemap.document.navigation, expansion.routes.filter((page) => !wanted(page) || made.has(`${page.nodeId}\u0000${page.pathname}`)));
  for (const item of navigation.diagnostics) diagnostics.push({ severity: "blocking", code: item.code, message: item.message, path: `${selector("sitemaps", active.providerId, "records", active.recordId)}["document"]["navigation"][${JSON.stringify(item.menu)}][?(@.id==${JSON.stringify(item.itemId)})]` });
  diagnostics.sort(compareDiagnostics);
  if (diagnostics.length > 0) return { status: "blocked", routes, diagnostics };
  return {
    status: "ready",
    build: {
      projectId: snapshot.id,
      navigation,
      activeSitemap: { ...active },
      routes,
      modules: [...modulesBySpecifier.values()].sort(compareModules),
    },
    diagnostics: [],
  };
}
