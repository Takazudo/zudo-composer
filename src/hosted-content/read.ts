// The published Content read API that a source-authority site's code templates and static build read. Portable:
// no Node built-ins and no storage choice. It serves only the activated baseline, never working drafts, so a build
// reads exactly what a human published. Every response carries the baseline identity and the approved-asset
// identity, plus an ETag, so a build can pin both and cache safely.
//
// Routes (GET or HEAD), under PUBLISHED_CONTENT_PREFIX:
//   /site                                   identity, projected routes and the host's render data
//   /models                                 published model definitions
//   /entries?providerId=&modelId=           published Entries of one model
//   /entries/<providerId>/<modelId>/<id>    one published Entry
//   /assets                                 managed assets: exact approved versions the published Content uses

import { buildContentGraphIndex } from "../content/library/graph";
import { canonicalSerialize } from "./canonical";
import { HostedContentError } from "./types";
import type { ContentEntryRef, HostedAsset, HostedHead, HostedIdentities, HostedProvider, JsonValue } from "./types";

export const PUBLISHED_CONTENT_PREFIX = "/api/content/v1";
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;

export interface PublishedRoute { routeId: string; path: string; entries: string[] }
export interface PublishedAssetUse { entry: ContentEntryRef; fieldId: string; path: (string | number)[]; use: string }
/** One approved asset version and every place published Content uses it. */
export interface PublishedAsset extends HostedAsset { uses: PublishedAssetUse[] }
export interface PublishedIdentity {
  siteId: string;
  baseline: HostedIdentities["baseline"];
  integrationFence: number;
  /** Digest of the approved asset versions; it changes when the host approves another version. */
  assetsDigest: string;
}
export interface PublishedSite extends PublishedIdentity {
  definition: string;
  providers: HostedProvider[];
  assets: PublishedAsset[];
  renderData: JsonValue;
  routes: PublishedRoute[];
}
export interface PublishedContentReaderOptions {
  siteId: string;
  head(): Promise<HostedHead>;
  /** The approved asset versions, the same list as the service's `policy.assets`. */
  assets: readonly HostedAsset[];
  /** The host's projection, the same one its static build and preview use. It sees only the managed assets. */
  project(providers: HostedProvider[], assets: PublishedAsset[]): JsonValue | Promise<JsonValue>;
  /** The pages the host renders from that projection. */
  routes(renderData: JsonValue): PublishedRoute[];
  /** Hex digest, e.g. SHA-256 through Web Crypto. */
  digest(text: string): Promise<string>;
}
export interface PublishedContentRequest { method: string; path: string; searchParams: URLSearchParams; ifNoneMatch?: string | null }
export interface PublishedContentResult { status: number; body: JsonValue | null; etag?: string }
export interface PublishedContentReader {
  published(): Promise<PublishedSite>;
  handle(request: PublishedContentRequest): Promise<PublishedContentResult>;
}

const copy = <T>(value: T): T => structuredClone(value);
const assetKey = (asset: { providerId: string; assetId: string }) => `${asset.providerId}\u0000${asset.assetId}`;

/** Published Entries only: drafts and anything not yet published never reach the read API. */
function publishedProviders(providers: HostedProvider[]): HostedProvider[] {
  return copy(providers.map(provider => ({ ...provider, entries: provider.entries.filter(entry => entry.lifecycle === "published") })));
}

/** The approved versions that published Content uses. A use without an approved version is a host misconfiguration. */
export function managedAssets(providers: HostedProvider[], approved: readonly HostedAsset[]): PublishedAsset[] {
  const byKey = new Map<string, HostedAsset>();
  for (const asset of approved) {
    if (byKey.has(assetKey(asset))) throw new HostedContentError("configuration-required", `Asset ${asset.assetId} has more than one approved version.`);
    byKey.set(assetKey(asset), asset);
  }
  const graph = buildContentGraphIndex(providers.map(provider => ({ ...provider, mutationToken: 0 })));
  const used = new Map<string, PublishedAsset>();
  for (const { location, use } of graph.assetUses) {
    const asset = byKey.get(assetKey(use.asset));
    if (!asset) throw new HostedContentError("configuration-required", `Published Content uses asset ${use.asset.assetId}, which has no approved version.`);
    // A use that names an exact version must name the approved one; a build never substitutes another version.
    if (use.asset.versionId !== undefined && use.asset.versionId !== asset.versionId) throw new HostedContentError("configuration-required", `Published Content uses version ${use.asset.versionId} of asset ${use.asset.assetId}, not the approved ${asset.versionId}.`);
    const row = used.get(assetKey(asset)) ?? { ...copy(asset), uses: [] };
    row.uses.push({ entry: copy(location.entry), fieldId: location.fieldId, path: [...location.path], use: use.kind });
    used.set(assetKey(asset), row);
  }
  return [...used.values()].sort((a, b) => assetKey(a) < assetKey(b) ? -1 : 1);
}

