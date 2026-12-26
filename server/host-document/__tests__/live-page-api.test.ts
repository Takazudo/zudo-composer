import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { ViteDevServer } from "vite";
import { httpRequest, httpResponse } from "../../../plugins/__tests__/test-helpers";
import { createFilesystemAssetStore } from "../../../src/assets/storage/filesystem/store";
import { assetAuthoringUrl } from "../../../src/assets/model";
import { createContentEntryRecord } from "../../../src/content/library";
import { createFilesystemContentStore } from "../../../src/content/storage/filesystem/store";
import { workspaceDomainRoots } from "../../../src/shared/workspace-scope";
import * as capture from "../../authoring-workspace/capture";
import { composer } from "../../config/config";
import { acquireAuthoringLease } from "../../edit/authoring-lease.mjs";
import { initializeAuthoringWorkspace } from "../../edit/initialize-workspace";
import type { HostDocumentRenderInput } from "../types";
import { coursePack, courseSite } from "./course-site";

const mocks = vi.hoisted(() => ({ context: undefined as unknown, renderDocument: vi.fn<(input: HostDocumentRenderInput) => string | Promise<string>>() }));
vi.mock("../../host-context.mjs", () => ({ loadHostContext: async () => mocks.context }));
vi.mock("../../module-evaluator.mjs", () => ({ createModuleEvaluator: () => async () => ({ renderDocument: mocks.renderDocument }) }));
vi.mock("../../../plugins/component-pack.mjs", () => ({ resolveComponentPack: () => ({ entryPath: "proof/renderer" }) }));
import { FILE_PROVIDER_CAPABILITY_HEADER } from "../../../plugins/file-provider-http.mjs";
import { installLocalSiteApi } from "../../../plugins/local-site-api";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");
const HOST = { host: "127.0.0.1:4300", origin: "http://127.0.0.1:4300" };
const CAPABILITY = "one-server-only";
const providerId = "content-filesystem";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const done of cleanup.splice(0).reverse()) await done(); vi.restoreAllMocks(); });

/** Every course of the drawn page, as `name|photo`. */
const drawCourses = ({ route }: HostDocumentRenderInput) => {
  const { root } = route.composition.document;
  const courses = root.flatMap((node) => (node.componentId === "course" ? [node] : node.slots.children ?? []));
  return `<html><head></head><body>${courses.map(({ props }) => `<p>${String(props.name)}|${String(props.src ?? "")}</p>`).join("")}</body></html>`;
};

async function openEndpoint({ preview = "overlay", bound = true }: { preview?: "overlay" | "saved"; bound?: boolean } = {}) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "live-page-"));
  cleanup.push(() => rm(workspaceRoot, { recursive: true }));
  const composerConfig = composer({ workspaceRoot, pack: "proof/components", hostDocument: {
    module: "proof/renderer", jsxImportSource: "@takazudo/zfb/zudo-react", rendererId: "host", rendererVersion: "1",
    site: { name: "Courses", trailingSlash: true },
    capabilities: { version: 1, preview },
  } }, { env: {} });
  const assets = await createFilesystemAssetStore({ assetsStoreRoot: composerConfig.paths.assets });
  const project = courseSite();
  await initializeAuthoringWorkspace({ composerConfig, pack: coursePack, project, workspaceId: "proof" });
  const content = await createFilesystemContentStore({ contentRoot: workspaceDomainRoots(composerConfig.paths, "proof").content });
  const packIdentity = { specifier: "proof/components", source: "self", digest: "a".repeat(64), compiler: "proof", contractDigest: "c".repeat(64) };
  const renderer = { id: "host", version: "1", module: "proof/renderer", digest: "b".repeat(64) };
  mocks.context = { composerConfig, pack: coursePack, packIdentity };
  mocks.renderDocument.mockReset().mockImplementation(drawCourses);

  const captureWorkspace = vi.fn(capture.captureAuthoringWorkspace);
  const readRenderer = vi.fn(async () => renderer);
  const loadModule = async (id: string): Promise<unknown> => {
    if (id.endsWith("server/edit/service.ts")) return { createEditingService: () => ({ initializeSourceEpoch: async () => undefined }) };
    if (id.endsWith("server/authoring-workspace/capture.ts")) return { ...capture, captureAuthoringWorkspace: captureWorkspace, resolveAuthoringRendererIdentity: readRenderer, resolveAuthoringPackIdentity: async () => packIdentity };
    return import(/* @vite-ignore */ id.replace("/@fs", ""));
  };
  let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
  const server = {
    config: { server: { https: false } }, watcher: { on: vi.fn() }, ssrLoadModule: loadModule,
    ws: { send: vi.fn() },
    middlewares: { use: (handler: typeof middleware) => { middleware = handler; } },
  };
  const lease = await acquireAuthoringLease(workspaceRoot, "live-page-test");
  cleanup.push(() => lease.release());
  const execute = vi.fn((action: () => Promise<unknown>) => lease.execute(action));
  const api = await installLocalSiteApi(server as unknown as ViteDevServer, { execute } as never, CAPABILITY, workspaceRoot, bound ? { workspaceId: "proof", project } : undefined);
  cleanup.push(async () => api.close());

  const start = (operation: string, input: object = {}, { headers = {}, remoteAddress = "127.0.0.1" }: { headers?: Record<string, string>; remoteAddress?: string } = {}) => {
    const request = httpRequest([Buffer.from(JSON.stringify({ operation, input: { workspaceId: "proof", ...input } }))]);
    Object.assign(request, { url: api.config.endpoint, method: "POST", headers: { ...HOST, "content-type": "application/json", [FILE_PROVIDER_CAPABILITY_HEADER]: CAPABILITY, ...headers } });
    Object.defineProperties(request.socket, { remoteAddress: { value: remoteAddress }, localPort: { value: 4300 } });
    const response = httpResponse();
    const done = middleware(request, response, () => { throw new Error("Unexpected next."); });
    return { response, answer: async () => { await done; return { status: response.statusCode, ...JSON.parse(String(response.end.mock.calls[0]![0])) }; } };
  };
  const call = (operation: string, input?: object, from?: Parameters<typeof start>[2]) => start(operation, input, from).answer();
  const page = (input: object = {}, from?: Parameters<typeof start>[2]) => call("page-document", { pathname: "/", entries: [], without: [], ...input }, from);
  const saved = async (id: string) => (await content.readAll()).entries.find((entry) => entry.id === id)!;
  const edited = async (id: string, values: object) => { const record = await saved(id); return { providerId, record: { ...record, values: { ...record.values, ...values } } }; };
  return { assets, content, captureWorkspace, readRenderer, execute, start, call, page, saved, edited };
}

