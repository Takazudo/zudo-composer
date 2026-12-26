import { validateHostComponentPresentation } from "../server/config/host-document";
import { existsSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { join, sep } from "node:path";
import type { ViteDevServer } from "vite";
import { z } from "zod";
import { trustedLoopbackRequest } from "./loopback-request";
import { appModuleId } from "./roots.mjs";
import { FILE_PROVIDER_CAPABILITY_HEADER, readBody } from "./file-provider-http.mjs";
import { createModuleEvaluator } from "../server/module-evaluator.mjs";
import { resolveComponentPack } from "./component-pack.mjs";
import { loadHostContext } from "../server/host-context.mjs";
import { editDigest, createEditingService } from "../server/edit/service";
import type { HostDocumentRenderer } from "../server/host-document/types";
import type { SiteCompiledRoute } from "../src/site-project/compiler/types";
import type { SiteProject } from "../src/site-project/model/types";

type CaptureModule = typeof import("../server/authoring-workspace/capture");
type CaptureOptions = import("../server/authoring-workspace/capture").CaptureAuthoringWorkspaceOptions;
type Snapshot = import("../server/authoring-workspace/capture").AuthoringWorkspaceSnapshot;
type RenderModule = typeof import("../server/host-document/render");
type LivePageModule = typeof import("../server/host-document/live-page");
type LiveSite = import("../server/host-document/live-page").LiveSite;
type EntryChanges = import("../server/host-document/live-page").EntryChanges;

/** Reads only: nothing here writes to the project. */
const command = z.object({ operation: z.enum(["page-document", "published-content", "site-file-uses"]), input: z.unknown() }).strict();
const workspaceInput = z.object({ workspaceId: z.string().min(1) }).strict();
/** A page request carries every Entry that differs from the saved one. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_REQUESTS = 4;
const ENDPOINT = "/__zudo_composer_local_site";
const browserErrorCodes = new Set(["authoring-busy", "component-invalid", "conflict", "invalid-asset", "invalid-request", "not-found", "stale-asset", "stale-config", "stale-plan", "unsupported-capability", "wrong-host", "wrong-workspace", "read-failed", "unavailable", "blocked"]);
const BROWSER_MESSAGES: Readonly<Record<string, string>> = {
  "authoring-busy": "Another change is still being written. Try again in a moment.",
  "stale-plan": "The site's code changed. Restart the editor's server to see it.",
  "unsupported-capability": "This site's renderer shows saved Entries only.",
};
const refusal = (code: string, message: string) => Object.assign(new Error(message), { code });
const rendersDocuments = (module: Record<string, unknown>): module is Record<string, unknown> & HostDocumentRenderer => typeof module.renderDocument === "function";

/** What the host's source publishes, for telling drafts from what visitors see. */
export interface PublishedSite { readonly workspaceId: string; readonly project: SiteProject }

/** The read-only channel between a local dev server and the editor in its own browser. No source text or path escapes. */
export async function installLocalSiteApi(server: ViteDevServer, lease: { execute<T>(action: () => Promise<T>): Promise<T> }, capability: string, workspaceRoot: string, published?: PublishedSite) {
  const { composerConfig, pack, packIdentity } = await loadHostContext({ workspaceRoot });
  const { hostDocument, paths } = composerConfig;
  const watchers = new Map<string, FSWatcher>();
  const stores = { workspace: join(paths.data, "workspaces"), compositions: paths.compositions, content: paths.content, mappings: paths.mappings, sitemaps: paths.sitemaps, assets: paths.assets };
  /**
   * Tells every open editor which store was saved, by whichever browser or
   * process. A save replaces a file directly in a store's own directory or in
   * its workspace's, so the many files below those need no watching.
   */
  const watchSaves = () => {
    for (const [store, root] of Object.entries(stores)) {
      const told = () => server.ws.send("composer:changed", { store });
      const follow = (directory: string, changed: () => void) => {
        if (watchers.has(directory)) return;
        try {
          const watcher = watch(directory, (_, name) => { if (name === null || !String(name).endsWith(".lock")) { changed(); told(); } });
          watcher.on("error", told);
          watchers.set(directory, watcher);
        } catch { /* Not created yet: the next editor that opens asks again. */ }
      };
      const followWorkspaces = () => {
        for (const [directory, watcher] of watchers) if (directory.startsWith(root + sep) && !existsSync(directory)) { watcher.close(); watchers.delete(directory); }
        if (existsSync(root)) for (const child of readdirSync(root, { withFileTypes: true })) if (child.isDirectory()) follow(join(root, child.name), () => undefined);
      };
      follow(root, followWorkspaces);
      followWorkspaces();
    }
  };
  const load = <T>(id: string) => server.ssrLoadModule(appModuleId(id)) as Promise<T>;
  const editing = await load<{ createEditingService: typeof createEditingService }>("server/edit/service.ts");
  const service = editing.createEditingService({ config: composerConfig, pack, packIdentity });
  await service.initializeSourceEpoch();
  validateHostComponentPresentation(hostDocument?.componentPresentation, pack.manifest);

  const openHostPages = async () => {
    if (!hostDocument) return null;
    const capture = await load<CaptureModule>("server/authoring-workspace/capture.ts");
    const startedWith = editDigest(await capture.resolveAuthoringRendererIdentity({ composerConfig }));
    const evaluate = createModuleEvaluator(composerConfig.workspaceRoot, { jsxImportSource: hostDocument.jsxImportSource });
    const renderer = await evaluate(resolveComponentPack(composerConfig.workspaceRoot, hostDocument.module).entryPath);
    const checkedRenderer = async () => {
      await service.initializeSourceEpoch();
      const identity = await capture.resolveAuthoringRendererIdentity({ composerConfig });
      if (editDigest(identity) !== startedWith) throw refusal("stale-plan", "Host renderer source changed. Restart authoring before preview or save.");
      return identity;
    };
    await checkedRenderer();
    let saved: { key: string; snapshot: Snapshot } | undefined;
    let sites: ReturnType<LivePageModule["createLiveSites"]> | undefined;
    /** The saved workspace, read again only after something in it changed. */
    const savedSnapshot = async (options: CaptureOptions, workspaceId: string): Promise<Snapshot> => {
      const key = editDigest({ renderer: options.renderer, packIdentity: options.packIdentity });
      const last = saved;
      const current = last?.key === key && last.snapshot.workspaceId === workspaceId && await capture.isAuthoringWorkspaceSnapshotCurrent(options, last.snapshot);
      const snapshot = current ? last.snapshot : await capture.captureAuthoringWorkspace(options);
      if (snapshot.workspaceId !== workspaceId) throw refusal("wrong-workspace", "Workspace changed.");
      saved = { key, snapshot };
      return snapshot;
    };
    return {
      async open(workspaceId: string, changes: EntryChanges) {
        if (!rendersDocuments(renderer)) throw new Error("Host document module has no renderDocument export.");
        if (changes.entries.length + changes.without.length > 0 && hostDocument.capabilities?.preview !== "overlay") throw refusal("unsupported-capability", "This renderer shows saved Entries only.");
        const [identity, render, livePages] = [await checkedRenderer(), await load<RenderModule>("server/host-document/render.ts"), await load<LivePageModule>("server/host-document/live-page.ts")];
        const options = { composerConfig, pack, renderer: identity, packIdentity: await capture.resolveAuthoringPackIdentity({ composerConfig, pack, packIdentity }) };
        const snapshot = await savedSnapshot(options, workspaceId);
        sites ??= livePages.createLiveSites(pack.manifest, async () => {
          const { createFilesystemAssetStore } = await load<typeof import("../src/assets/storage/filesystem/store")>("src/assets/storage/filesystem/store.ts");
          return createFilesystemAssetStore({ assetsStoreRoot: paths.assets });
        });
        const site: LiveSite = await sites(snapshot, changes);
        return {
          page: site.page,
          pages: site.pages,
          draw: async (route: SiteCompiledRoute) => (await render.renderHostDocument(renderer, route, {
            workspaceId, revision: site.revision, pathname: route.pathname, packId: pack.manifest.packId, packVersion: pack.manifest.packVersion,
            rendererId: hostDocument.rendererId, rendererVersion: hostDocument.rendererVersion, rendererDigest: snapshot.renderer.digest,
          }, site.project, site.pins)).html,
        };
      },
    };
  };
  const hostPages = await openHostPages();
  const openSite = (workspaceId: string, changes: EntryChanges = { entries: [], without: [] }) => {
    if (!hostPages) throw refusal("unsupported-capability", "Host document renderer is not configured.");
    return hostPages.open(workspaceId, changes);
  };

  const reads: Record<z.infer<typeof command>["operation"], (input: unknown) => Promise<unknown>> = {
    async "page-document"(value) {
      const { pageDocumentInput } = await load<LivePageModule>("server/host-document/live-page.ts");
      const { workspaceId, pathname, entries, without } = pageDocumentInput.parse(value);
      const site = await openSite(workspaceId, { entries, without });
      const route = await site.page(pathname);
      return { html: route ? await site.draw(route) : null };
    },
    async "published-content"(value) {
      const { workspaceId } = workspaceInput.parse(value);
      // Every editor asks this once its workspace exists.
      watchSaves();
      if (published?.workspaceId !== workspaceId) return { content: null };
      return { content: published.project.providers.content.map(({ id, entries }) => ({ id, entries })) };
    },
    async "site-file-uses"(value) {
      const { workspaceId } = workspaceInput.parse(value);
      const { documentReferences } = await load<typeof import("../src/site-project/rendered/references")>("src/site-project/rendered/references.ts");
      const { visitorPath } = await load<typeof import("../src/site-project/page-head")>("src/site-project/page-head.ts");
      const site = await openSite(workspaceId);
      const routes = [];
      for (const route of await site.pages()) routes.push({ pathname: route.pathname, title: route.displayTitle, pageId: route.sitemapNode.id, references: documentReferences(await site.draw(route), visitorPath(route.pathname, hostDocument?.site)) });
      return { workspaceId, routes };
    },
  };

  for (const event of ["add", "change", "unlink"] as const) server.watcher.on(event, () => server.ws.send("composer:changed", { store: "source" }));
  let activeRequests = 0;
  server.middlewares.use(async (req, res, next) => {
    if (req.url !== ENDPOINT) return next();
    const respond = (status: number, value: unknown) => { if (res.destroyed || res.writableEnded) return; res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(value)); };
    if (!trustedLoopbackRequest(req, !!server.config.server.https) || req.method !== "POST" || req.headers[FILE_PROVIDER_CAPABILITY_HEADER] !== capability || req.headers["content-type"] !== "application/json") return respond(403, { ok: false, error: { code: "forbidden", message: "Only the editor in a browser of this computer can ask for this." } });
    if (activeRequests >= MAX_REQUESTS) return respond(429, { ok: false, error: { code: "authoring-busy", message: BROWSER_MESSAGES["authoring-busy"] } });
    activeRequests++;
    let released = false, disconnected = false;
    const release = () => { if (!released) { released = true; activeRequests--; } };
    res.once("close", () => { disconnected = !res.writableEnded; release(); });
    const timer = setTimeout(() => req.destroy(), 5000);
    try {
      const { operation, input } = command.parse(JSON.parse(await readBody(req, MAX_BODY_BYTES) as string)); clearTimeout(timer);
      const result = await lease.execute(async () => {
        if (disconnected) throw refusal("authoring-busy", "The requesting page went away.");
        return reads[operation](input);
      });
      respond(200, { ok: true, result });
    } catch (error) {
      const internalCode = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "invalid-request";
      const code = browserErrorCodes.has(internalCode) ? internalCode : "invalid-request";
      // Native/provider diagnostics may name absolute source paths. Project a safe operator message.
      respond(409, { ok: false, error: { code, message: BROWSER_MESSAGES[code] ?? "The page could not be drawn. If the site's code changed, restart the editor's server." } });
    } finally { clearTimeout(timer); release(); }
  });
  return {
    config: {
      endpoint: ENDPOINT,
      ...(hostDocument ? {
        hostDocument: true,
        ...(hostDocument.componentPresentation ? { componentPresentation: hostDocument.componentPresentation } : {}),
        ...(hostDocument.entryPresentation ? { entryPresentation: hostDocument.entryPresentation } : {}),
        ...(hostDocument.listOrder ? { listOrder: hostDocument.listOrder } : {}),
        ...(hostDocument.typeOrder ? { typeOrder: hostDocument.typeOrder } : {}),
      } : {}),
    },
    close: () => { for (const watcher of watchers.values()) watcher.close(); },
  };
}
