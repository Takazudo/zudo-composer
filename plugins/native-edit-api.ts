import { overlayHostContent, describeHostContent, selectHostContentUse, hostContentContextInput, hostContentDocumentInput } from "../server/host-document/content-preview";
import { describeHostFieldSources } from "../server/host-document/field-sources";
import { describeHostDocumentTargets } from "../server/host-document/capabilities";
import { validateHostComponentPresentation } from "../server/config/host-document";
import { hostDocumentEditAuthority } from "../server/host-document/edit-authority";
import { selectHostDocumentRoute } from "../server/host-document/route-selection";
import { watch } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { ViteDevServer, WebSocketClient } from "vite";
import { z } from "zod";
import { trustedReleaseRequest } from "./release-api-plugin";
import { appModuleId } from "./roots.mjs";
import { readBody, isSameOriginDevRequest } from "./file-provider-http.mjs";
import { createBrowserCoordinator } from "../server/edit/browser-coordinator.mjs";
import { createModuleEvaluator } from "../server/module-evaluator.mjs";
import { resolveComponentPack } from "./component-pack.mjs";
import { createHostDocumentCache } from "../server/host-document/document-cache";
import { loadHostContext } from "../server/host-context.mjs";
import { editDigest, createEditingService, type EditPlan, type EditReceipt } from "../server/edit/service";
import type { createHostReviewService } from "../server/host-document/review-service";
import type { HostReviewService } from "../src/shared/host-review-types";

const command = z.object({ operation: z.enum(["inspect", "resolve", "plan", "review", "apply", "receipt", "discard", "supersede", "undo", "document-preview", "document-edit", "content-preview-context", "content-document-preview", "site-file-uses"]), input: z.unknown(), expected: z.object({ revision: z.string().regex(/^[a-f0-9]{64}$/), identity: z.object({ workspaceId: z.string(), sitemapId: z.string(), pageId: z.string(), providerId: z.literal("files"), recordId: z.string() }).strict() }).strict().optional() }).strict();
const bindSchema = z.object({ clientId: z.uuid(), capability: z.string(), epoch: z.number().int().nonnegative().nullable() }).strict();
const answerSchema = z.object({ clientId: z.uuid(), challenge: z.uuid(), epoch: z.number().int().nonnegative(), clean: z.boolean() }).strict();
const unbindSchema = z.object({ clientId: z.uuid(), capability: z.string() }).strict();
const browserErrorCodes = new Set(["already-applied", "approval-mismatch", "authoring-busy", "browser-dirty", "browser-unavailable", "stale-browser", "component-invalid", "document-edit-not-accepted", "document-edit-authority-unproven", "conflict", "effect-invalid", "inactive-plan", "invalid-asset", "invalid-request", "invalid-table", "not-applied", "not-found", "stale-asset", "stale-config", "stale-plan", "tampered-plan", "undo-conflict", "unsupported-capability", "unsupported-scope", "unsupported-source", "unsupported-target", "wrong-host", "wrong-target", "wrong-workspace", "commit-uncertain", "write-failed", "read-failed", "unavailable", "blocked"]);
const planProjection = (plan: EditPlan) => ({ id: plan.id, digest: plan.digest, request: plan.request, identity: plan.identity, before: plan.before, candidate: plan.candidate, dependencyDigest: editDigest(plan.revisions), createdAt: plan.createdAt });
const receiptProjection = (receipt: EditReceipt | null) => receipt && ({ schemaVersion: receipt.schemaVersion, operationId: receipt.operationId, planId: receipt.planId, reviewDigest: receipt.reviewDigest, kind: receipt.kind, identity: receipt.identity, beforeDigest: receipt.beforeDigest, afterDigest: receipt.afterDigest, committedAt: receipt.committedAt });