it("draws the saved page, and the same page with a value nobody saved", async () => {
  const { page, content, edited } = await openEndpoint();
  const before = await content.readAll();
  expect((await page()).result).toEqual({ html: "<html><head></head><body><p>Drawing|</p><p>Painting|</p></body></html>" });
  const typed = await edited("drawing", { "course-name": "Life drawing" });
  expect((await page({ entries: [typed] })).result.html).toContain("<p>Life drawing|</p><p>Painting|</p>");
  expect((await page({ pathname: "/drawing", entries: [typed] })).result.html).toContain("<body><p>Life drawing|</p></body>");
  expect(await content.readAll()).toEqual(before);
});

it("draws an Entry that exists only in the browser, and does without one", async () => {
  const { page } = await openEndpoint();
  const record = { ...createContentEntryRecord("course", { "course-name": "Etching", "course-slug": "etching" }, { id: "etching" }), lifecycle: "published" as const };
  const changes = { entries: [{ providerId, record }], without: [{ providerId, modelId: "course", recordId: "painting" }] };
  expect((await page(changes)).result.html).toContain("<body><p>Drawing|</p><p>Etching|</p></body>");
  expect((await page({ pathname: "/etching", ...changes })).result.html).toContain("Etching");
  expect((await page({ pathname: "/painting", ...changes })).result).toEqual({ html: null });
  expect((await page({ pathname: "/etching" })).result).toEqual({ html: null });
});

it("shows an incomplete Entry without holding back the rest of the site", async () => {
  const { page, edited } = await openEndpoint();
  expect((await page({ entries: [await edited("drawing", { "course-name": "" })] })).result.html).toContain("Painting");
});

it("still draws the site after an unfinished Entry was saved, except the page that has no address", async () => {
  const { page, content, saved } = await openEndpoint();
  const record = await saved("drawing");
  await content.putEntry({ ...record, values: {} });
  expect((await page()).result.html).toContain("Painting");
  expect((await page({ pathname: "/painting" })).result.html).toContain("Painting");
  expect((await page({ pathname: "/drawing" })).result).toEqual({ html: null });
});

it("draws the file an unsaved edit chose in its exact version", async () => {
  const { page, assets, edited } = await openEndpoint();
  const photo = await assets.upload({ fileName: "easel.png", declaredMimeType: "image/png", bytes: PIXEL });
  const chosen = await edited("drawing", { "course-photo": assetAuthoringUrl(photo.id) });
  const gone = await edited("painting", { "course-photo": assetAuthoringUrl("gone") });
  const { result } = await page({ entries: [chosen, gone] });
  expect(result.html).toMatch(/<p>Drawing\|\/uploaded-assets\/sha256-[a-f0-9]{64}\.png<\/p>/);
  expect(mocks.renderDocument.mock.lastCall![0].assetPins).toMatchObject([{ assetId: photo.id }]);
});

