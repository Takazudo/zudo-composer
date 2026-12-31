// The hosted authoring server: the HTTP surface the Composer app uses in hosted mode, for a portable Worker.
// The host owns sign-in and membership (`authorize`), the page renderer (`pages`) and the hosted Content store the
// workspace publishes to (`publish`). This module owns the workspace records, their per-domain compare-and-swap, upload
// bytes and the reviewed publish. Portable: no Node, filesystem or credentials.
import { adminPageResponse, type AdminPageService } from "../shared/admin-page-access";
import { parseAdminPages, type AdminPageConfig } from "../shared/admin-pages";
import { applyComposerPublish, planComposerPublish, type ComposerPublishSource } from "../hosted-content/sync";
import { isHostedContentError, type HostedStorage } from "../hosted-content/types";
import type { D1DatabaseLike } from "../hosted-content/d1";
import { FILE_PROVIDER_OPERATION_HEADER } from "../shared/file-provider/protocol";
import type { RecordEnvelope } from "../shared/node-fs/record-transaction";
import { hostedPageRequest, type HostedSitePages } from "./pages";
import { applyWorkspaceStructure, type HostedWorkspaceStructure } from "./structure";
import { TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import { markWorkspaceEntriesPublished, promoteNewDrafts, workspaceContent } from "./publish";
import { authoringRecordTransactions, handleHostedProviderRequest, hostedProviderAction, type HostedProviderRequest } from "./providers";
import { WORKSPACE_CONTENT_PROVIDER_ID } from "./content-records";
import { HOSTED_ASSET_HEADERS, HostedAssetStore, handleHostedAssetRequest, hostedAssetAction, type R2BucketLike } from "./assets";
import { HostedAuthoringError, createD1HostedAuthoringStore, recordDigest, type AuthoringSeed, type HostedAuthoringStore } from "./store";

export type HostedAuthoringAction = "read" | "write" | "publish";
export interface HostedAuthoringPublishOptions {
  /** The hosted Content store, or a function that opens it when a publish request arrives. */
  storage: HostedStorage | (() => Promise<HostedStorage>);
  /** Builds what to publish from the workspace's current records, e.g. with `hostedProvidersFromContentRecords`. */
  source(read: (domain: string) => Promise<readonly RecordEnvelope[]>): Promise<ComposerPublishSource>;
  digest(value: string): Promise<string>;
  createId(): string;
  now(): string;
  /** Host validation of the complete content; throw to refuse. */
  validate?(providers: ComposerPublishSource["providers"]): void | Promise<void>;
  /** See `ComposerPublishOptions.supersedeStoreDrafts`: for a store whose own editor is gone. */
  supersedeStoreDrafts?: boolean;
}
export interface HostedAuthoringServerOptions {
  db: D1DatabaseLike;
  /** The same declarations used for the editor build and a per-request host authority. */
  adminPages?: { pages: readonly AdminPageConfig[]; service: AdminPageService };
  /** Path prefix the routes answer under, for example `/projects/pinsel/api/authoring`. */
  basePath: string;
  /** Default: content, mapping, sitemap and assets. */
  domains?: readonly string[];
  /** The workspace's first records, written once when the database is empty. */
  seed(): Promise<AuthoringSeed> | AuthoringSeed;
  /**
   * The code-defined Content structure, applied to the workspace once per server instance after the seed: new and
   * changed models, dropped fields and named Entries the workspace lacks arrive; values and drafts stay. Without it a
   * workspace keeps the structure it was seeded with.
   */
  structure?(): Promise<HostedWorkspaceStructure> | HostedWorkspaceStructure;
  /** Signed-in member check: return the actor, or a Response (401/403) to send as is. */
  authorize(request: Request, action: HostedAuthoringAction): Promise<{ actorId: string } | Response>;
  /**
   * Upload bytes. With it the app's Assets library is served at `<basePath>/providers/assets` (the dev server's asset
   * protocol) and the uploaded bytes at `/uploaded-assets/…` (see `HostedAuthoringServer.serveAsset`); without it both
   * answer 404.
   */
  bucket?: R2BucketLike;
  /**
   * Draws one page for the editor's preview (`POST <basePath>/pages`), usually `createHostedSitePages(...)`. Without it
   * that route answers 404 and the editor shows no page preview.
   */
  pages?: HostedSitePages;
  publish?: HostedAuthoringPublishOptions;
  /**
   * Serves the app's own Content, Mapping and Sitemap providers at `<basePath>/providers/<domain>`, speaking the dev
   * server's file-provider protocol over the workspace records. Without it those routes answer 404.
   */
  providers?: Pick<HostedProviderRequest, "workspaceId" | "readPublished" | "sourceProject" | "createLimits" | "validateContentField" | "maxBodyBytes">;
  /** Largest JSON request body. Default 16 MiB. */
  maxBodyBytes?: number;
}
export interface HostedAuthoringServer {
  readonly store: HostedAuthoringStore;
  /** Answers a request under `basePath`, or null for any other path. */
  handle(request: Request): Promise<Response | null>;
  /**
   * Answers a `GET /uploaded-assets/…` request from a signed-in member (an exact version, or an Entry's `asset-<id>`
   * address redirecting to its current version), or null for any other path or without a bucket. Mount it at the
   * origin root: the editor and the preview address uploads there, as they do in local dev.
   */
  serveAsset(request: Request): Promise<Response | null>;
}

export const HOSTED_AUTHORING_DOMAINS: readonly string[] = ["content", "mapping", "sitemap", "assets"];
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) => json(status, { code, message, ...extra });

