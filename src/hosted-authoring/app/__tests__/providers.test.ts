import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { computeSiteProjectRevision } from "../../../app/empty-site-project";
import { validateSiteProject, type SiteProject } from "../../../site-project";
import type { D1DatabaseLike } from "../../../hosted-content/d1";
import { DEMO_EDITOR_HOSTS } from "../../../../scripts/demo-editor-hosts.mjs";
import { loadHostContext } from "../../../../server/host-context.mjs";
import { createHostedAuthoringServer } from "../../server";
import { contentRecordsFromSeed } from "../../content-records";
import { FILE_PROVIDER_OPERATION_HEADER } from "../../../shared/file-provider/protocol";
import { askAhead } from "../ahead";
import { createHostedWorkspaceProviders } from "../providers";
import { hostedHostPages, hostedPublishedContent } from "../site";
import { createHostedSitePages, type HostedPageRenderer } from "../../pages";
import type { ContentEntryRecord } from "../../../content/model";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
const repositoryRoot = resolve(import.meta.dirname, "../../../..");
const BASE = "/projects/sample/api/authoring";

type Bound = { sql: string; values: unknown[] };
const run = (raw: DatabaseSync, { sql, values }: Bound) => {
  const prepared = raw.prepare(sql);
  const params = values.map(value => value === undefined ? null : value) as never[];
  return prepared.columns().length ? { results: prepared.all(...params) } : { results: [], meta: { changes: Number(prepared.run(...params).changes) } };
};
function sqliteD1(): D1DatabaseLike {
  const raw = new DatabaseSync(":memory:");
  const statement = (sql: string, values: unknown[] = []) => ({
    sql, values, bind: (...next: unknown[]) => statement(sql, next),
    first: async () => run(raw, { sql, values }).results[0] ?? null, all: async () => run(raw, { sql, values }), run: async () => run(raw, { sql, values }),
  });
  return { prepare: (sql: string) => statement(sql), async batch(statements: Bound[]) {
    raw.exec("BEGIN");
    try { const results = statements.map(item => run(raw, item)); raw.exec("COMMIT"); return results; } catch (error) { raw.exec("ROLLBACK"); throw error; }
  } } as unknown as D1DatabaseLike;
}