it("reads the workspace again only after something was saved", async () => {
  const { page, content, captureWorkspace, saved, edited } = await openEndpoint();
  await page();
  await page({ pathname: "/drawing", entries: [await edited("drawing", { "course-name": "Typed" })] });
  await page();
  expect(captureWorkspace).toHaveBeenCalledTimes(1);
  const record = await saved("painting");
  await content.putEntry({ ...record, values: { ...record.values, "course-name": "Oil painting" } });
  expect((await page()).result.html).toContain("Oil painting");
  expect(captureWorkspace).toHaveBeenCalledTimes(2);
});

it("shows saved pages only where the renderer cannot draw unsaved values", async () => {
  const { page, edited } = await openEndpoint({ preview: "saved" });
  const refused = await page({ entries: [await edited("drawing", { "course-name": "Typed" })] });
  expect(refused).toMatchObject({ status: 409, error: { code: "unsupported-capability" } });
  expect((await page()).result.html).toContain("Drawing");
});

it("answers only the editor of this server, in a browser of the same computer", async () => {
  const { page, execute } = await openEndpoint();
  const strangers: Parameters<typeof page>[1][] = [
    { headers: { [FILE_PROVIDER_CAPABILITY_HEADER]: "another-server" } },
    { headers: { origin: "https://elsewhere.example" } },
    { headers: { "content-type": "text/plain" } },
    { remoteAddress: "192.0.2.7" },
  ];
  for (const from of strangers) expect(await page({}, from)).toMatchObject({ status: 403, error: { code: "forbidden" } });
  expect(execute).not.toHaveBeenCalled();
});

it("refuses unknown types, malformed records and changed renderer source", async () => {
  const { page, saved, readRenderer } = await openEndpoint();
  const record = await saved("drawing");
  expect((await page({ entries: [{ providerId, record: { ...record, modelId: "teacher" } }] })).error.code).toBe("not-found");
  expect((await page({ entries: [{ providerId, record: { ...record, values: "all" } }] })).error.code).toBe("invalid-request");
  readRenderer.mockResolvedValueOnce({ id: "host", version: "1", module: "proof/renderer", digest: "d".repeat(64) });
  expect((await page()).error.code).toBe("stale-plan");
  expect(mocks.renderDocument).not.toHaveBeenCalled();
});

it("never repeats what the renderer threw", async () => {
  const { page } = await openEndpoint();
  mocks.renderDocument.mockImplementationOnce(() => { throw new Error("/home/someone/private/file.ts"); });
  const answer = await page();
  expect(answer.status).toBe(409);
  expect(JSON.stringify(answer)).not.toContain("private");
});

it("names what the host's source publishes, and nothing for a workspace it does not own", async () => {
  const { call } = await openEndpoint();
  const { content } = (await call("published-content")).result;
  expect(content).toEqual([{ id: providerId, entries: courseSite().providers.content[0]!.entries }]);
  expect((await call("published-content", { workspaceId: "other" })).result).toEqual({ content: null });
  expect((await (await openEndpoint({ bound: false })).call("published-content")).result).toEqual({ content: null });
});

it("lists the files every page of the saved site refers to", async () => {
  const { call } = await openEndpoint();
  mocks.renderDocument.mockImplementation(({ route }) => `<html><head></head><body><main data-composer-target="course"><img src="/images${route.pathname}.png"><img src="photo.png"></main></body></html>`);
  const uses = (file: string) => [`/images/${file}.png`, `/${file && `${file}/`}photo.png`].sort().map((path) => ({ path, nodes: ["course"] }));
  expect((await call("site-file-uses")).result.routes).toMatchObject([
    { pathname: "/", references: uses("") }, { pathname: "/drawing", references: uses("drawing") }, { pathname: "/painting", references: uses("painting") },
  ]);
});

it("frees a slot when its client disconnects, so a reloaded page is not refused", async () => {
  const { start, page, execute, captureWorkspace } = await openEndpoint();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const run = execute.getMockImplementation()!;
  execute.mockImplementation(async (action) => { await held; return run(action); });
  const abandoned = [0, 1, 2, 3].map(() => start("page-document", { pathname: "/", entries: [], without: [] }));
  await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(4));
  expect((await page()).status).toBe(429);
  for (const { response } of abandoned) response.emit("close");
  execute.mockImplementation(run);
  expect((await page()).status).toBe(200);
  release();
  await Promise.all(abandoned.map(({ answer }) => answer()));
  expect(captureWorkspace).toHaveBeenCalledTimes(1);
});
