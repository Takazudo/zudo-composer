import { describe, expect, it, vi } from "vitest";
import { compileWithCapturedAsset } from "../compile";
import { createProjectAssetUsageInspection } from "../usage";
import type { VersionedAssetStore } from "../../../assets/library";
import { createComponentCatalog } from "../../../composer/model/types";
import { componentCatalog, project, entry } from "../../compiler/__tests__/fixtures";
import { resolveSiteProjectAsset } from "../impact";
import { compileSiteProject } from "../../compiler";
import { createAssetRecord, assetVersionUrl, assetPinKey, type AssetVersionRef } from "../../../assets";
import type { AssetReferenceLock } from "../../../assets/references";
const checksum = "a".repeat(64);
const catalog = createComponentCatalog({ kind: "zudo-composer/component-pack", contractVersion: 2, packId: "test", packVersion: "1", components: [{ ...componentCatalog.get("leaf")!, fields: [
  { prop: "title", label: "Title", schema: { type: "string" }, editor: { kind: "text" } },
  { prop: "href", label: "Link", schema: { type: "string" }, editor: { kind: "text" } },
  { prop: "src", label: "Source", schema: { type: "string" }, editor: { kind: "text" } },
  { prop: "body", label: "Markdown", schema: { type: "string" }, editor: { kind: "text", mode: "markdown-source" } },
  { prop: "cards", label: "Cards", schema: { type: "array", items: { schema: { type: "object", fields: [{ key: "src", label: "Image", schema: { type: "string" }, editor: { kind: "text" } }] }, editor: { kind: "group" } } }, editor: { kind: "list" } },
] }] });
const lock: AssetReferenceLock = { schemaVersion: 1, providerId: "asset-files", mutationToken: "b".repeat(64), pins: [{ providerId: "asset-files", assetId: "asset", versionId: checksum, checksum, mimeType: "image/png", byteLength: 12, url: assetVersionUrl(checksum, "image/png"), metadataRevision: 1, headVersionId: checksum }] };
describe("provider-qualified assets impact", () => {
  it("rewrites a composition src authoring URL with its lock and indexes the reference", () => {
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.src = "/uploaded-assets/asset-asset";
    const result = resolveSiteProjectAsset(value, catalog, { lock });
    expect(result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.src).toBe(lock.pins[0]!.url);
    expect(result.index.references).toContainEqual(expect.objectContaining({
      ref: { providerId: "asset-files", assetId: "asset" },
      location: expect.objectContaining({ domain: "compositions", property: "src" }),
    }));
  });

  it("captures and compiles identityless URLs with the actual provider and guards boundary changes", async () => {
    const value = project(); value.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = "/uploaded-assets/asset-asset";
    const record = createAssetRecord({ fileName: "image.png", checksum, byteLength: 12, mimeType: "image/png" }, { id: "asset" });
    const snapshot = { schemaVersion: 1 as const, mutationToken: "b".repeat(64), folders: [], records: [record] };
    const pin = { ...lock.pins[0]!, providerId: "custom-assets" };
    const resolveVersion = vi.fn(async (ref) => { expect(ref.providerId).toBe("custom-assets"); const { metadataRevision, headVersionId, ...exact } = pin; expect(metadataRevision).toBe(1); expect(headVersionId).toBe(checksum); return exact; });
    const store = { provider: { id: "custom-assets" }, snapshot: async () => structuredClone(snapshot), mutationToken: async () => snapshot.mutationToken, resolveVersion, pinManifest: async (refs: readonly AssetVersionRef[]) => ({ schemaVersion: 1 as const, pins: (await Promise.all(refs.map((ref) => resolveVersion(ref)))).sort((a, b) => assetPinKey(a) < assetPinKey(b) ? -1 : 1) }) } as unknown as VersionedAssetStore;
    const result = await compileWithCapturedAsset(value, { catalog, assetStore: store });
    expect(result.status).toBe("ready");
    expect(result.consistency).toBe("detached");
    const guardedStore = { ...store, snapshot: vi.fn(async () => { throw new Error("Must not recapture snapshot"); }) };
    const isCaptureCurrent = vi.fn(async () => true);
    expect(await compileWithCapturedAsset(value, { catalog, assetStore: guardedStore, snapshot, isCaptureCurrent })).toMatchObject({ status: "ready", consistency: "captured" });
    expect(guardedStore.snapshot).not.toHaveBeenCalled(); expect(isCaptureCurrent).toHaveBeenCalledTimes(2);
    if (result.status === "ready") expect(result.build.routes[0]!.composition.document.root[0]!.props.href).toBe(pin.url);
    const inspection = await createProjectAssetUsageInspection({ readProject: async () => value, catalog, assetStore: store }).read();
    expect(inspection.index.complete).toBe(true);
    expect(inspection.index.references.every(({ ref }) => ref.providerId === "custom-assets")).toBe(true);
    expect((await compileWithCapturedAsset(value, { catalog, assetStore: store, checkBaseline: async () => false })).status).toBe("blocked");
    expect((await compileWithCapturedAsset(value, { catalog, assetStore: store, checkBaseline: async () => { snapshot.mutationToken = "c".repeat(64); return true; } })).status).toBe("blocked");
    resolveVersion.mockRejectedValue(new Error("Corrupt bytes"));
    expect((await compileWithCapturedAsset(value, { catalog, assetStore: store })).status).toBe("blocked");
  });
  it.each(["/uploaded-assets/asset-bad?query", "raw /uploaded-assets/asset-asset"])("blocks unsupported managed text before release: %s", async (href) => {
    const value = project(); value.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = href;
    expect((await compileSiteProject(value, { componentCatalog: catalog, assetLock: lock })).status).toBe("blocked");
  });
  it("indexes typed Content and nested declared props, preserving arbitrary text and external URLs", () => {
    const value = project(); const model = value.providers.content[0]!.models[0]!;
    model.document.fields.push({ id: "hero", key: "hero", label: "Hero", required: false, kind: "asset-use", use: "image" });
    const record = entry("one"); record.values.hero = { kind: "image", asset: { providerId: "asset-files", assetId: "asset" }, alt: "Context", decorative: false, caption: "" }; value.providers.content[0]!.entries.push(record);
    const props = value.providers.compositions[0]!.records[0]!.document.root[0]!.props;
    props.href = "/uploaded-assets/asset-asset"; props.body = "![image](/uploaded-assets/asset-asset) [external](https://example.com/external)";
    props.cards = [{ src: "/uploaded-assets/asset-asset" }]; props.title = "ordinary text /uploaded-assets/asset-asset";
    const result = resolveSiteProjectAsset(value, catalog, { lock });
    expect(result.index.references).toHaveLength(4); expect(result.index.complete).toBe(false);
    expect(result.index.references).toContainEqual(expect.objectContaining({ location: expect.objectContaining({ domain: "content", providerId: "content-filesystem", recordId: "one", fieldId: "hero", valuePath: ["asset"] }) }));
    const output = result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props;
    expect(output.href).toBe(lock.pins[0]!.url); expect(output.title).toBe(props.title); expect(output.body).toContain("https://example.com/external");
    expect(props.href).toBe("/uploaded-assets/asset-asset");
  });
  it("requires a lock for managed release output and pins supported properties without latest lookups", async () => {
    const value = project(); value.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = "/uploaded-assets/asset-asset";
    expect((await compileSiteProject(value, { componentCatalog: catalog })).status).toBe("blocked");
    const result = await compileSiteProject(value, { componentCatalog: catalog, assetLock: lock });
    expect(result.status).toBe("ready"); if (result.status !== "ready") return;
    expect(result.build.routes[0]!.composition.document.root[0]!.props.href).toBe(lock.pins[0]!.url);
    const assets = createAssetRecord({ fileName: "image.png", checksum, byteLength: 12, mimeType: "image/png" }, { id: "asset" });
    const index = resolveSiteProjectAsset(value, catalog, { providerId: "asset-files", snapshot: { schemaVersion: 1, mutationToken: "b".repeat(64), folders: [], records: [assets] }, routes: result.build.routes }).index;
    expect(index.references.some(({ location }) => location.domain === "materialization" && location.pathname === "/")).toBe(true);
    const rendered = result.build.routes[0]!;
    rendered.materializationSources = [{ renderedNodeId: rendered.composition.document.root[0]!.id, providerId: "files", recordId: "card-source", nodeId: "original-link", attachmentId: "cards", entries: [{ providerId: "content-filesystem", modelId: "articles", recordId: "one" }] }];
    const mapped = resolveSiteProjectAsset(value, catalog, { lock, routes: [rendered] }).index.references.find(({ location }) => location.domain === "materialization")!;
    expect(mapped.location).toMatchObject({ recordId: "card-source", nodeId: "original-link", attachmentId: "cards", entries: [{ recordId: "one" }] });
  });
});
describe("schema.format url declarations", () => {
  const urlFormatCatalog = createComponentCatalog({ kind: "zudo-composer/component-pack", contractVersion: 2, packId: "test", packVersion: "1", components: [{ ...componentCatalog.get("leaf")!, fields: [
    { prop: "title", label: "Title", schema: { type: "string" }, editor: { kind: "text" } },
    { prop: "src1", label: "Source", schema: { type: "string", format: "url" }, editor: { kind: "text" } },
    { prop: "link", label: "Link", schema: { type: "object", fields: [{ key: "target", label: "Target", schema: { type: "string", format: "url" }, editor: { kind: "text" } }] }, editor: { kind: "group" } },
    { prop: "gallery", label: "Gallery", schema: { type: "array", items: { schema: { type: "string", format: "url" }, editor: { kind: "text" } } }, editor: { kind: "list" } },
    { prop: "pins", label: "Pins", schema: { type: "tuple", items: [{ label: "Primary", schema: { type: "string", format: "url" }, editor: { kind: "text" } }, { label: "Note", schema: { type: "string" }, editor: { kind: "text" } }] }, editor: { kind: "tuple" } },
  ] }] });
  const plainCatalog = createComponentCatalog({ kind: "zudo-composer/component-pack", contractVersion: 2, packId: "test", packVersion: "1", components: [{ ...componentCatalog.get("leaf")!, fields: [
    { prop: "title", label: "Title", schema: { type: "string" }, editor: { kind: "text" } },
    { prop: "src1", label: "Source", schema: { type: "string" }, editor: { kind: "text" } },
  ] }] });
  it("pins a declared top-level prop whose schema declares format url", () => {
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.src1 = "/uploaded-assets/asset-asset";
    const result = resolveSiteProjectAsset(value, urlFormatCatalog, { lock });
    expect(result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.src1).toBe(lock.pins[0]!.url);
    expect(result.index.complete).toBe(true);
  });
  it("pins a declared object sub-field whose schema declares format url", () => {
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.link = { target: "/uploaded-assets/asset-asset" };
    const result = resolveSiteProjectAsset(value, urlFormatCatalog, { lock });
    const link = result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.link as { target: string };
    expect(link.target).toBe(lock.pins[0]!.url);
    expect(result.index.complete).toBe(true);
  });
  it("pins a declared array item whose schema declares format url", () => {
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.gallery = ["/uploaded-assets/asset-asset"];
    const result = resolveSiteProjectAsset(value, urlFormatCatalog, { lock });
    const gallery = result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.gallery as string[];
    expect(gallery[0]).toBe(lock.pins[0]!.url);
    expect(result.index.complete).toBe(true);
  });
  it("pins a declared tuple item whose schema declares format url", () => {
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.pins = ["/uploaded-assets/asset-asset", "plain note"];
    const result = resolveSiteProjectAsset(value, urlFormatCatalog, { lock });
    const pins = result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.pins as string[];
    expect(pins[0]).toBe(lock.pins[0]!.url);
    expect(pins[1]).toBe("plain note");
    expect(result.index.complete).toBe(true);
  });
  it("leaves an undeclared src1 advisory and incomplete", () => {
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.src1 = "/uploaded-assets/asset-asset";
    const result = resolveSiteProjectAsset(value, plainCatalog, { lock });
    expect(result.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.src1).toBe("/uploaded-assets/asset-asset");
    expect(result.index.complete).toBe(false);
    expect(result.index.advisory).toContainEqual(expect.objectContaining({ value: "/uploaded-assets/asset-asset" }));
  });
});

it("preserves exact versions and fences invalid pins in declared Content uses", () => {
  const value = project();
  const provider = value.providers.content[0]!;
  provider.models[0]!.document.fields.push({ id: "hero", key: "hero", label: "Hero", required: false, kind: "asset-use", use: "image" });
  const record = entry("one");
  const asset = { providerId: "asset-files", assetId: "hero", versionId: checksum };
  record.values.hero = { kind: "image", asset, alt: "Context", decorative: false, caption: "" };
  provider.entries.push(record);
  const captured = resolveSiteProjectAsset(value, catalog);
  expect(captured.index.references).toContainEqual(expect.objectContaining({ ref: asset }));
  asset.versionId = "invalid";
  expect(resolveSiteProjectAsset(value, catalog).index.complete).toBe(false);
});
