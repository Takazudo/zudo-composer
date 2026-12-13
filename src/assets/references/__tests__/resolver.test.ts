import { projectContentValue } from "../../../mapping/resolver/projections";
import { createContentEntryRecord } from "../../../content/library/helpers";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFilesystemAssetStore } from "../../storage/filesystem";
import { createAssetReferenceLock, resolvePinnedAsset, checkAssetLockPreconditions, verifyAssetLockIntegrity, LiveAssetReferenceResolver, parseManagedAssetUrl, validateAssetReferenceLock, serializeAssetReferenceLock } from "../resolver";
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "assets-reference-")); roots.push(root);
  const store = await createFilesystemAssetStore({ assetsStoreRoot: root });
  const bytes = Uint8Array.from([137,80,78,71,13,10,26,10,1,2,3,4]);
  const record = await store.upload({ fileName: "image.png", declaredMimeType: "image/png", bytes });
  return { root, store, bytes, record, ref: { providerId: store.provider.id, assetId: record.id } };
}
describe("managed reference locking", () => {
  it("recognizes only canonical authoring URLs", () => {
    expect(parseManagedAssetUrl("/uploaded-assets/asset-hero")).toEqual({ providerId: "asset-files", assetId: "hero" });
    for (const value of ["https://other.test/uploaded-assets/asset-hero", "/uploaded-assets/asset-hero?q=x", "text /uploaded-assets/asset-hero", "/uploaded-assets/asset-../x"]) expect(parseManagedAssetUrl(value)).toBeUndefined();
  });
  it("deduplicates exact locks and never retargets an old pin after replacement", async () => {
    const { store, bytes, record, ref } = await setup();
    const locked = await createAssetReferenceLock(store, [ref, ref]); expect(locked.status).toBe("ready"); if (locked.status !== "ready") return;
    expect(locked.lock.pins).toHaveLength(1); const before = JSON.stringify(locked.lock);
    expect(locked.lock.pins[0]!.fileName).toBe("image.png");
    const legacy = structuredClone(locked.lock); delete legacy.pins[0]!.fileName;
    expect(validateAssetReferenceLock(legacy)).toBe(true);
    const malformed = structuredClone(locked.lock); malformed.pins[0]!.fileName = undefined;
    expect(validateAssetReferenceLock(malformed)).toBe(false);
    expect(await checkAssetLockPreconditions(locked.lock, store)).toBe(true);
    await store.replace(record.id, { bytes: new Uint8Array([...bytes, 9]) }, { expectedRevision: record.revision });
    expect(await checkAssetLockPreconditions(locked.lock, store)).toBe(false);
    expect(resolvePinnedAsset(ref, locked.lock)?.versionId).toBe(record.document.currentVersionId);
    expect(await verifyAssetLockIntegrity(locked.lock, store)).toBe(true); expect(JSON.stringify(locked.lock)).toBe(before);
  });
  it("invalidates live draft heads and rejects missing, trashed and corrupt assets", async () => {
    const { store, bytes, record, ref, root } = await setup(); let invalidate!: () => void;
    const resolver = new LiveAssetReferenceResolver(store, (listener) => { invalidate = listener; return () => undefined; });
    const stop = resolver.subscribeChanges(() => undefined);
    const first = await resolver.resolve([ref]); expect(first.status).toBe("ready");
    const replaced = await store.replace(record.id, { bytes: new Uint8Array([...bytes, 8]) }, { expectedRevision: record.revision }); invalidate();
    const second = await resolver.resolve([ref]); expect(second.status).toBe("ready");
    if (second.status !== "ready" || first.status !== "ready") return;
    expect(second.lock.pins[0]!.versionId).not.toBe(first.lock.pins[0]!.versionId);
    await writeFile(join(root, "versions", second.lock.pins[0]!.url.split("/").at(-1)!), "corrupt");
    expect((await createAssetReferenceLock(store, [ref])).status).toBe("blocked");
    await store.trash(record.id, { expectedRevision: replaced.revision });
    expect(await createAssetReferenceLock(store, [ref])).toMatchObject({ status: "blocked", diagnostics: [{ code: "trashed" }] });
    expect(await createAssetReferenceLock(store, [{ ...ref, assetId: "missing" }])).toMatchObject({ status: "blocked", diagnostics: [{ code: "missing" }] }); stop();
  });
  it("canonicalizes multiple versions and rejects inconsistent metadata preconditions", async () => {
    const { store, bytes, record, ref } = await setup();
    await store.replace(record.id, { bytes: new Uint8Array([...bytes, 7]) }, { expectedRevision: record.revision });
    const exact = { ...ref, versionId: record.document.currentVersionId };
    const first = await createAssetReferenceLock(store, [ref, exact, ref]);
    const second = await createAssetReferenceLock(store, [exact, ref]);
    expect(first.status).toBe("ready"); expect(second.status).toBe("ready");
    if (first.status !== "ready" || second.status !== "ready") return;
    expect(serializeAssetReferenceLock(first.lock)).toBe(serializeAssetReferenceLock(second.lock));
    const invalid = structuredClone(first.lock); invalid.pins[1]!.metadataRevision++;
    expect(validateAssetReferenceLock(invalid)).toBe(false);
    expect(validateAssetReferenceLock({ ...first.lock, extra: true })).toBe(false);
  });
});
describe("bulk exact-version verification (#995)", () => {
  it("verifies every distinct exact version in one pinManifest call and none for an empty set", async () => {
    const { store, bytes } = await setup();
    const second = await store.upload({ fileName: "second.png", declaredMimeType: "image/png", bytes: new Uint8Array([...bytes, 5]) });
    const first = (await store.snapshot()).records.find(({ id }) => id !== second.id)!;
    const pinManifest = vi.spyOn(store, "pinManifest"), resolveVersion = vi.spyOn(store, "resolveVersion");
    const refs = [{ providerId: store.provider.id, assetId: first.id }, { providerId: store.provider.id, assetId: second.id }];
    const locked = await createAssetReferenceLock(store, [...refs, ...refs]);
    expect(locked.status).toBe("ready"); if (locked.status !== "ready") return;
    expect(pinManifest).toHaveBeenCalledTimes(1);
    expect(pinManifest.mock.calls[0]![0]).toHaveLength(2);
    expect(await verifyAssetLockIntegrity(locked.lock, store)).toBe(true);
    expect(pinManifest).toHaveBeenCalledTimes(2);
    expect(resolveVersion).not.toHaveBeenCalled();
    pinManifest.mockClear();
    expect(await createAssetReferenceLock(store, [])).toMatchObject({ status: "ready" });
    expect(await verifyAssetLockIntegrity({ ...locked.lock, pins: [] }, store)).toBe(true);
    expect(pinManifest).not.toHaveBeenCalled();
  });
  it("refuses a failed or disagreeing bulk manifest without per-asset fallback", async () => {
    const { store, ref } = await setup();
    const locked = await createAssetReferenceLock(store, [ref]); expect(locked.status).toBe("ready"); if (locked.status !== "ready") return;
    const resolveVersion = vi.spyOn(store, "resolveVersion");
    const pinManifest = vi.spyOn(store, "pinManifest").mockRejectedValueOnce(new Error("bytes missing"));
    expect(await createAssetReferenceLock(store, [ref])).toMatchObject({ status: "blocked", diagnostics: [{ code: "corrupt" }] });
    pinManifest.mockRejectedValueOnce(new Error("bytes missing"));
    expect(await verifyAssetLockIntegrity(locked.lock, store)).toBe(false);
    const { providerId, assetId, versionId, checksum, mimeType, url } = locked.lock.pins[0]!;
    pinManifest.mockResolvedValueOnce({ schemaVersion: 1, pins: [{ providerId, assetId, versionId, checksum, mimeType, url, byteLength: 1 }] });
    expect(await createAssetReferenceLock(store, [ref])).toMatchObject({ status: "blocked", diagnostics: [{ code: "corrupt", ref }] });
    pinManifest.mockResolvedValueOnce({ schemaVersion: 1, pins: [] });
    expect(await verifyAssetLockIntegrity(locked.lock, store)).toBe(false);
    expect(resolveVersion).not.toHaveBeenCalled();
  });
  it("attributes a real corrupt-bytes bulk refusal to the failing reference", async () => {
    const { store, bytes, root, ref } = await setup();
    const other = await store.upload({ fileName: "other.png", declaredMimeType: "image/png", bytes: new Uint8Array([...bytes, 3]) });
    const otherRef = { providerId: store.provider.id, assetId: other.id };
    const locked = await createAssetReferenceLock(store, [ref, otherRef]); expect(locked.status).toBe("ready"); if (locked.status !== "ready") return;
    await writeFile(join(root, "versions", locked.lock.pins.find(({ assetId }) => assetId === other.id)!.url.split("/").at(-1)!), "corrupt");
    expect(await createAssetReferenceLock(store, [ref, otherRef])).toMatchObject({ status: "blocked", diagnostics: [{ code: "corrupt", ref: otherRef }] });
  });
  it("keeps the narrower resolveVersion-only integrity interface working", async () => {
    const { store, ref } = await setup();
    const locked = await createAssetReferenceLock(store, [ref]); expect(locked.status).toBe("ready"); if (locked.status !== "ready") return;
    const resolveVersion = vi.fn((exact: Parameters<typeof store.resolveVersion>[0]) => store.resolveVersion(exact));
    expect(await verifyAssetLockIntegrity(locked.lock, { resolveVersion })).toBe(true);
    expect(resolveVersion).toHaveBeenCalledTimes(1);
  });
});

it("projects the selected image checksum after the head changes", async () => {
  const { store, bytes, record, ref } = await setup();
  const asset = { ...ref, versionId: record.document.currentVersionId };
  await store.replace(record.id, { bytes: new Uint8Array([...bytes, 9]) }, { expectedRevision: record.revision });
  const locked = await createAssetReferenceLock(store, [asset, ref]);
  if (locked.status !== "ready") throw new Error("Missing lock");
  const entry = createContentEntryRecord("copy", { hero: { kind: "image", asset, alt: "Context", caption: "", decorative: false } }, { id: "one" });
  const result = projectContentValue({ entry, providerId: "content-filesystem", projection: { kind: "asset-url" },
    field: { id: "hero", key: "hero", label: "Image", required: false, kind: "asset-use", use: "image" } });
  if (result.status !== "projected" || typeof result.value !== "string") throw new Error("Missing URL");
  const parsed = parseManagedAssetUrl(result.value, ref.providerId);
  expect(parsed).toEqual(asset);
  expect(resolvePinnedAsset(parsed!, locked.lock)?.url).toBe(record.document.versions[0]!.url);
  expect(resolvePinnedAsset(ref, locked.lock)?.url).not.toBe(record.document.versions[0]!.url);
});