/** Finite local operator adapter. No release operations or source text escape. */
export async function installNativeEditApi(server: ViteDevServer, lease: { execute<T>(action: () => Promise<T>): Promise<T> }, workspaceRoot: string, previewPolicy?: unknown) {
  const watchers: ReturnType<typeof watch>[] = [];
  let watching = false;
  const capability = randomBytes(32).toString("hex");
  const approvalCapability = randomBytes(32).toString("hex");
  const coordinator = createBrowserCoordinator();
  const documentCache = createHostDocumentCache();
  // A Content preview asks for context, then the page; page switches repeat both. Reuse the last
  // saved capture while every durable token and public file still matches it.
  let previewCapture: { key: string; snapshot: import("../server/authoring-workspace/capture").AuthoringWorkspaceSnapshot; compiled: Awaited<ReturnType<typeof import("../server/authoring-workspace/capture").compileAuthoringWorkspaceSnapshot>> } | undefined;
  const savedCapture = async (captureModule: typeof import("../server/authoring-workspace/capture"), options: import("../server/authoring-workspace/capture").CaptureAuthoringWorkspaceOptions, workspaceId: string) => {
    const key = editDigest({ renderer: options.renderer, packIdentity: options.packIdentity });
    const reused = previewCapture?.key === key && previewCapture.snapshot.workspaceId === workspaceId
      && await captureModule.isAuthoringWorkspaceSnapshotCurrent(options, previewCapture.snapshot) ? previewCapture : undefined;
    if (!reused) previewCapture = undefined;
    const snapshot = reused?.snapshot ?? await captureModule.captureAuthoringWorkspace(options);
    if (snapshot.workspaceId !== workspaceId) throw Object.assign(new Error("Workspace changed."), { code: "wrong-workspace" });
    const compiled = reused?.compiled ?? await captureModule.compileAuthoringWorkspaceSnapshot({ ...options, snapshot });
    previewCapture = { key, snapshot, compiled };
    return { snapshot, compiled, reused: !!reused };
  };
  const context = await loadHostContext({ workspaceRoot });
  const watchDrafts = () => {
    if (watching) return;
    watching = true;
    const paths = context.composerConfig.paths;
    for (const root of [join(paths.data, "workspaces"), paths.compositions, paths.content, paths.mappings, paths.sitemaps, paths.assets]) {
      try {
        const watcher = watch(root, { recursive: true }, (_, name) => { if (name === null || !String(name).endsWith(".lock")) server.ws.send("native:invalidated", {}); });
        watcher.on("error", () => server.ws.send("native:invalidated", {})); watchers.push(watcher);
      } catch { server.ws.send("native:invalidated", {}); }
    }
  };
  const module = await server.ssrLoadModule(appModuleId("server/edit/service.ts"));
  const service = module.createEditingService({ config: context.composerConfig, pack: context.pack, packIdentity: context.packIdentity }) as ReturnType<typeof createEditingService>;
  await service.initializeSourceEpoch();
  const hostDocument = context.composerConfig.hostDocument;
  validateHostComponentPresentation(hostDocument?.componentPresentation, context.pack.manifest);
  const hostCapture = hostDocument ? await server.ssrLoadModule(appModuleId("server/authoring-workspace/capture.ts")) : null;
  const hostRendererIdentity = hostCapture ? await hostCapture!.resolveAuthoringRendererIdentity({ composerConfig: context.composerConfig }) : null;
  const hostRenderer = hostDocument ? await createModuleEvaluator(context.composerConfig.workspaceRoot, { jsxImportSource: hostDocument.jsxImportSource })(resolveComponentPack(context.composerConfig.workspaceRoot, hostDocument.module).entryPath) : null;
  const checkedDocumentRendererIdentity = async (capture = hostCapture) => {
    await service.initializeSourceEpoch();
    const renderer = await capture?.resolveAuthoringRendererIdentity({ composerConfig: context.composerConfig });
    if (!renderer || !hostRendererIdentity || editDigest(renderer) !== editDigest(hostRendererIdentity)) throw Object.assign(new Error("Host renderer source changed. Restart authoring before preview or save."), { code: "stale-plan" });
    return renderer;
  };
  if (hostDocument) await checkedDocumentRendererIdentity();
  const assistantConfig = context.composerConfig.authoringAuthority === "source" ? undefined : context.composerConfig.assistant;
  let assistant: { endpoint: string; name: string } | undefined;
  let assistantRunner: { stopAll(): Promise<void> } | undefined;
  for (const event of ["add", "change", "unlink"] as const) server.watcher.on(event, () => server.ws.send("native:invalidated", {}));
  const peers = new Map<string, { client: WebSocketClient; send(data: unknown): void; resume(data: unknown): void; close(): void }>();
  let activeRequests = 0;
  const trusted = new WeakSet<object>();
  server.ws.on("connection", (socket, request) => { if (isSameOriginDevRequest({ headers: { ...Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key, Array.isArray(value) ? undefined : value])), "sec-fetch-site": "same-origin" }, protocol: server.config.server.https ? "https" : "http" })) trusted.add(socket); });
  server.ws.on("native:bind", (data, client) => {
    const parsed = bindSchema.safeParse(data);
    if (!parsed.success || parsed.data.capability !== capability || !trusted.has(client.socket)) return;
    const { clientId } = parsed.data;
    if (peers.has(clientId)) return;
    const peer = { client, send: (value: unknown) => client.send("native:challenge", value), resume: (value: unknown) => client.send("native:resume", value), close: () => { coordinator.disconnect(clientId, peer); if (peers.get(clientId) === peer) peers.delete(clientId); } };
    try {
      const epoch = coordinator.bind(clientId, peer, parsed.data.epoch); peers.set(clientId, peer);
      client.socket.once("close", peer.close);
      client.send("native:bound", { clientId, epoch });
    } catch (error) { client.send("native:unavailable", { clientId, reason: error && typeof error === "object" && "code" in error ? error.code : "authoring-busy" }); }
  });
  server.ws.on("native:unbind", (data, client) => {
    const parsed = unbindSchema.safeParse(data);
    if (!parsed.success || parsed.data.capability !== capability || !trusted.has(client.socket)) return;
    const peer = peers.get(parsed.data.clientId);
    if (!peer || peer.client !== client) return;
    client.socket.off("close", peer.close); peer.close();
  });
  server.ws.on("native:answer", (data, client) => {
    const parsed = answerSchema.safeParse(data); if (!parsed.success) return;
    const peer = peers.get(parsed.data.clientId); if (peer?.client !== client) return;
    coordinator.answer(parsed.data.clientId, peer, parsed.data.challenge, parsed.data.epoch, parsed.data.clean);
  });
  if (assistantConfig) {
    const [storeModule, runnerModule, providerModule, apiModule, inspectModule] = await Promise.all([
      server.ssrLoadModule(appModuleId("server/assistant/store.ts")), server.ssrLoadModule(appModuleId("server/assistant/runner.ts")),
      server.ssrLoadModule(appModuleId("server/assistant/provider-factory.ts")), server.ssrLoadModule(appModuleId("plugins/assistant-api.ts")),
      server.ssrLoadModule(appModuleId("server/edit/inspect.ts")),
    ]);
    const capture = () => inspectModule.captureHost({ config: context.composerConfig, pack: context.pack, packIdentity: context.packIdentity });
    const store = await storeModule.openAssistantStore(context.composerConfig.paths.data);
    let hostReview: HostReviewService | undefined;
    if (hostDocument) {
      const [reviewModule, ownershipModule, contentModule, contentFactory, contentStoreModule, releaseReader] = await Promise.all([
        server.ssrLoadModule(appModuleId("server/host-document/review-service.ts")), server.ssrLoadModule(appModuleId("server/host-document/ownership.ts")),
        server.ssrLoadModule(appModuleId("src/content/storage/file-provider/dev-server-entry.ts")), server.ssrLoadModule(appModuleId("server/content-ai/proposer-factory.ts")),
        server.ssrLoadModule(appModuleId("src/content/storage/filesystem/store.ts")), server.ssrLoadModule(appModuleId("server/site-project-local/dev-reader.ts")),
      ]);
      const { workspaceDomainRoots } = await import("../src/shared/workspace-scope");
      const { lstat } = await import("node:fs/promises");
      const policyModule = await server.ssrLoadModule(appModuleId("server/content-validation/loader.ts"));
      const contentValidation = await policyModule.loadContentValidation(context.composerConfig);
      const configured = { provider: await contentFactory.createHostContentAiProvider(assistantConfig), canApply: assistantConfig.permission === "apply", proposalRoot: join(context.composerConfig.paths.data, "content-ai"), contentFields: assistantConfig.contentFields ?? [] };
      const create = reviewModule.createHostReviewService as typeof createHostReviewService;
      hostReview = create({
        config: context.composerConfig, drafts: service.drafts, renderer: hostRenderer as unknown as Parameters<typeof create>[0]["renderer"], documentCache,
        options: async () => ({ composerConfig: context.composerConfig, pack: context.pack, renderer: await hostCapture!.resolveAuthoringRendererIdentity({ composerConfig: context.composerConfig }), packIdentity: await hostCapture!.resolveAuthoringPackIdentity({ composerConfig: context.composerConfig, pack: context.pack, packIdentity: context.packIdentity }) }),
        assertSourcesCurrent: async () => { await checkedDocumentRendererIdentity(); },
        resolveOwnership: ownershipModule.resolveHostOwnership,
        content: async workspaceId => {
          const root = workspaceDomainRoots(context.composerConfig.paths, workspaceId).content;
          const stat = await lstat(join(root, "current.json"));
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Original Content recovery store is unavailable.");
          const content = await contentStoreModule.createFilesystemContentStore({ contentRoot: root, validationPolicy: contentValidation });
          const readActivated = () => releaseReader.readActivatedContentRelease({ workspaceRoot });
          return { service: await contentModule.createNativeContentAiService(content, readActivated, configured), ...await contentModule.createNativeContentAiStager(content, readActivated, configured) };
        },
      });
    }
    const runner = runnerModule.createAssistantRunner({ store, service, provider: providerModule.createModelProvider(assistantConfig), config: assistantConfig, lease, capture, hostReview, siteName: (state: { workspace: { metadata: { name: string } } }) => state.workspace.metadata.name });
    assistantRunner = runner;
    const installed = apiModule.installAssistantApi(server, { service, store, runner, config: assistantConfig, lease, coordinator, capability, approvalCapability, peers, capture, hostReview });
    assistant = { endpoint: installed.endpoint, name: assistantConfig.name };
  }
  server.middlewares.use(async (req, res, next) => {
    if (req.url && new URL(req.url, "http://document.invalid").searchParams.has("__zudo_host_document")) {
      const html = req.method === "GET" ? documentCache.get(req.url) : undefined;
      res.statusCode = html === undefined ? 404 : 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8"); res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer"); res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(html ?? "Captured page expired. Refresh the saved page in Composer."); return;
    }
    if (req.url !== "/__zudo-native-edit") return next();
    const respond = (status: number, value: unknown) => { if (res.destroyed || res.writableEnded) return; res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(value)); };
    if (!trustedReleaseRequest(req, !!server.config.server.https) || req.method !== "POST" || req.headers["x-zudo-native-capability"] !== capability || req.headers["content-type"] !== "application/json") return respond(403, { ok: false, error: { code: "operator-required", message: "Direct loopback operator channel required." } });
    const clientId = req.headers["x-zudo-native-client"];
    if (typeof clientId !== "string" || !peers.has(clientId)) return respond(403, { ok: false, error: { code: "operator-required", message: "Connected authoring session required." } });
    if (activeRequests >= 4) return respond(429, { ok: false, error: { code: "authoring-busy", message: "Native request capacity exhausted." } });
    activeRequests++;
    const timer = setTimeout(() => req.destroy(), 5000);
    try {
      const request = command.parse(JSON.parse(await readBody(req, 256 * 1024) as string)); clearTimeout(timer);
      if (context.composerConfig.authoringAuthority === "source" && !["content-preview-context", "content-document-preview", "site-file-uses"].includes(request.operation))
        return respond(403, { ok: false, error: { code: "unsupported-scope", message: "Source hosts allow Content previews only." } });
      if (["apply", "undo", "document-edit"].includes(request.operation) && req.headers["x-zudo-native-approval"] !== approvalCapability) return respond(403, { ok: false, error: { code: "approval-required", message: "Explicit operator approval required." } });
      const execute = async () => {
        if (["plan", "resolve"].includes(request.operation)) {
          const input = request.input as { workspaceId: string; page: string; sitemapId?: string };
          const page = await service.inspect({ workspaceId: input.workspaceId, page: input.page, ...(input.sitemapId ? { sitemapId: input.sitemapId } : {}) });
          if (!request.expected || editDigest(page.record) !== request.expected.revision || editDigest(page.identity) !== editDigest(request.expected.identity)) throw Object.assign(new Error("Wrong target revision"), { code: "stale-plan" });
        }
        switch (request.operation) {
          case "document-edit": {
            const host = context.composerConfig.hostDocument;
            if (!host) throw Object.assign(new Error("Host renderer is not configured."), { code: "unsupported-capability" });
            const captureModule = await server.ssrLoadModule(appModuleId("server/authoring-workspace/capture.ts"));
            const editModule = await server.ssrLoadModule(appModuleId("server/host-document/edit.ts"));
            const renderer = await checkedDocumentRendererIdentity(captureModule);
            return editModule.editHostDocument({ composerConfig: context.composerConfig, pack: context.pack, renderer, packIdentity: await captureModule.resolveAuthoringPackIdentity({ composerConfig: context.composerConfig, pack: context.pack, packIdentity: context.packIdentity }) }, request.input);
          }
          case "content-preview-context":
          case "content-document-preview":
          case "document-preview": {
            const host = context.composerConfig.hostDocument;
            if (!host) throw Object.assign(new Error("Host document renderer is not configured."), { code: "unsupported-capability" });
            const input = request.operation === "content-preview-context" ? hostContentContextInput.parse(request.input) : request.operation === "content-document-preview" ? hostContentDocumentInput.parse(request.input) : z.object({ workspaceId: z.string().min(1), pathname: z.string().startsWith("/").optional(), visitorUrl: z.string().startsWith("/").max(8192).optional(), pageId: z.string().min(1).optional(), sitemapId: z.string().min(1).optional(), sitemapProviderId: z.string().min(1).optional() }).strict().parse(request.input);
            const captureModule = await server.ssrLoadModule(appModuleId("server/authoring-workspace/capture.ts"));
            const renderModule = await server.ssrLoadModule(appModuleId("server/host-document/render.ts"));
            const renderer = hostRenderer;
            if (typeof renderer?.renderDocument !== "function") throw new Error("Host document module has no renderDocument export.");
            const rendererIdentity = await checkedDocumentRendererIdentity(captureModule);
            const options = { composerConfig: context.composerConfig, pack: context.pack, renderer: rendererIdentity, packIdentity: await captureModule.resolveAuthoringPackIdentity({ composerConfig: context.composerConfig, pack: context.pack, packIdentity: context.packIdentity }) };
            const saved = await savedCapture(captureModule as typeof import("../server/authoring-workspace/capture"), options, input.workspaceId);
            const { snapshot, reused } = saved;
            let compiled = saved.compiled;
            const content = request.operation === "document-preview" ? undefined : describeHostContent(snapshot, compiled, context.pack.manifest, hostContentContextInput.parse({ workspaceId: input.workspaceId, entry: (input as { entry?: unknown }).entry }), previewPolicy);
            if (content) watchDrafts();
            if (request.operation === "content-preview-context") {
              // A reused capture was proven current just before this in-memory discovery.
              if (!reused && !await captureModule.isAuthoringWorkspaceSnapshotCurrent(options, snapshot)) throw Object.assign(new Error("Saved workspace changed during Content discovery."), { code: "stale-plan" });
              return content;
            }
            let display = snapshot;
            if (content) {
              const selected = hostContentDocumentInput.parse(input);
              selectHostContentUse(content, selected);
              if (selected.draft) {
                if (host.capabilities?.version !== 1 || host.capabilities.preview !== "overlay")
                  throw Object.assign(new Error("Renderer does not support overlays."), { code: "unsupported-capability" });
                display = overlayHostContent(snapshot, selected);
                compiled = await captureModule.compileAuthoringWorkspaceSnapshot({ ...options, snapshot: display });
              }
            }
            const selection = input as { pathname?: string; visitorUrl?: string; pageId?: string; sitemapId?: string; sitemapProviderId?: string };
            const routes = compiled.build.routes.map((route: { pathname: string; displayTitle: string; sitemapNode: { id: string } }) => ({ pathname: route.pathname, title: route.displayTitle, pageId: route.sitemapNode.id }));
            const route = selectHostDocumentRoute(compiled.build.routes, compiled.build.activeSitemap, selection);
            const preview = await renderModule.renderHostDocument(renderer, route, { workspaceId: snapshot.workspaceId, revision: display.digest, pathname: route.pathname, packId: context.pack.manifest.packId, packVersion: context.pack.manifest.packVersion, rendererId: host.rendererId, rendererVersion: host.rendererVersion, rendererDigest: snapshot.renderer.digest }, display.project, { url: selection.visitorUrl ?? route.pathname, pathnames: routes.map((value: { pathname: string }) => value.pathname) }, display.assets.lock.pins);
            const capturedRoutes = compiled.build.routes.map((route: import("../src/site-project/compiler/types").SiteCompiledRoute) => ({ route, targets: renderModule.hostDocumentTargets(route) }));
            const fieldSources = describeHostFieldSources(display.project, context.pack.manifest, capturedRoutes, display.digest);
            const uses = new Map<string, string[]>();
            for (const compiledRoute of compiled.build.routes) for (const target of renderModule.hostDocumentTargets(compiledRoute)) {
              const key = `${target.providerId}/${target.recordId}`, paths = uses.get(key) ?? [];
              if (!paths.includes(compiledRoute.pathname)) paths.push(compiledRoute.pathname);
              uses.set(key, paths);
            }
            if (content && !await captureModule.isAuthoringWorkspaceSnapshotCurrent(options, snapshot)) throw Object.assign(new Error("Saved workspace changed while rendering Content."), { code: "stale-plan" });
            const editAuthority = request.operation === "document-preview" ? await hostDocumentEditAuthority(context.composerConfig, snapshot.workspaceId) : undefined;
            return { ...preview, ...(content ? { content, occurrences: host.capabilities?.occurrences === true } : {}), ...(display !== snapshot ? {
              draftRevision: display.digest,
              draftTargets: describeHostContent(display, compiled, context.pack.manifest, content!, previewPolicy).uses
                .find(use => use.pathname === route.pathname && use.pageId === route.sitemapNode.id)?.targets ?? [],
            } : {}), ...(editAuthority ? { editAuthority } : {}), targets: describeHostDocumentTargets(preview.targets, display.project, context.pack.manifest, host.componentPresentation, uses).map(target => ({ ...target, fieldSources: fieldSources(route, target) })), documentUrl: documentCache.put(preview.html, preview.navigation.url), routes };
          }
          case "site-file-uses": {
            const host = context.composerConfig.hostDocument;
            if (!host) throw Object.assign(new Error("Host document renderer is not configured."), { code: "unsupported-capability" });
            const input = z.object({ workspaceId: z.string().min(1) }).strict().parse(request.input);
            const captureModule = await server.ssrLoadModule(appModuleId("server/authoring-workspace/capture.ts"));
            const renderModule = await server.ssrLoadModule(appModuleId("server/host-document/render.ts"));
            const { documentReferences } = await server.ssrLoadModule(appModuleId("server/host-document/site-file-uses.ts"));
            const renderer = hostRenderer;
            if (typeof renderer?.renderDocument !== "function") throw new Error("Host document module has no renderDocument export.");
            const rendererIdentity = await checkedDocumentRendererIdentity(captureModule);
            const options = { composerConfig: context.composerConfig, pack: context.pack, renderer: rendererIdentity, packIdentity: await captureModule.resolveAuthoringPackIdentity({ composerConfig: context.composerConfig, pack: context.pack, packIdentity: context.packIdentity }) };
            const { snapshot, compiled, reused } = await savedCapture(captureModule as typeof import("../server/authoring-workspace/capture"), options, input.workspaceId);
            const pathnames = compiled.build.routes.map((route: { pathname: string }) => route.pathname);
            const routes: { pathname: string; title: string; pageId: string; references: string[] }[] = [];
            for (const route of compiled.build.routes as import("../src/site-project/compiler/types").SiteCompiledRoute[]) {
              const rendered = await renderModule.renderHostDocument(renderer, route, { workspaceId: snapshot.workspaceId, revision: snapshot.digest, pathname: route.pathname, packId: context.pack.manifest.packId, packVersion: context.pack.manifest.packVersion, rendererId: host.rendererId, rendererVersion: host.rendererVersion, rendererDigest: snapshot.renderer.digest }, snapshot.project, { url: route.pathname, pathnames }, snapshot.assets.lock.pins);
              routes.push({ pathname: route.pathname, title: route.displayTitle, pageId: route.sitemapNode.id, references: documentReferences(rendered.html, route.pathname) });
            }
            if (!reused && !await captureModule.isAuthoringWorkspaceSnapshotCurrent(options, snapshot)) throw Object.assign(new Error("Saved workspace changed while finding site file uses."), { code: "stale-plan" });
            return { workspaceId: snapshot.workspaceId, revision: snapshot.digest, routes };
          }
          case "plan": {
            const plan = await service.plan(request.input);
            const { page } = await service.inspectBrowserReview({ planId: plan.id });
            return { ...planProjection(plan), ...(page.linked ? { linked: page.linked } : {}) };
          }
          case "review": {
            const { plan, page } = await service.inspectBrowserReview(request.input);
            return { ...planProjection(plan), ...(page.linked ? { linked: page.linked } : {}) };
          }
          case "inspect": {
            const result = await service.inspect(request.input);
            watchDrafts();
            return { identity: result.identity, record: result.record, ...(result.linked ? { linked: result.linked } : {}), targets: result.targets.map(target => ({ nodeId: target.nodeId, kind: target.kind, componentId: target.componentId, ordinal: target.ordinal })), allTargets: result.allTargets, writeBlockers: result.writeBlockers, capabilities: result.capabilities, revision: editDigest(result.record) };
          }
          case "resolve": {
            const result = await service.resolve(request.input);
            return { identity: result.identity, target: result.target, writeBlockers: result.writeBlockers };
          }
          case "apply": return receiptProjection(await service.apply(request.input));
          case "undo": return receiptProjection(await service.undo(request.input));
          case "receipt": {
            const result = await service.receipt(request.input);
            return { applied: receiptProjection(result.applied), undone: receiptProjection(result.undone) };
          }
          case "discard": return service.discard(request.input);
          case "supersede": return service.supersede(request.input);
        }
      };
      const result = ["content-preview-context", "content-document-preview", "site-file-uses"].includes(request.operation)
        ? await coordinator.provider(clientId, Number(req.headers["x-zudo-native-epoch"]), () => lease.execute(execute))
        : ["inspect", "review", "receipt"].includes(request.operation)
        ? await execute()
        : await coordinator.run(clientId, () => lease.execute(execute), ["apply", "undo", "document-edit"].includes(request.operation));
      respond(200, { ok: true, result });
    } catch (error) {
      const internalCode = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "invalid-request";
      const code = browserErrorCodes.has(internalCode) ? internalCode : "invalid-request";
      // Native/provider diagnostics may name absolute source paths. Project a safe operator message.
      const known = { "document-edit-authority-unproven": "Open the original saved workspace. The saved operation needs a matching receipt or proof it came from this store.", "document-edit-not-accepted": "The saved workspace changed before this page edit was accepted. Refresh the saved page before making a new edit.", "browser-dirty": "Save all authoring tabs and finish or cancel inline editing before retrying. Pending input is retained.", "stale-plan": "Draft or dependencies changed. Review a fresh plan; source changes require a process restart.", "undo-conflict": "A later edit changed this draft; undo cannot overwrite it.", "unsupported-scope": "This page is source-authored, mapped, shared or unsupported. Use Structure or its owning source.", "authoring-busy": "Another authoring operation is active.", "already-applied": "This operation committed. Recover its receipt; use guarded Undo.", "invalid-table": "Supply one cell per column in every row." };
      const receipt = code === "document-edit-not-accepted" && error && typeof error === "object" && "refusalReceipt" in error ? error.refusalReceipt : undefined;
      respond(409, { ok: false, error: { code, message: known[code as keyof typeof known] ?? "Native editing refused this operation. Inspect the page, retained plan and receipt before retrying; restart the server if source changed.", ...(receipt ? { receipt } : {}) } });
    } finally { clearTimeout(timer); activeRequests--; }
  });
  return {
    config: { endpoint: "/__zudo-native-edit", capability, approvalCapability, pack: { packId: context.pack.manifest.packId, packVersion: context.pack.manifest.packVersion }, ...(assistant ? { assistant } : {}), ...(context.composerConfig.hostDocument ? { hostDocument: true, ...(context.composerConfig.hostDocument.componentPresentation ? { componentPresentation: context.composerConfig.hostDocument.componentPresentation } : {}) } : {}) },
    isProvider: (req: { url?: string }) => /^\/__zudo_composer_[a-z_]*provider$/.test(req.url ?? "") || req.url === "/__zudo-release",
    provider: (req: { headers: Record<string, unknown> }, action: () => unknown) => coordinator.provider(String(req.headers["x-zudo-native-client"] ?? ""), Number(req.headers["x-zudo-native-epoch"]), action),
    // Awaited on shutdown so no CLI process tree outlives the authoring server.
    close: async () => { for (const watcher of watchers) watcher.close(); coordinator.close(); await assistantRunner?.stopAll(); },
    drain: () => coordinator.drain(),
  };
}