export function createHostedAuthoringServer(options: HostedAuthoringServerOptions): HostedAuthoringServer {
  const base = `/${options.basePath.replace(/^\/+|\/+$/g, "")}`;
  const adminPages = parseAdminPages(options.adminPages?.pages);
  const store = createD1HostedAuthoringStore(options.db, { domains: options.domains ?? HOSTED_AUTHORING_DOMAINS });
  const maxBody = options.maxBodyBytes ?? 16 * 1024 * 1024;
  let ready: Promise<unknown> | null = null;
  const initialized = () => (ready ??= (async () => {
    await store.initialize(options.seed);
    if (options.structure) await applyWorkspaceStructure(await TransactionalContentStore.fromRecords(authoringRecordTransactions(store, "content")), await options.structure());
  })().catch(error => { ready = null; throw error; }));
  const read = async (domain: string) => (await store.snapshot(domain)).records;
  const assets = options.bucket ? new HostedAssetStore({ store, bucket: options.bucket }) : null;

  async function body(request: Request, limit: number): Promise<Uint8Array> {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > limit) throw new HostedAuthoringError("invalid", `The request is larger than ${limit} bytes.`);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > limit) throw new HostedAuthoringError("invalid", `The request is larger than ${limit} bytes.`);
    return bytes;
  }
  async function jsonBody<T>(request: Request): Promise<T> {
    // A JSON content type cannot be sent by a cross-site form, so it doubles as the CSRF check for cookie sessions.
    if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) throw new HostedAuthoringError("invalid", "Send JSON with Content-Type: application/json.");
    try { return JSON.parse(new TextDecoder().decode(await body(request, maxBody))) as T; } catch (error) {
      if (error instanceof HostedAuthoringError) throw error;
      throw new HostedAuthoringError("invalid", "The request body is not valid JSON.");
    }
  }
  function failure(error: unknown): Response {
    if (error instanceof HostedAuthoringError) {
      const status = { conflict: 409, invalid: 400, "not-found": 404, incompatible: 503, failed: 503, "unsupported-capability": 422 }[error.code];
      return refuse(status, error.code, error.message);
    }
    if (isHostedContentError(error)) {
      const status = error.code === "baseline-conflict" || error.code === "revision-conflict" || error.code === "publication-busy" ? 409 : error.code === "forbidden" ? 403 : 422;
      return refuse(status, error.code, error.message, error.diagnostics ? { diagnostics: error.diagnostics } : {});
    }
    throw error;
  }
  async function route(request: Request, path: string[]): Promise<Response> {
    const method = request.method;
    const custom = path.length === 1 && path[0] === "admin-pages";
    const assetRoute = path[0] === "providers" && path[1] === "assets" && path.length === 2;
    const provider = !assetRoute && path[0] === "providers" && options.providers && path.length === 2;
    // A provider operation that is not offered is refused by the provider handler after the session check, as a read.
    const action: HostedAuthoringAction = custom && adminPages.length > 0 ? "read" : assetRoute ? hostedAssetAction(request.headers.get(HOSTED_ASSET_HEADERS.operation))
      : provider ? hostedProviderAction(path[1]!, request.headers.get(FILE_PROVIDER_OPERATION_HEADER)) ?? "read"
      : path[0] === "publish" && path[1] === "apply" ? "publish" : method === "GET" || method === "HEAD" || (path[0] === "publish" && path[1] === "plan") || (path[0] === "pages" && path.length === 1) ? "read" : "write";
    const actor = await options.authorize(request, action);
    if (actor instanceof Response) return actor;
    if (!actor || typeof actor.actorId !== "string" || !actor.actorId) return refuse(403, "forbidden", "This account cannot use the authoring workspace.");
    if (custom) {
      if (!adminPages.length) return refuse(404, "not-found", "This workspace has no admin pages.");
      if (method !== "POST") return refuse(405, "invalid", "Send a page request with POST.");
      const result = await adminPageResponse(adminPages, options.adminPages?.service, request, await jsonBody(request), actor.actorId);
      return json(result.status, result.body);
    }
    await initialized();
    const [area, name, verb, ...rest] = path;
    if (assetRoute) return assets ? handleHostedAssetRequest(assets, request) : refuse(404, "not-found", "This workspace has no upload storage.");
    if (provider && options.providers) return handleHostedProviderRequest({ ...options.providers, domain: name!, request, actorId: actor.actorId, store });
    if (area === "domains" && name && !rest.length) {
      if (method === "GET" && verb === undefined) return json(200, await store.snapshot(name));
      if (method === "GET" && verb === "head") return json(200, await store.head(name));
      if (method === "POST" && verb === "commit") return json(200, await store.commit(name, await jsonBody(request)));
    }
    if (area === "pages" && method === "POST" && !name && options.pages) {
      const page = hostedPageRequest(await jsonBody(request));
      return json(200, { html: await options.pages({ ...page, read }) });
    }
    if (area === "published-content" && method === "GET" && !name && options.providers) {
      const published = options.providers.readPublished ? await options.providers.readPublished() : null;
      if (!published) return json(200, { content: null });
      const { release, entries } = published;
      // Every open editor asks this again and again, so the Entries travel only when they are not the ones it has.
      return json(200, new URL(request.url).searchParams.get("known") === release ? { release } : { release, content: [{ id: WORKSPACE_CONTENT_PROVIDER_ID, entries }] });
    }
    if (area === "publish" && options.publish && method === "GET" && name === "access" && !verb) {
      // Members may plan; whether this one may apply is the host's `publish` check.
      return json(200, { canPublish: !((await options.authorize(request, "publish")) instanceof Response) });
    }
    if (area === "publish" && options.publish && method === "POST" && !verb) {
      const publish = options.publish;
      const storage = typeof publish.storage === "function" ? await publish.storage() : publish.storage;
      const content = await workspaceContent(store);
      const { source, promoted } = promoteNewDrafts(await publish.source(read), await storage.readHead());
      const common = { storage, digest: publish.digest, ...(publish.validate ? { validate: publish.validate } : {}), ...(publish.supersedeStoreDrafts ? { supersedeStoreDrafts: true } : {}) };
      if (name === "plan") return json(200, await planComposerPublish(source, common));
      if (name === "apply") {
        const { digest } = await jsonBody<{ digest?: unknown }>(request);
        if (typeof digest !== "string" || !digest) return refuse(400, "invalid", "Applying needs the digest of the reviewed plan.");
        const result = await applyComposerPublish(source, digest, { ...common, createId: publish.createId, now: publish.now, actorId: actor.actorId });
        if (result.status === "applied") await markWorkspaceEntriesPublished(content, promoted);
        return json(200, result);
      }
    }
    return refuse(404, "not-found", "No authoring route here.");
  }
  return {
    store,
    async handle(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname !== base && !pathname.startsWith(`${base}/`)) return null;
      const path = pathname.slice(base.length).split("/").filter(Boolean);
      try { return await route(request, path); } catch (error) { return failure(error); }
    },
    async serveAsset(request) {
      const pathname = new URL(request.url).pathname;
      if (!assets || !pathname.startsWith("/uploaded-assets/")) return null;
      if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "invalid", "Uploads are read with GET.");
      try {
        const actor = await options.authorize(request, "read");
        if (actor instanceof Response) return actor;
        await initialized();
        return await assets.serve(pathname) ?? refuse(404, "not-found", "No upload at this address.");
      } catch (error) { return failure(error); }
    },
  };
}
export { recordDigest };
export { HOSTED_ASSET_HEADERS, HostedAssetStore, handleHostedAssetRequest, hostedAssetAction, hostedAssetObjectKey, type HostedAssetStoreOptions, type R2BucketLike } from "./assets";
export { HOSTED_PROVIDER_DOMAINS, HOSTED_PROVIDER_WRITES, authoringRecordTransactions, hostedProviderAction, type HostedProviderDomain } from "./providers";
export { AUTHORING_MAX_RECORD_BYTES, AUTHORING_SCHEMA_VERSION, AUTHORING_TABLE_DEFINITIONS, HostedAuthoringError, createD1HostedAuthoringStore, type AuthoringCommit, type AuthoringHead, type AuthoringSeed, type HostedAuthoringStore } from "./store";
export { WORKSPACE_CONTENT_PROVIDER_ID, contentRecordsFromHostedProvider, contentRecordsFromSeed, hostedProviderFromContentRecords } from "./content-records";
export { createHostedSitePages, hostedPageRequest, type HostedPageIdentity, type HostedPageRenderer, type HostedPageRequest, type HostedSitePages, type HostedSitePagesOptions } from "./pages";
export { applyWorkspaceStructure, type HostedWorkspaceStructure, type StructureOutcome } from "./structure";
export { existingAuthoringWorkspace, type AuthoringGrant, type AuthoringOptions } from "./mcp-access";
export { AUTHORING_LEDGER_SCHEMA, createD1AuthoringLedger } from "./mcp-ledger";
export { createHostedAuthoringMcpHandler, createHostedAuthoringMcpSession } from "./mcp";
export { createHostedAuthoringReviewHandler, type AuthoringReviewOptions } from "./mcp-review";