export function createPublishedContentReader(options: PublishedContentReaderOptions): PublishedContentReader {
  const approved = copy([...options.assets]);
  let assetsDigest: Promise<string> | undefined;
  async function published(): Promise<PublishedSite> {
    const current = await options.head();
    const { baseline, integrationFence, definition } = current.state;
    const providers = publishedProviders(current.baselineProviders);
    const assets = managedAssets(providers, approved);
    const renderData = copy(await options.project(copy(providers), copy(assets)));
    assetsDigest ??= options.digest(canonicalSerialize(approved as unknown as JsonValue));
    return { siteId: options.siteId, baseline: copy(baseline), integrationFence, assetsDigest: await assetsDigest, definition, providers, assets, renderData, routes: copy(options.routes(renderData)) };
  }
  const tag = (site: PublishedSite) => `"${site.baseline.contentDigest}.${site.baseline.gitSha.slice(0, 12)}.${site.integrationFence}.${site.assetsDigest.slice(0, 12)}"`;
  const entryRow = (providerId: string, entry: HostedProvider["entries"][number]) => ({ entry: { providerId, modelId: entry.modelId, recordId: entry.id }, lifecycle: entry.lifecycle, updatedAt: entry.updatedAt, values: entry.values });

  async function handle({ method, path, searchParams, ifNoneMatch }: PublishedContentRequest): Promise<PublishedContentResult> {
    if (method !== "GET" && method !== "HEAD") return { status: 405, body: { code: "invalid-request", message: "Read only" } };
    if (path !== PUBLISHED_CONTENT_PREFIX && !path.startsWith(`${PUBLISHED_CONTENT_PREFIX}/`)) return { status: 404, body: { code: "not-found", message: "Not found" } };
    let site: PublishedSite;
    try {
      site = await published();
    } catch (error) {
      if (error instanceof HostedContentError) return { status: 503, body: { code: error.code, message: error.message } };
      throw error;
    }
    const etag = tag(site);
    const identity = { siteId: site.siteId, baseline: site.baseline, integrationFence: site.integrationFence, assetsDigest: site.assetsDigest };
    const ok = (body: Record<string, unknown>): PublishedContentResult => ifNoneMatch === etag ? { status: 304, body: null, etag } : { status: 200, body: { ...identity, ...body } as unknown as JsonValue, etag };
    const rest = path.slice(PUBLISHED_CONTENT_PREFIX.length);
    if (rest === "/site") return ok({ definition: site.definition, routes: site.routes, renderData: site.renderData });
    if (rest === "/models") return ok({ items: site.providers.flatMap(provider => provider.models.map(model => ({ providerId: provider.providerId, modelId: model.id, document: model.document }))) });
    if (rest === "/assets") return ok({ items: site.assets });
    if (rest === "/entries") {
      const providerId = searchParams.get("providerId") ?? "", modelId = searchParams.get("modelId") ?? "";
      if (!SEGMENT.test(providerId) || !SEGMENT.test(modelId)) return { status: 400, body: { code: "invalid-request", message: "providerId and modelId are required" } };
      const provider = site.providers.find(item => item.providerId === providerId);
      return ok({ items: (provider?.entries ?? []).filter(entry => entry.modelId === modelId).map(entry => entryRow(providerId, entry)) });
    }
    const parts = rest.split("/").slice(1);
    if (parts[0] === "entries" && parts.length === 4 && parts.slice(1).every(part => SEGMENT.test(part))) {
      const [, providerId, modelId, recordId] = parts as [string, string, string, string];
      const entry = site.providers.find(item => item.providerId === providerId)?.entries.find(item => item.modelId === modelId && item.id === recordId);
      if (!entry) return { status: 404, body: { code: "not-found", message: "No published Entry" } };
      return ok(entryRow(providerId, entry));
    }
    return { status: 404, body: { code: "not-found", message: "Not found" } };
  }
  return { published, handle };
}

