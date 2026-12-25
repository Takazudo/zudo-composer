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
import { createHostedWorkspaceProviders } from "../providers";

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

  beforeAll(async () => {
    const host = await loadHostContext({ workspaceRoot: resolve(repositoryRoot, DEMO_EDITOR_HOSTS.sample), env: {} });
    const validated = validateSiteProject(JSON.parse(await readFile(resolve(host.workspaceRoot, "site-project.json"), "utf8")), { componentPack: host.pack.manifest });
    if (!validated.ok) throw new Error("sample project is invalid");
    project = validated.project;
    vi.resetModules();
    vi.doMock("virtual:zudo-composer-pack", () => ({ componentPack: host.pack }));
    vi.doMock("virtual:site-project-source", () => ({ default: null, siteProject: null, siteProjectRevision: null, deliverySource: { status: "no-active" } }));
    createIntegration = (await import("../../../app/provider-integration")).createProductionProviderIntegration;
  });
  afterAll(() => {
    vi.doUnmock("virtual:zudo-composer-pack");
    vi.doUnmock("virtual:site-project-source");
    vi.resetModules();
  });

  async function fixture() {
    const content = project.providers.content.find(provider => provider.id === "content-filesystem")!;
    const server = createHostedAuthoringServer({
      db: sqliteD1(), basePath: BASE,
      seed: async () => ({ content: await contentRecordsFromSeed({ models: content.models, entries: content.entries }) }),
      authorize: async request => ({ actorId: request.headers.get("x-test-actor") ?? "anonymous" }),
      providers: { workspaceId: "sample-hosted" },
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
    return { server, open };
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
});
