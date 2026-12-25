// The editor's page preview in hosted mode: one page of the site drawn by the host's own renderer from the workspace's
// saved Content, with the Entries the member has not saved yet laid over it. The same contract as the local editor's
// `page-document` read, so the app's preview works unchanged. Portable: no Node, filesystem or credentials.
import type { AssetVersionPin } from "../assets/model";
import { createComponentCatalog } from "../composer/model/types";
import { validateContentEntryRecord, type ContentEntryRecord, type ContentEntryRef } from "../content/model";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { compileSiteProject } from "../site-project/compiler";
import type { SiteCompiledRoute } from "../site-project/compiler/types";
import type { SiteProject } from "../site-project/model/types";
import { renderedRoute, type RenderedTarget } from "../site-project/rendered/targets";
import type { RecordEnvelope } from "../shared/node-fs/record-transaction";
import { hostedProviderFromContentRecords, WORKSPACE_CONTENT_PROVIDER_ID } from "./content-records";
import { HostedAuthoringError } from "./store";

/** What the app sends for one page: the route and the Entries that differ from the saved ones. */
export interface HostedPageRequest {
  pathname: string;
  /** Entries as the page should read them, including any that were never saved. */
  entries: readonly { providerId: string; record: ContentEntryRecord }[];
  /** Saved Entries the page should do without. */
  without: readonly ContentEntryRef[];
}

export interface HostedPageIdentity {
  workspaceId: string;
  revision: string;
  pathname: string;
  packId: string;
  packVersion: string;
  rendererId: string;
  rendererVersion: string;
  rendererDigest: string;
}

/** The host's document renderer (the module a host document names), as the local editor calls it. */
export interface HostedPageRenderer {
  renderDocument(input: {
    purpose?: "preview" | "visitor";
    assetPins?: readonly AssetVersionPin[];
    route: SiteCompiledRoute;
    project?: SiteProject;
    identity: HostedPageIdentity;
    targets: readonly RenderedTarget[];
  }): string | Promise<string>;
}

export interface HostedSitePagesOptions {
  /** The site's structure: the project the editor was built with. Its Content is replaced by the workspace's. */
  project: SiteProject;
  manifest: ComponentPackManifest;
  renderer: HostedPageRenderer;
  /** Names the renderer and pack in each page's identity; `workspaceId` is the server's `providers.workspaceId`. */
  identity: Omit<HostedPageIdentity, "revision" | "pathname">;
  /** The host document's `capabilities.preview === "overlay"`: the renderer can draw Entries that are not saved. */
  overlay?: boolean;
}

export type HostedSitePages = (input: HostedPageRequest & { read(domain: string): Promise<readonly RecordEnvelope[]> }) => Promise<string | null>;

const LIMIT = 5000;
const isName = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256;

/** Checks the request body of `POST <basePath>/pages`. */
export function hostedPageRequest(value: unknown): HostedPageRequest {
  const invalid = (message: string): never => { throw new HostedAuthoringError("invalid", message); };
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("A page request is a JSON object.");
  const { pathname, entries, without, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) invalid(`A page request has no field ${Object.keys(rest)[0]}.`);
  if (typeof pathname !== "string" || !pathname.startsWith("/") || pathname.length > 8192) invalid("A page request names one site path starting with /.");
  if (!Array.isArray(entries) || entries.length > LIMIT || !Array.isArray(without) || without.length > LIMIT) return invalid("A page request lists its changed and left-out Entries.");
  for (const item of entries) {
    if (!item || typeof item !== "object" || Object.keys(item).some(key => key !== "providerId" && key !== "record") || !isName(item.providerId) || !validateContentEntryRecord(item.record).ok) invalid("A changed Entry is not valid.");
  }
  for (const item of without) {
    if (!item || typeof item !== "object" || Object.keys(item).some(key => !["providerId", "modelId", "recordId"].includes(key)) || !isName(item.providerId) || !isName(item.modelId) || !isName(item.recordId)) invalid("A left-out Entry is not valid.");
  }
  return { pathname: pathname as string, entries, without };
}

function withEntries(project: SiteProject, saved: readonly ContentEntryRecord[], { entries, without }: Pick<HostedPageRequest, "entries" | "without">): SiteProject {
  const content = project.providers.content.map((provider) => {
    const base = provider.id === WORKSPACE_CONTENT_PROVIDER_ID ? saved : provider.entries;
    const models = new Set(provider.models.map(({ id }) => id));
    const own = new Map(entries.filter(({ providerId }) => providerId === provider.id).map(({ record }) => [`${record.modelId}/${record.id}`, record]));
    for (const record of own.values()) if (!models.has(record.modelId)) throw new HostedAuthoringError("not-found", "An Entry names a Content type this project does not have.");
    const out = new Set(without.filter(({ providerId }) => providerId === provider.id).map(({ modelId, recordId }) => `${modelId}/${recordId}`));
    const kept = base.filter((entry) => !out.has(`${entry.modelId}/${entry.id}`)).map((entry) => {
      const key = `${entry.modelId}/${entry.id}`;
      const next = own.get(key) ?? entry;
      own.delete(key);
      return next;
    });
    return { ...provider, entries: [...kept, ...own.values()] };
  });
  const known = new Set<string>(project.providers.content.map(({ id }) => id));
  if (entries.some(({ providerId }) => !known.has(providerId))) throw new HostedAuthoringError("not-found", "An Entry names a Content provider this project does not have.");
  return { ...project, providers: { ...project.providers, content } };
}

async function revisionOf(records: readonly RecordEnvelope[], changes: Pick<HostedPageRequest, "entries" | "without">): Promise<string> {
  const text = JSON.stringify([records.map(({ id, json }) => [id, json]), changes.entries, changes.without]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The `pages` option of `createHostedAuthoringServer`: compiles the project with the workspace's Content (and the
 * unsaved changes) and draws the requested route with the host's renderer. A path the site has no page for is null.
 * Managed assets are not pinned: a hosted workspace has no file library yet.
 */
export function createHostedSitePages(options: HostedSitePagesOptions): HostedSitePages {
  const catalog = createComponentCatalog(options.manifest);
  return async ({ pathname, entries, without, read }) => {
    if (entries.length + without.length > 0 && !options.overlay) throw new HostedAuthoringError("unsupported-capability", "This renderer shows saved Entries only.");
    const records = await read("content");
    const saved = (await hostedProviderFromContentRecords(records, WORKSPACE_CONTENT_PROVIDER_ID)).entries;
    const project = withEntries(options.project, saved, { entries, without });
    const compiled = await compileSiteProject(project, { componentCatalog: catalog, policy: "authoring-preview", unfinishedEntries: true });
    const routes = compiled.status === "ready" ? compiled.build.routes : compiled.routes;
    const route = routes.find((candidate) => candidate.pathname === pathname);
    if (!route) return null;
    const { route: rendered, targets } = renderedRoute(route);
    const identity: HostedPageIdentity = { ...options.identity, revision: await revisionOf(records, { entries, without }), pathname };
    const html = await options.renderer.renderDocument({ purpose: "preview", assetPins: [], route: rendered, identity, targets, project: structuredClone(project) });
    if (typeof html !== "string" || !/<\/body\s*>/i.test(html)) throw new Error("The host renderer must return a complete HTML document with a body.");
    return html;
  };
}