/** Web `Request` → `Response` for a host route. Authorization is the caller's job and comes first. */
export async function respondPublishedContent(reader: PublishedContentReader, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const result = await reader.handle({ method: request.method, path: url.pathname, searchParams: url.searchParams, ifNoneMatch: request.headers.get("if-none-match") });
  const headers: Record<string, string> = { "x-content-type-options": "nosniff", "cache-control": "private, max-age=0, must-revalidate" };
  if (result.etag) headers.etag = result.etag;
  if (result.body !== null) headers["content-type"] = "application/json; charset=utf-8";
  return new Response(result.body === null || request.method === "HEAD" ? null : JSON.stringify(result.body), { status: result.status, headers });
}

export interface PublishedContentClientOptions {
  /** Origin of the read API, e.g. `https://content.example`; the prefix is added here. */
  baseUrl: string;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  /**
   * The baseline the build is pinned to. Every response must carry exactly this identity; without it the client pins
   * the first response it sees, so one build never mixes two baselines.
   */
  expect?: { baseline: HostedIdentities["baseline"]; assetsDigest?: string };
}
export interface PublishedEntryRow { entry: ContentEntryRef; lifecycle: string; updatedAt: string; values: Record<string, JsonValue> }

/** A build-time client. It refuses any response from another baseline with `baseline-conflict`. */
export function createPublishedContentClient(options: PublishedContentClientOptions) {
  const request = options.fetch ?? fetch;
  let pinned: PublishedContentClientOptions["expect"] = options.expect ? copy(options.expect) : undefined;
  async function get<T>(path: string): Promise<T & PublishedIdentity> {
    const response = await request(`${options.baseUrl.replace(/\/+$/, "")}${PUBLISHED_CONTENT_PREFIX}${path}`, { headers: { accept: "application/json", ...options.headers } });
    const body = await response.json().catch(() => null) as (T & PublishedIdentity & { code?: string; message?: string }) | null;
    if (!response.ok || !body) throw new HostedContentError(response.status === 404 ? "not-found" : "unavailable", body?.message ?? `Read API answered ${response.status}.`);
    const seen = { baseline: { gitSha: body.baseline?.gitSha, contentDigest: body.baseline?.contentDigest }, assetsDigest: body.assetsDigest };
    if (!pinned) pinned = seen;
    if (seen.baseline.gitSha !== pinned.baseline.gitSha || seen.baseline.contentDigest !== pinned.baseline.contentDigest) throw new HostedContentError("baseline-conflict", `The read API serves baseline ${seen.baseline.gitSha?.slice(0, 12)}, not the pinned ${pinned.baseline.gitSha.slice(0, 12)}.`);
    if (pinned.assetsDigest !== undefined && seen.assetsDigest !== pinned.assetsDigest) throw new HostedContentError("baseline-conflict", "The approved asset versions changed during the build.");
    pinned.assetsDigest ??= seen.assetsDigest;
    return body;
  }
  const segment = (value: string) => { if (!SEGMENT.test(value)) throw new HostedContentError("invalid-request", `Malformed segment ${value}.`); return value; };
  return {
    pinned: () => pinned && copy(pinned),
    site: () => get<{ definition: string; routes: PublishedRoute[]; renderData: JsonValue }>("/site"),
    models: () => get<{ items: { providerId: string; modelId: string; document: unknown }[] }>("/models"),
    entries: (providerId: string, modelId: string) => get<{ items: PublishedEntryRow[] }>(`/entries?${new URLSearchParams({ providerId: segment(providerId), modelId: segment(modelId) })}`),
    entry: (ref: ContentEntryRef) => get<PublishedEntryRow>(`/entries/${segment(ref.providerId)}/${segment(ref.modelId)}/${segment(ref.recordId)}`),
    assets: () => get<{ items: PublishedAsset[] }>("/assets"),
  };
}

