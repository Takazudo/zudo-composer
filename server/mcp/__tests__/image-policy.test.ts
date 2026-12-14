import { expect, it } from "vitest";
import { assetVersionUrl, type AssetSnapshot } from "../../../src/assets/model";
import { imagePin, replaceImage, visibleImage } from "../image-policy";

const old = { providerId: "asset-files", assetId: "cover", versionId: "a".repeat(64) };
const next = { ...old, versionId: "b".repeat(64) };
const use = { kind: "image", asset: old, alt: "First", caption: "Never disclose", decorative: false };
const date = "2026-01-01T00:00:00Z";
const catalog: AssetSnapshot = {
  schemaVersion: 1, mutationToken: "1", folders: [],
  records: [{ id: "cover", revision: 2, createdAt: date, updatedAt: date, document: {
    schemaVersion: 1, id: "cover", fileName: "cover.png", folderId: null, note: "Private", state: "active",
    currentVersionId: next.versionId, versions: [old, next].map(({ versionId }) => ({
      id: versionId, createdAt: date, checksum: versionId, mimeType: "image/png", byteLength: 12, url: assetVersionUrl(versionId, "image/png"),
    })),
  } }],
};

it("distinguishes withholding from unset and empty, preserves local metadata and rejects stale or unauthorized versions", () => {
  expect(visibleImage(use, () => false)).toEqual({ state: "withheld" });
  expect(visibleImage(undefined, () => false)).toBeNull();
  expect(visibleImage({ ...use, alt: "" }, () => true)).toEqual({ asset: old, alt: "" });
  expect(replaceImage(catalog, use, { asset: next }, () => true)).toEqual({ ...use, asset: next });
  expect(replaceImage(catalog, use, { asset: next, alt: "" }, () => true)).toEqual({ ...use, asset: next, alt: "" });
  for (const denied of [old, next]) {
    expect(() => replaceImage(catalog, use, { asset: next }, ref => ref.versionId !== denied.versionId)).toThrow(/denied/);
  }
  for (const change of [{ asset: old }, { asset: next, caption: "No" }, { asset: { ...next, url: "/file" } }])
    expect(() => replaceImage(catalog, use, change, () => true)).toThrow(/denied/);
});

it("validates exactly the canonical seven pin fields internally", () => {
  expect(Object.keys(imagePin(catalog, next)!.pin).sort()).toEqual(["assetId", "byteLength", "checksum", "mimeType", "providerId", "url", "versionId"]);
  for (const invalid of [{ url: "/private" }, { byteLength: 0 }, { mimeType: "text/plain" }, { checksum: old.versionId }]) {
    const changed = structuredClone(catalog);
    Object.assign(changed.records[0]!.document.versions[1]!, invalid);
    expect(imagePin(changed, next)).toBeUndefined();
  }
});
