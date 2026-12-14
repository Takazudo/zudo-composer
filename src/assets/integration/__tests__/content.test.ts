import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTENT_PROVIDERS, createContentModelRecord, createContentEntryRecord } from "../../../content";
import { createFilesystemContentStore } from "../../../content/storage/filesystem";
import type { ContentProvider } from "../../../content";
import { createAssetContentServices, type AssetUse } from "../content";
const completeImpact = { read: async () => ({ revision: "captured-project", index: { complete: true, references: [], advisory: [] } }), isCurrent: async () => true };

const sandboxes: string[] = [];
afterEach(async () => {
  await Promise.all(sandboxes.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function content(): Promise<ContentProvider> {
  const model = createContentModelRecord({ name: "Resources", kind: "collection", fields: [
    { id: "download", key: "download", label: "Download", kind: "asset-use", use: "download", required: false },
    { id: "hero", key: "hero", label: "Hero", kind: "asset-use", use: "image", required: false },
    { id: "links", key: "links", label: "Links", kind: "list", item: { kind: "asset-use", use: "link" }, required: false },
    { id: "nested", key: "nested", label: "Nested", kind: "object", required: false, fields: [{ id: "card", key: "card", label: "Card", required: false, kind: "asset-use", use: "card" }] },
  ] }, { id: "resources" });
  const entries = Array.from({ length: 40 }, (_, index) => createContentEntryRecord(model.id, { nested: {} }, { id: `entry-${index}` }));
  const contentRoot = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "zudo-asset-content-")));
  sandboxes.push(contentRoot);
  const store = await createFilesystemContentStore({ contentRoot });
  await store.seed({ models: [model], entries });
  const initialize = async () => ({ status: "ready" as const, models: await store.listModels() });
  return { descriptor: CONTENT_PROVIDERS.filesystem, store, initialization: { initialize, retry: initialize, startFresh: initialize } };
}
describe("injected complete Assets / Content integration", () => {
  it("fails closed without full-project inspection and exposes non-Content impacts", async () => {
    const provider = await content(), asset = { providerId: "asset-files", assetId: "hero" };
    const absent = createAssetContentServices([provider], async () => undefined);
    expect((await absent.scan(asset)).status).toBe("incomplete");
    const impact = { ...completeImpact, read: async () => ({ revision: "project", index: { complete: true, references: [{ ref: { ...asset, versionId: "old-pin" }, location: { domain: "compositions" as const, providerId: "files", recordId: "page", nodeId: "image", property: "src", valuePath: ["src"] } }], advisory: [] } }) };
    const service = createAssetContentServices([provider], async () => undefined, undefined, impact);
    expect(await service.scan(asset)).toMatchObject({ status: "complete", additionalLocations: [{ versionId: "old-pin", location: { domain: "compositions", recordId: "page", nodeId: "image" } }] });
  });
  it("coalesces inspector and dialog scans for an asset/event while execution can force a fresh check", async () => {
    const provider = await content(); const read = vi.spyOn(provider.store, "readAll");
    let emit!: () => void; const flush = vi.fn(async () => undefined);
    const service = createAssetContentServices([provider], flush, (listener) => { emit = listener; return () => undefined; }, completeImpact);
    const stopInspector = service.subscribeChanges(() => undefined), stopDialog = service.subscribeChanges(() => undefined);
    const asset = { providerId: "asset-files", assetId: "hero" };
    try {
      const inspector = service.scan(asset), dialog = service.scan(asset);
      expect(inspector).toBe(dialog); await inspector;
      // One graph capture reads a snapshot and verifies its token with a second read.
      expect(service.scan(asset)).toBe(inspector); expect(read).toHaveBeenCalledTimes(2); expect(flush).toHaveBeenCalledTimes(1);
      emit(); const next = service.scan(asset); expect(service.scan(asset)).toBe(next); await next;
      expect(read).toHaveBeenCalledTimes(4); expect(flush).toHaveBeenCalledTimes(2); await service.scan(asset, true);
      expect(read).toHaveBeenCalledTimes(6); expect(flush).toHaveBeenCalledTimes(3);
    } finally { stopInspector(); stopDialog(); }
  });
  it("shares one lazy event subscription without reading Content and releases it at zero consumers", async () => {
    const provider = await content(); const read = vi.spyOn(provider.store, "readAll");
    let emit!: () => void; const detach = vi.fn();
    const subscribe = vi.fn((listener: () => void) => { emit = listener; return detach; });
    const service = createAssetContentServices([provider], async () => undefined, subscribe);
    expect(subscribe).not.toHaveBeenCalled();
    const inspector = vi.fn(), dialog = vi.fn();
    const stopInspector = service.subscribeChanges(inspector), stopDialog = service.subscribeChanges(dialog);
    expect(subscribe).toHaveBeenCalledTimes(1); emit();
    expect(inspector).toHaveBeenCalledTimes(1); expect(dialog).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    stopInspector(); expect(detach).not.toHaveBeenCalled(); emit();
    expect(inspector).toHaveBeenCalledTimes(1); expect(dialog).toHaveBeenCalledTimes(2);
    stopDialog(); stopDialog(); expect(detach).toHaveBeenCalledTimes(1);
    const stopAgain = service.subscribeChanges(inspector); expect(subscribe).toHaveBeenCalledTimes(2);
    stopAgain(); expect(detach).toHaveBeenCalledTimes(2); expect(read).not.toHaveBeenCalled();
  });
  it("persists image/link/card/download presentation through Content CAS without storing Assets notes", async () => {
    const provider = await content(); const service = createAssetContentServices([provider], async () => ({ status: "ready" }), undefined, completeImpact);
    const asset = { providerId: "asset-files", assetId: "hero" };
    const values: AssetUse[] = [{ kind: "download", asset, label: "Get archive", showSize: true, showType: false }, { kind: "image", asset, alt: "Contextual image", decorative: false, caption: "A caption" }, { kind: "link", asset, label: "Download guide" }, { kind: "card", asset, title: "Resource card", description: "Per-use card description" }];
    for (const value of values) {
      const target = (await service.targets()).find((item) => item.entryId === "entry-39" && item.kind === value.kind)!;
      expect(target).toBeDefined(); await service.insert(target, value);
    }
    const scan = await service.scan(asset);
    expect(scan.status).toBe("complete"); expect(scan.locations).toHaveLength(4);
    expect(scan.locations.find((location) => location.use.kind === "card")).toMatchObject({ fieldId: "nested", valuePath: ["card"], entryId: "entry-39" });
    expect(scan.locations.find((location) => location.use.kind === "link")).toMatchObject({ fieldId: "links", valuePath: [0] });
    expect(await service.isCurrent(scan)).toBe(true);
    const target = (await service.targets()).find((item) => item.entryId === "entry-39" && item.kind === "image")!;
    await service.insert(target, values[1]!);
    expect(await service.isCurrent(scan)).toBe(false);
    await expect(service.insert(target, values[1]!)).rejects.toThrow("Content changed");
  });
  it("does not claim authoritative absence with missing providers or pending save failures", async () => {
    const asset = { providerId: "asset-files", assetId: "hero" };
    expect((await createAssetContentServices([], async () => undefined).scan(asset)).status).toBe("unavailable");
    const provider = await content();
    expect((await createAssetContentServices([provider], async () => ({ status: "failed" })).scan(asset)).status).toBe("unavailable");
  });
  it("rejects forged paths and presentation schemas without changing Content", async () => {
    const provider = await content();
    const service = createAssetContentServices([provider], async () => ({ status: "ready" }));
    const target = (await service.targets()).find((item) => item.kind === "image")!;
    const value: AssetUse = { kind: "image", asset: { providerId: "asset-files", assetId: "hero" }, alt: "Context", decorative: false, caption: "" };
    const before = await provider.store.readAll();
    await expect(service.insert({ ...target, valuePath: ["__proto__"] }, value)).rejects.toThrow("Invalid nested");
    await expect(service.insert({ ...target, fieldId: "nested" }, value)).rejects.toThrow("destination schema");
    expect(await provider.store.readAll()).toEqual(before);
  });
});
