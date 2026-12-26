import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { computeSiteProjectRevision } from "../../app/empty-site-project";
import { createProductionProviderIntegration } from "../../app/provider-integration";
import { ASSET_SCHEMA_VERSION, type AssetSnapshot } from "../../assets/model";
import type { EntryLifecycle } from "../../app/studio/entry-actions";
import type { TransactionalContentStore } from "../../content/storage/filesystem/transactional-store";
import { activeComponentProvider } from "../../features/composer/active-pack";
import type { RecordTransactionSnapshot } from "../../shared/node-fs/record-transaction";
import { loadSampleSiteProjectWithAssetLock } from "../../test/sample-asset-lock";
import { createDemoAsset } from "../assets";
import type { Kept, KeptWorkspace } from "../kept";
import { createDemoWorkspaceProviders } from "../workspaces";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

const { project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
const noFiles: AssetSnapshot = { schemaVersion: ASSET_SCHEMA_VERSION, mutationToken: "0".repeat(64), records: [], folders: [] };
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
const picture = { name: "new.png", type: "image/png", arrayBuffer: async () => PNG.slice().buffer } as unknown as Blob & { name: string };

/** One browser: what its tabs share, as IndexedDB and Web Locks do it. */
function browser() {
  const parts = new Map<string, unknown>();
  const files = new Map<string, Uint8Array>();
  let queue: Promise<unknown> = Promise.resolve();
  let full = false;
  const put = (name: string, value: unknown) => { if (full) throw new Error("This browser has no room to keep the change."); parts.set(name, structuredClone(value)); };
  const part = <T>(name: string): Kept<T> => ({
    alone: (work) => { const run = queue.then(work); queue = run.catch(() => undefined); return run; },
    read: async () => structuredClone(parts.get(name)) as T | undefined,
    write: async (value) => put(name, value),
  });
  const kept: KeptWorkspace = {
    content: part("content"),
    assets: {
      ...part<AssetSnapshot>("assets"),
      write: async (value, added = new Map()) => {
        put("assets", value);
        for (const [checksum, data] of added) files.set(checksum, data);
        const named = value.records.flatMap(({ document }) => document.versions.map(({ checksum }) => checksum));
        for (const checksum of files.keys()) if (!named.includes(checksum)) files.delete(checksum);
      },
      file: async (checksum) => files.get(checksum),
    },
  };
  return { kept, parts, files, fill: () => { full = true; } };
}

/** One load of the editor. */
async function open(kept: KeptWorkspace) {
  const assets = await createDemoAsset({ snapshot: noFiles, bytes: {} }, kept.assets);
  const createProviders = createDemoWorkspaceProviders(kept);
  const integration = createProductionProviderIntegration({ project, sourceRevision: await computeSiteProjectRevision(project), createProviders, assetProvider: assets.provider });
  expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
  return { content: integration.contentProvider.store as unknown as TransactionalContentStore & EntryLifecycle, assets, reset: createProviders.startOver };
}

describe("what a demo's visitor saved", () => {
  const article = project.providers.content[0]!.entries.find((entry) => entry.modelId === "journal-articles")!;
  const heading = "article-heading-field";
  const rename = async ({ content }: Awaited<ReturnType<typeof open>>, title: string) => {
    const before = await content.readAll();
    const entry = structuredClone(before.entries.find(({ id }) => id === article.id)!);
    entry.values = { ...entry.values, [heading]: title };
    await content.transact({ expectedMutationToken: before.mutationToken, operations: [{ kind: "put-entry", record: entry }] });
  };
  const titleIn = async ({ content }: Awaited<ReturnType<typeof open>>) => (await content.readAll()).entries.find(({ id }) => id === article.id)?.values[heading];

  it("is there in another tab and after a reload, and a visitor who only looks keeps nothing", async () => {
    const { kept, parts } = browser();
    const first = await open(kept);
    const second = await open(kept);
    expect(parts.size).toBe(0);
    const outdated = (await second.content.readAll()).mutationToken;
    await rename(first, "Kept");
    expect(await titleIn(second)).toBe("Kept");
    await expect(second.content.transact({ expectedMutationToken: outdated, operations: [] })).rejects.toMatchObject({ code: "conflict" });
    expect(await titleIn(await open(kept))).toBe("Kept");
  });

  it("stays in the trash", async () => {
    const { kept } = browser();
    const { content } = await open(kept);
    const model = project.providers.content[0]!.models.find(({ id }) => id === article.modelId)!;
    const entry = { ...structuredClone(article), id: "spare", lifecycle: "draft" as const, values: { ...article.values, "article-slug-field": "spare" } };
    const { mutationToken } = await content.readAll();
    await content.transact({ expectedMutationToken: mutationToken, operations: [{ kind: "put-entry", record: entry }] });
    const { generation } = (await content.readAll()).entries.find(({ id }) => id === "spare")!;
    await content.trashSourceEntry({ entry: { providerId: "content-filesystem", modelId: model.id, recordId: "spare" }, expectedGeneration: generation });
    const reloaded = await open(kept);
    expect((await reloaded.content.readAll()).entries.some(({ id }) => id === "spare")).toBe(false);
    expect((await reloaded.content.listSourceTrash(model.id)).map(({ recordId }) => recordId)).toEqual(["spare"]);
  });

  it("gives way to the demo's own content where this build cannot read it, and the uploads stay", async () => {
    const { kept, parts } = browser();
    const first = await open(kept);
    await rename(first, "Kept");
    await first.assets.provider.store.upload(picture);
    const stored = parts.get("content") as RecordTransactionSnapshot;
    parts.set("content", { ...stored, records: stored.records.map((record) => ({ ...record, json: "{}" })) });
    const reloaded = await open(kept);
    expect(await titleIn(reloaded)).toBe(article.values[heading]);
    await rename(reloaded, "Kept again");
    expect(await titleIn(await open(kept))).toBe("Kept again");
    expect(await reloaded.assets.provider.store.list()).toHaveLength(1);
  });

  it("includes uploads with their bytes, unless the browser has no room for them", async () => {
    const { kept, fill } = browser();
    const first = await open(kept);
    const second = await open(kept);
    const uploaded = await first.assets.provider.store.upload(picture);
    const { url } = uploaded.document.versions[0]!;
    for (const tab of [second, await open(kept)]) {
      expect((await tab.assets.provider.store.list()).map(({ id }) => id)).toEqual([uploaded.id]);
      expect(tab.assets.readUrl(url)?.bytes).toEqual(PNG);
    }
    fill();
    await expect(second.assets.provider.store.updateMetadata(uploaded.id, { note: "Too much" }, { expectedRevision: uploaded.revision })).rejects.toThrow("no room");
    expect((await second.assets.provider.store.snapshot()).records[0]!.document.note).toBe(uploaded.document.note);
  });

  it("is gone after a reset, and an open tab cannot bring it back", async () => {
    const { kept, files } = browser();
    const first = await open(kept);
    await rename(first, "Kept");
    await first.assets.provider.store.upload(picture);
    const second = await open(kept);
    expect(files.size).toBe(1);
    await first.assets.startOver();
    await first.reset();
    expect(files.size).toBe(0);
    for (const tab of [first, second, await open(kept)]) {
      expect(await titleIn(tab)).toBe(article.values[heading]);
      expect(await tab.assets.provider.store.list({ state: "all" })).toEqual([]);
    }
    const uploaded = await second.assets.provider.store.upload(picture);
    const reloaded = await open(kept);
    expect(reloaded.assets.readUrl(uploaded.document.versions[0]!.url)?.bytes).toEqual(PNG);
    expect(await titleIn(reloaded)).toBe(article.values[heading]);
  });
});