describe("hosted Composer providers", () => {
  let project: SiteProject;
  let createIntegration: typeof import("../../../app/provider-integration").createProductionProviderIntegration;
  let createHostedAuthoringIntegration: typeof import("../bootstrap").createHostedAuthoringIntegration;

  beforeAll(async () => {
    const host = await loadHostContext({ workspaceRoot: resolve(repositoryRoot, DEMO_EDITOR_HOSTS.sample), env: {} });
    const validated = validateSiteProject(JSON.parse(await readFile(resolve(host.workspaceRoot, "site-project.json"), "utf8")), { componentPack: host.pack.manifest });
    if (!validated.ok) throw new Error("sample project is invalid");
    project = validated.project;
    manifest = host.pack.manifest;
    vi.resetModules();
    vi.doMock("virtual:zudo-composer-pack", () => ({ componentPack: host.pack }));
    vi.doMock("virtual:site-project-source", () => ({ default: null, siteProject: null, siteProjectRevision: null, deliverySource: { status: "no-active" } }));
    vi.doMock("virtual:demo-editor-project", () => ({ project }));
    vi.doMock("virtual:hosted-authoring-app", () => ({ hostedAuthoring: {
      authoringBase: BASE, workspaceId: "sample-hosted", label: "CMS", hostPages: true, accountLinks: [], siteFiles: { files: [], truncated: false },
    } }));
    createIntegration = (await import("../../../app/provider-integration")).createProductionProviderIntegration;
    ({ createHostedAuthoringIntegration } = await import("../bootstrap"));
  });
  afterAll(() => {
    for (const id of ["virtual:zudo-composer-pack", "virtual:site-project-source", "virtual:demo-editor-project", "virtual:hosted-authoring-app"]) vi.doUnmock(id);
    vi.resetModules();
  });

  let manifest: import("@zudo-composer/component-contract").ComponentPackManifest;
  const drawn: { pathname: string; values: string[]; identity: { workspaceId: string; revision: string } }[] = [];
  const renderer: HostedPageRenderer = {
    renderDocument({ route, project: drawnProject, identity }) {
      const values = (drawnProject?.providers.content ?? []).flatMap(provider => provider.entries.flatMap(entry => Object.values(entry.values).filter((value): value is string => typeof value === "string")));
      drawn.push({ pathname: route.pathname, values, identity });
      return `<!doctype html><html><body data-path="${route.pathname}"></body></html>`;
    },
  };

  async function fixture(options: { overlay?: boolean; live?: { release: string; entries: readonly ContentEntryRecord[] } } = {}) {
    const content = project.providers.content.find(provider => provider.id === "content-filesystem")!;
    const { live = { release: "r1", entries: content.entries } } = options;
    const server = createHostedAuthoringServer({
      db: sqliteD1(), basePath: BASE,
      seed: async () => ({ content: await contentRecordsFromSeed({ models: content.models, entries: content.entries }) }),
      authorize: async request => ({ actorId: request.headers.get("x-test-actor") ?? "anonymous" }),
      providers: { workspaceId: "sample-hosted", readPublished: async () => ({ ...live }) },
      pages: createHostedSitePages({ project, manifest, renderer, overlay: options.overlay ?? true,
        identity: { workspaceId: "sample-hosted", packId: manifest.packId, packVersion: manifest.packVersion, rendererId: "sample", rendererVersion: "1", rendererDigest: "d" } }),
    });
    const fetchAs = (actor: string) => (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(new URL(String(input), "https://cms.example"), init);
      request.headers.set("x-test-actor", actor);
      return (await server.handle(request)) ?? new Response("outside", { status: 599 });
    }) as typeof fetch;
    const open = async (actor: string) => {
      const integration = createIntegration({ project, sourceRevision: await computeSiteProjectRevision(project), assetProvider: null,
        createProviders: createHostedWorkspaceProviders({ authoringBase: BASE, workspaceId: "sample-hosted", fetchImpl: fetchAs(actor) }) });
      expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
      return integration;
    };
    return { server, open, fetchAs };
  }

  it("opens the whole project with Content from the hosted workspace", async () => {
    const f = await fixture();
    const integration = await f.open("alice");
    const current = await integration.getCurrentSiteProject();
    expect(current.status).toBe("ready");
    if (current.status !== "ready") return;
    expect(current.project.providers.compositions[0]!.records.length).toBe(project.providers.compositions[0]!.records.length);
    const local = project.providers.content.find(provider => provider.id === "content-filesystem")!;
    expect((await integration.contentProvider.store.readAll()).entries.length).toBe(local.entries.length);
  });

  it("opens on what was asked ahead, and then asks only whether it is still true", async () => {
    const f = await fixture();
    const asked: string[] = [];
    const network: typeof fetch = (input, init) => {
      const operation = new Headers(init?.headers).get(FILE_PROVIDER_OPERATION_HEADER);
      asked.push([String(input).slice(BASE.length), ...(operation ? [operation] : [])].join(" "));
      return f.fetchAs("alice")(input, init);
    };
    const ahead = askAhead({ authoringBase: BASE, workspaceId: "sample-hosted" }, network);
    expect(asked.splice(0)).toEqual(["/providers/content read-all", "/providers/assets", "/publish/access", "/published-content"]);
    const integration = await createHostedAuthoringIntegration({ editing: true, fetchImpl: ahead });
    expect((await integration.getCurrentSiteProject()).status).toBe("ready");
    expect(await integration.readPublishedContent!()).toHaveLength(1);
    expect(asked).toEqual(["/providers/content mutation-token"]);
  });

  it("asks again on focus what visitors see, and gets the Entries only once somebody has published", async () => {
    const live: { release: string; entries: readonly ContentEntryRecord[] } = { release: "2026-02-01 a", entries: project.providers.content[0]!.entries };
    const f = await fixture({ live });
    const answers: unknown[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const response = await f.fetchAs("alice")(input, init);
      if (String(input).includes("/published-content")) answers.push([String(input).slice(BASE.length), Object.keys(await response.clone().json() as object)]);
      return response;
    };
    const integration = await createHostedAuthoringIntegration({ fetchImpl });
    const read = integration.readPublishedContent!, first = await read();
    expect(await read()).toBe(first);
    Object.assign(live, { release: "2026-02-02 b", entries: [] });
    expect(await read()).toEqual([{ id: "content-filesystem", entries: [] }]);
    const known = "/published-content?known=2026-02-01%20a";
    expect(answers).toEqual([["/published-content", ["release", "content"]], [known, ["release"]], [known, ["release", "content"]]]);
    const look = vi.fn();
    const stop = integration.watchPublishedContent!(look);
    window.dispatchEvent(new Event("focus"));
    stop();
    window.dispatchEvent(new Event("focus"));
    expect(look).toHaveBeenCalledOnce();
  });

  it("does not open an editor that would miss its Publish, but shows the site", async () => {
    const f = await fixture();
    const fetchImpl: typeof fetch = async (input, init) => (String(input).includes("/publish/") ? new Response("", { status: 503 }) : f.fetchAs("alice")(input, init));
    await expect(createHostedAuthoringIntegration({ editing: true, fetchImpl })).rejects.toThrow(/could not be read/);
    expect((await (await createHostedAuthoringIntegration({ fetchImpl })).getCurrentSiteProject()).status).toBe("ready");
  });

  it("saves a draft to the hosted workspace, where every member's tab reads it", async () => {
    const f = await fixture();
    const alice = await f.open("alice");
    const bob = await f.open("bob");
    const { entries } = await alice.contentProvider.store.readAll();
    const target = entries.find(entry => Object.values(entry.values).some(value => typeof value === "string"))!;
    const field = Object.keys(target.values).find(key => typeof target.values[key] === "string")!;
    const editorial = (alice.contentProvider.store as unknown as { editorial: import("../../../content/editorial").ContentEditorialBoundary }).editorial;
    const ref = { providerId: alice.contentProvider.store.provider.id, modelId: target.modelId, recordId: target.id };
    const view = await editorial.readEntry({ entry: ref, perspective: "working" });
    await editorial.saveFields({ entry: ref, expected: view.expected, values: { [field]: "Saved in the CMS" }, clear: [], operationKey: "alice-1" });
    expect((await bob.contentProvider.store.readAll()).entries.find(entry => entry.id === target.id)!.values[field]).toBe("Saved in the CMS");
    const reopened = await f.open("carol");
    expect((await reopened.contentProvider.store.readAll()).entries.find(entry => entry.id === target.id)!.values[field]).toBe("Saved in the CMS");
  });

  it("draws a page with the site's renderer from the saved workspace and the unsaved Entries", async () => {
    const f = await fixture();
    const pages = hostedHostPages(BASE, f.fetchAs("alice"));
    const signal = new AbortController().signal;
    drawn.length = 0;
    expect(await pages.read({ pathname: "/", entries: [], without: [] }, signal)).toContain('data-path="/"');
    const saved = drawn[0]!;
    expect(saved.identity.workspaceId).toBe("sample-hosted");
    expect(await pages.read({ pathname: "/no-such-page", entries: [], without: [] }, signal)).toBeNull();
    const content = project.providers.content.find(provider => provider.id === "content-filesystem")!;
    const target = content.entries.find(entry => Object.values(entry.values).some(value => typeof value === "string"))!;
    const field = Object.keys(target.values).find(key => typeof target.values[key] === "string")!;
    const changed: ContentEntryRecord = { ...target, values: { ...target.values, [field]: "Typed, not saved" } };
    await pages.read({ pathname: "/", entries: [{ providerId: "content-filesystem", record: changed }], without: [] }, signal);
    expect(drawn.at(-1)!.values).toContain("Typed, not saved");
    expect(drawn.at(-1)!.identity.revision).not.toBe(saved.identity.revision);
    expect(await hostedPublishedContent(BASE, f.fetchAs("alice"))()).toEqual([{ id: "content-filesystem", entries: content.entries }]);
  });

  it("refuses unsaved Entries when the renderer draws saved Entries only", async () => {
    const f = await fixture({ overlay: false });
    const pages = hostedHostPages(BASE, f.fetchAs("alice"));
    const content = project.providers.content.find(provider => provider.id === "content-filesystem")!;
    await expect(pages.read({ pathname: "/", entries: [{ providerId: "content-filesystem", record: content.entries[0]! }], without: [] }, new AbortController().signal))
      .rejects.toMatchObject({ code: "unsupported-capability" });
  });
});
