import { createHash, webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ASSET_PROVIDERS } from "../../assets/library";
import { assetVersionUrl } from "../../assets/model";
import { createComponentCatalog } from "../../composer/model/types";
import { releaseJson } from "../../site-project/api/review";
import { componentCatalog, project } from "../../site-project/compiler/__tests__/fixtures";
import { serializeSiteProject } from "../../site-project/model/canonical";
import { compileStagedPreview } from "./staged-preview";

beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const value = project();
  const catalog = createComponentCatalog({
    ...componentCatalog.pack,
    components: [{ ...componentCatalog.get("leaf")!, fields: [
      { prop: "title", label: "Title", schema: { type: "string" }, editor: { kind: "text" } },
      { prop: "src", label: "Image", schema: { type: "string" }, editor: { kind: "text" } },
    ] }],
  });
  value.providers.compositions[0]!.records[0]!.document.root[0]!.props.src = "/uploaded-assets/asset-lamp";
  const versionId = hash("retained bytes");
  const ref = { providerId: "asset-files", assetId: "lamp", versionId };
  const pin = { ...ref, checksum: versionId, mimeType: "image/png" as const, byteLength: 14, url: assetVersionUrl(versionId, "image/png") };
  const assetLock = {
    schemaVersion: 1 as const, providerId: ref.providerId, mutationToken: hash("historical token"),
    pins: [{ ...pin, metadataRevision: 1, headVersionId: versionId }],
  };
  const assetStore = {
    provider: { ...ASSET_PROVIDERS.files, id: String(ASSET_PROVIDERS.files.id) }, resolveVersion: vi.fn(), snapshot: vi.fn(),
    pinManifest: vi.fn(async () => ({ schemaVersion: 1 as const, pins: [pin] })),
  };
  const toolchain = {
    compiler: "test", componentPack: value.componentPack, packSpecifier: "@fixture/pack/composer-pack",
    packSource: "workspace:*", installedPackDigest: hash("pack"), contractDigest: hash("contract"),
  };
  const revision = hash(serializeSiteProject(value));
  const buildId = hash(releaseJson({ projectRevision: revision, assetLock, toolchain }));
  const stage = {
    schemaVersion: 2 as const, projectId: value.id, revision, buildId, assetLock, toolchain,
    planDigest: hash("approval"), publication: [],
  };
  return { project: value, catalog, stage, toolchain: structuredClone(toolchain), assetStore, pin, ref };
}

it("compiles retained A with exact historical versions even if working B has changed", async () => {
  const inputs = fixture();
  const preview = compileStagedPreview(inputs);
  inputs.project.providers.compositions[0]!.records[0]!.document.root[0]!.props.title = "Changed B";
  const build = await preview;
  expect(build.routes[0]?.composition.document.root[0]?.props).toMatchObject({ title: "Static", src: inputs.pin.url });
  expect(inputs.assetStore.pinManifest).toHaveBeenCalledWith([inputs.ref]);
  expect(inputs.assetStore.snapshot).not.toHaveBeenCalled();
  expect(inputs.assetStore.resolveVersion).not.toHaveBeenCalled();
});

it.each(["project", "toolchain", "asset lock", "missing store", "wrong provider", "pin mismatch", "missing bytes"] as const)("blocks %s without a working fallback", async kind => {
  const inputs = fixture();
  if (kind === "project") inputs.project.name = "B";
  if (kind === "toolchain") inputs.toolchain.installedPackDigest = "e".repeat(64);
  if (kind === "asset lock") inputs.stage.assetLock.pins[0]!.metadataRevision++;
  if (kind === "wrong provider") inputs.assetStore.provider = { ...ASSET_PROVIDERS.files, id: "other" };
  if (kind === "pin mismatch") inputs.pin.byteLength++;
  if (kind === "missing bytes") inputs.assetStore.pinManifest.mockRejectedValue(new Error("missing"));
  await expect(compileStagedPreview({ ...inputs, assetStore: kind === "missing store" ? undefined : inputs.assetStore }))
    .rejects.toThrow(/stage|retained/iu);
  expect(inputs.assetStore.snapshot).not.toHaveBeenCalled();
  expect(inputs.assetStore.resolveVersion).not.toHaveBeenCalled();
});
