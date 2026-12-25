import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ContentPersistenceError } from "../../content/library";
import { compileSiteProject } from "../../site-project/compiler";
import { serializeSiteProject } from "../../site-project/model/canonical";
import { loadSampleSiteProject } from "../../test/site-project-fixture";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { activeSiteProjectValidationContext } from "../site-project-manifest";
import { createProductionProviderIntegration, type WorkspaceProviderSet } from "../provider-integration";
import { createTemporaryWorkspaceProviders, type TemporaryWorkspaceProviders } from "../../test/workspace-providers";
import { captureSampleAssetLock } from "../../test/sample-asset-lock";

const sample = () => loadSampleSiteProject(activeSiteProjectValidationContext);
const revision = (project: ReturnType<typeof sample>) => createHash("sha256").update(serializeSiteProject(project), "utf8").digest("hex");

const hosts: TemporaryWorkspaceProviders[] = [];
afterEach(async () => { await Promise.all(hosts.splice(0).map((value) => value.dispose())); });

/** One temporary host project; every integration in a test shares it. */
async function host(): Promise<TemporaryWorkspaceProviders> {
  const value = await createTemporaryWorkspaceProviders();
  hosts.push(value);
  return value;
}

async function integration(project = sample(), current?: TemporaryWorkspaceProviders) {
  return createProductionProviderIntegration({
    project,
    sourceRevision: revision(project),
    createProviders: (current ?? await host()).createProviders,
  });
}

type Domain = "compositions" | "content" | "mappings" | "sitemaps";

/**
 * Make one domain's first initialization fail, at the provider seam the
 * integration actually calls. It is the transport-agnostic equivalent of the
 * injected open failure a store lane would use, and it exercises the same thing:
 * a retry has to re-run the whole graph coherently.
 */
function failFirstInitialization(
  create: TemporaryWorkspaceProviders["createProviders"],
  domain: Domain,
): TemporaryWorkspaceProviders["createProviders"] {
  let fail = true;
  return (workspace) => {
    const set = create(workspace);
    const provider = set[domain];
    return {
      ...set,
      [domain]: {
        ...provider,
        initialization: {
          ...provider.initialization,
          initialize: async () => {
            if (!fail) return provider.initialization.initialize();
            fail = false;
            throw new Error("injected initialization failure");
          },
        },
      },
    } as WorkspaceProviderSet;
  };
}

describe("SiteProject provider integration", () => {
  it("seeds the exact provider graph and compiles the provider-backed snapshot to seven routes", async () => {
    const current = await integration();
    expect(await current.initialization.initialize()).toEqual({ status: "ready" });
    const snapshot = await current.getCurrentSiteProject();
    expect(snapshot.status).toBe("ready");
    if (snapshot.status !== "ready") return;
    expect(snapshot.project.providers.compositions[0]!.records).toHaveLength(6);
    expect(snapshot.project.providers.content[0]!.models).toHaveLength(5);
    expect(snapshot.project.providers.content[0]!.entries).toHaveLength(10);
    expect(snapshot.project.providers.mappings[0]!.records).toHaveLength(4);
    expect(snapshot.project.providers.sitemaps[0]!.records).toHaveLength(1);
    // Sample Studio's own project pins its real seeded images (#695); the
    // default "release" compile policy requires a captured exact-version
    // lock before it will resolve them.
    const { lock } = await captureSampleAssetLock(snapshot.project, activeComponentProvider.catalog);
    const compiled = await compileSiteProject(snapshot.project, { componentCatalog: activeComponentProvider.catalog, assetLock: lock });
    expect(compiled.status).toBe("ready");
    if (compiled.status === "ready") expect(compiled.build.routes).toHaveLength(7);
  });

  it("is idempotent, preserves an authoring edit, and detaches snapshots from the checked-in sample", async () => {
    const current = await integration(); await current.initialization.initialize(); await current.initialization.initialize();
    const before = await current.compositionProviders[0]!.store.get("services-page");
    if (before.status !== "loaded") throw new Error("missing seed");
    await current.compositionProviders[0]!.store.put({ ...before.record, updatedAt: "2026-09-01T00:00:00.000Z", document: { ...before.record.document, name: "Edited services" } });
    expect(await current.initialization.retry()).toEqual({ status: "ready" });
    const snapshot = await current.getCurrentSiteProject();
    expect(snapshot.status).toBe("ready");
    if (snapshot.status !== "ready") return;
    expect(snapshot.project.providers.compositions[0]!.records.find(({ id }) => id === "services-page")!.document.name).toBe("Edited services");
    expect(sample().providers.compositions[0]!.records.find(({ id }) => id === "services-page")!.document.name).toBe("Services page");
  });

  it("preserves newer authoring records and metadata across changed activated source and reload", async () => {
    const project = await host();
    const firstProject = sample();
    const firstRevision = revision(firstProject);
    const first = createProductionProviderIntegration({
      project: firstProject,
      sourceRevision: firstRevision,
      createProviders: project.createProviders,
    });
    expect(await first.initialization.initialize()).toEqual({ status: "ready" });
    const firstServices = await first.compositionProviders[0]!.store.get("services-page");
    if (firstServices.status !== "loaded") throw new Error("missing first revision Composition");
    await first.compositionProviders[0]!.store.put({
      ...firstServices.record,
      updatedAt: "2026-09-01T00:00:00.000Z",
      document: { ...firstServices.record.document, name: "First revision browser edit" },
    });

    const firstReload = createProductionProviderIntegration({
      project: firstProject,
      sourceRevision: firstRevision,
      createProviders: project.createProviders,
    });
    const firstSnapshot = await firstReload.getCurrentSiteProject();
    expect(firstSnapshot).toMatchObject({
      status: "ready",
      project: { providers: { compositions: [{ records: expect.arrayContaining([expect.objectContaining({ document: expect.objectContaining({ name: "First revision browser edit" }) })]) }] } },
    });

    const secondProject = sample();
    secondProject.name = "Second revision source";
    secondProject.providers.compositions[0]!.records.find(({ id }) => id === "services-page")!.document.name = "Second revision services";
    secondProject.providers.content[0]!.entries.find(({ id }) => id === "about-entry")!.values["about-heading-field"] = "Second revision about";
    secondProject.providers.mappings[0]!.records.find(({ id }) => id === "about-page-mapping")!.document.name = "Second revision mapping";
    secondProject.providers.sitemaps[0]!.records[0]!.document.root[0]!.title = "Second revision home";
    const secondRevision = revision(secondProject);
    expect(secondRevision).not.toBe(firstRevision);
    const second = createProductionProviderIntegration({
      project: secondProject,
      sourceRevision: secondRevision,
      createProviders: project.createProviders,
    });
    const secondSnapshot = await second.getCurrentSiteProject();
    expect(secondSnapshot).toEqual(firstSnapshot);
    expect(second.workspace.id).toBe(first.workspace.id);
    expect((await second.workspace.metadata()).baselineRevision).toBe(firstRevision);
  });

  it("rejects a non-canonical source revision before provider initialization", async () => {
    const current = createProductionProviderIntegration({
      project: sample(),
      sourceRevision: "not-a-revision",
      createProviders: (await host()).createProviders,
    });
    expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { phase: "source", retryable: false, message: expect.stringContaining("SHA-256") } });
  });

  it("rejects an explicit project without a canonical source revision", async () => {
    const current = createProductionProviderIntegration({
      project: sample(),
      createProviders: (await host()).createProviders,
    } as unknown as Parameters<typeof createProductionProviderIntegration>[0]);
    expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { phase: "source", retryable: false, message: expect.stringContaining("missing its canonical revision") } });
  });

  it("fails closed before writing any provider directory when workspace seed locking fails", async () => {
    const project = await host();
    const hadOwnLocks = Object.hasOwn(navigator, "locks");
    const priorLocks = navigator.locks;
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request: () => Promise.reject(new Error("locking unavailable")) } });
    let workspaceId: string | undefined;
    try {
      const current = await integration(sample(), project);
      expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { retryable: true, message: expect.stringContaining("locking unavailable") } });
      // The registry record exists — the attempt was recorded before the lock —
      // but not one authoring directory was written.
      workspaceId = current.workspace.id;
    } finally {
      if (hadOwnLocks) Object.defineProperty(navigator, "locks", { configurable: true, value: priorLocks });
      else Reflect.deleteProperty(navigator, "locks");
    }
    expect(workspaceId).toBeDefined();
    expect(await project.storage.missingDirectories(workspaceId!)).toEqual(["compositions", "content", "mappings", "sitemaps"]);
  });

  it("rejects a portable static-only graph that cannot back every browser authoring workspace", async () => {
    const project = sample();
    const root = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
    const about = root.children.find(({ id }) => id === "about-node")!;
    about.source = { kind: "composition", ref: { providerId: "files", recordId: "about-page" } };
    root.source = { kind: "composition", ref: { providerId: "files", recordId: "home-page" } };
    root.children.find(({ id }) => id === "services-node")!.source = { kind: "composition", ref: { providerId: "files", recordId: "services-page" } };
    root.children.find(({ id }) => id === "journal-node")!.children = [];
    project.providers.content = [];
    project.providers.mappings = [];
    const current = createProductionProviderIntegration({
      project,
      sourceRevision: revision(project),
      createProviders: (await host()).createProviders,
    });
    expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { phase: "source", retryable: false, message: expect.stringContaining("content") } });
  });

  it.each(["compositions", "content", "mappings", "sitemaps"] as const)("recovers a %s phase failure without false readiness", async (domain) => {
    const project = await host();
    const current = createProductionProviderIntegration({ project: sample(), sourceRevision: revision(sample()), createProviders: failFirstInitialization(project.createProviders, domain) });
    expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { retryable: true } });
    expect(await current.initialization.retry()).toEqual({ status: "ready" });
    expect(await current.getCurrentSiteProject()).toMatchObject({ status: "ready" });
  });

  it("opens the whole site through retry after the first initialization failed", async () => {
    const project = await host();
    const current = createProductionProviderIntegration({ project: sample(), sourceRevision: revision(sample()), createProviders: failFirstInitialization(project.createProviders, "compositions") });
    expect(await current.initialization.initialize()).toMatchObject({ status: "error" });
    expect(await current.initialization.retry()).toEqual({ status: "ready" });
    const snapshot = await current.getCurrentSiteProject();
    expect(snapshot).toMatchObject({ status: "ready" });
    if (snapshot.status !== "ready") return;
    const { compositions, content, mappings, sitemaps } = snapshot.project.providers;
    expect([compositions[0]!.records.length, content[0]!.models.length, content[0]!.entries.length, mappings[0]!.records.length, sitemaps[0]!.records.length]).toEqual([6, 5, 10, 4, 1]);
  });

  it.each(["composer", "content", "mapping", "sitemapper"] as const)("converges when %s boots first", async (first) => {
    const current = await integration();
    const outcome = first === "composer" ? await current.compositionProviders[0]!.initialization.initialize()
      : first === "content" ? await current.contentProvider.initialization.initialize()
        : first === "mapping" ? await current.mappingProvider.initialization.initialize()
          : await current.sitemapProvider.initialization.initialize();
    expect(outcome.status).toBe("ready");
    expect(await current.getCurrentSiteProject()).toMatchObject({ status: "ready" });
  });

  it("rejects in-place startFresh and creates a separately selected complete workspace on reset", async () => {
    const current = await integration(); await current.initialization.initialize();
    const [fresh, concurrent] = await Promise.all([current.initialization.startFresh(), current.initialization.initialize()]);
    expect(fresh).toMatchObject({ status: "error", error: { code: "reset-required" } }); expect(concurrent).toEqual({ status: "ready" });
    const next = await current.workspace.reset();
    expect(next.workspace.id).not.toBe(current.workspace.id);
    const snapshot = await next.getCurrentSiteProject();
    expect(snapshot).toMatchObject({ status: "ready", project: { providers: { compositions: [{ records: expect.arrayContaining([expect.objectContaining({ id: "site-frame" })]) }], sitemaps: [{ records: [expect.objectContaining({ id: "sample-studio-sitemap" })] }] } } });
  });

  it("returns a recoverable unavailable state for a null development source", async () => {
    const current = createProductionProviderIntegration({ project: null, createProviders: (await host()).createProviders });
    expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { phase: "source", retryable: true } });
    expect(await current.getCurrentSiteProject()).toMatchObject({ status: "error", error: { message: expect.stringContaining("The site of this project has not been generated.") } });
  });

  it("never reaches ready when a Single model seed contains multiple Entries", async () => {
    const invalid = sample(); const content = invalid.providers.content[0]!; const entry = content.entries.find(({ modelId }) => modelId === "about-content")!;
    content.entries.push({ ...structuredClone(entry), id: "about-entry-duplicate" });
    const current = createProductionProviderIntegration({ project: invalid, sourceRevision: revision(invalid), createProviders: (await host()).createProviders });
    expect(await current.initialization.initialize()).toMatchObject({ status: "error", error: { phase: "source", retryable: false, message: expect.stringContaining("at most one Entry") } });
  });

  it("refuses a snapshot whose Sitemap references a Composition an author deleted", async () => {
    const host_ = await host();
    const project = sample(); const projectRevision = revision(project);
    const prior = createProductionProviderIntegration({ project, sourceRevision: projectRevision, createProviders: host_.createProviders });
    expect(await prior.compositionProviders[0]!.initialization.initialize()).toMatchObject({ status: "ready" });
    expect(await prior.compositionProviders[0]!.store.delete("services-page")).toBe(true);

    const current = createProductionProviderIntegration({ project, sourceRevision: projectRevision, createProviders: host_.createProviders });
    expect(await current.getCurrentSiteProject()).toMatchObject({ status: "error" });
  });

  it("refuses a snapshot whose live Sitemap references a Mapping that is not there", async () => {
    const host_ = await host();
    const project = sample();
    const projectRevision = revision(project);
    const prior = createProductionProviderIntegration({ project, sourceRevision: projectRevision, createProviders: host_.createProviders });
    expect(await prior.sitemapProvider.initialization.initialize()).toMatchObject({ status: "ready" });
    const loaded = await prior.sitemapProvider.store.get("sample-studio-sitemap");
    if (loaded.status !== "loaded") throw new Error("missing live Sitemap");
    const live = structuredClone(loaded.record);
    const about = live.document.root[0]!.children.find(({ id }) => id === "about-node")!;
    if (about.source.kind !== "mapping") throw new Error("expected Mapping source");
    about.source.ref.recordId = "missing-mapping";
    await prior.sitemapProvider.store.put(live);
    const current = createProductionProviderIntegration({ project, sourceRevision: projectRevision, createProviders: host_.createProviders });
    expect(await current.getCurrentSiteProject()).toMatchObject({ status: "error", error: { phase: "snapshot", message: expect.stringContaining("missing-mapping") } });
  });

  it("exposes and snapshots exactly the declared Composition provider set", async () => {
    const current = await integration();
    expect(current.compositionProviders.map(({ descriptor }) => descriptor.id)).toEqual(["files"]);
    const snapshot = await current.getCurrentSiteProject();
    expect(snapshot.status).toBe("ready");
    if (snapshot.status !== "ready") return;
    expect(snapshot.project.providers.compositions.map(({ id }) => id)).toEqual(["files"]);
  });

  it("preserves a non-retryable Content failure through both the initialize and retry wrappers", async () => {
    const project = await host();
    const refuse = async () => ({
      status: "error" as const,
      error: new ContentPersistenceError("initialize", "unsupported-version", "Content storage is newer than this build.", false),
    });
    const current = createProductionProviderIntegration({
      project: sample(),
      sourceRevision: revision(sample()),
      createProviders: (workspace) => {
        const set = project.createProviders(workspace);
        return { ...set, content: { ...set.content, initialization: { ...set.content.initialization, initialize: refuse, retry: refuse } } };
      },
    });
    expect(await current.contentProvider.initialization.initialize()).toMatchObject({ status: "error", error: { retryable: false, message: expect.stringContaining("newer") } });
    expect(await current.contentProvider.initialization.retry()).toMatchObject({ status: "error", error: { retryable: false, message: expect.stringContaining("newer") } });
  });
});
