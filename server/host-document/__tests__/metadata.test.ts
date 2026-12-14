import { expect, it } from "vitest";
import { inspectLegacyTitle, prepareMetadataEdit, resolvePageMetadata } from "../metadata";
import { assetVersionUrl } from "../../../src/assets/model";

const policy = { title: { fieldId: "name", suffix: " | Studio" }, description: { fieldId: "intro" }, keywords: "tags",
  social: { title: "ogTitle", description: "ogIntro", image: "image" } };
const versionId = "a".repeat(64);
const ref = { providerId: "asset-files", assetId: "cover", versionId };
const pin = { ...ref, checksum: versionId, mimeType: "image/png" as const, byteLength: 12, url: assetVersionUrl(versionId, "image/png") };
const assets = { origin: "https://studio.example", images: [pin] };
const values = { name: '「A&B」 <C> | Studio | Studio ', intro: ' "Hello" ', tags: "A, B、A，C,  ", ogTitle: " ", ogIntro: "Share" };
it("normalizes only the locked suffix and escapes each generated tag", () => {
  const result = resolvePageMetadata(policy, { values }, assets)!;
  expect(result.title).toBe("「A&B」 <C> | Studio");
  expect(result.keywords).toEqual(["A", "B", "C"]);
  expect(result.og).toMatchObject({ title: result.title, titleInherited: true, description: "Share", descriptionInherited: false });
  expect(result.tags).toEqual([
    "<title>「A&amp;B」 &lt;C&gt; | Studio</title>",
    '<meta name="description" content="&quot;Hello&quot;">',
    '<meta name="keywords" content="A, B, C">',
    '<meta property="og:title" content="「A&amp;B」 &lt;C&gt; | Studio">',
    '<meta property="og:description" content="Share">',
  ]);
});
it("preserves whole titles, explicit opt-out and omissions", () => {
  expect(resolvePageMetadata(undefined, { values }, assets)).toBeUndefined();
  expect(resolvePageMetadata({ title: { fieldId: "name" } }, { values: { name: "One - Two" } }, assets)?.tags).toEqual(["<title>One - Two</title>"]);
  expect(() => resolvePageMetadata(policy, { values: {} }, assets)).toThrow(/title/);
  expect(() => resolvePageMetadata({ ...policy, description: { fieldId: "intro", required: true } }, { values: { name: "Hi" } }, assets)).toThrow(/description/);
});
it("uses the exact authorized override or an inherited site image and rejects stale pins", () => {
  const site = { ...assets, defaultImage: { sourcePath: "/card.png" } };
  expect(resolvePageMetadata(policy, { values }, site)?.og?.image).toEqual({ source: "default", url: "https://studio.example/card.png" });
  expect(resolvePageMetadata(policy, { values: { ...values, image: ref } }, site)?.og?.image).toEqual({ source: "override", url: assets.origin + pin.url, ref });
  expect(resolvePageMetadata(policy, { values }, { ...assets, defaultImage: pin })?.og?.image?.source).toBe("default");
  expect(() => resolvePageMetadata(policy, { values: { ...values, image: ref } }, { ...site, images: [] })).toThrow(/unavailable/);
  expect(() => resolvePageMetadata(policy, { values }, { ...assets, defaultImage: { sourcePath: "//other.example/card.png" } })).toThrow(/path/);
});

it("reports known title conversions and holds custom punctuation for review", () => {
  expect(inspectLegacyTitle(policy, "FAQ - Studio", " - Studio")).toEqual({
    status: "candidate", original: "FAQ - Studio", stored: "FAQ", resolved: "FAQ | Studio",
  });
  expect(inspectLegacyTitle(policy, "FAQ — Studio", " - Studio").status).toBe("review");
  expect(inspectLegacyTitle(policy, "FAQ - Studio - Studio", " - Studio").status).toBe("review");
});
it("rejects aliases and emits only declared, changed inputs without rewriting the entry", () => {
  const entry = { values: { ...values, tags: ["A"], ogTitle: "Social" } };
  const edit = { input: "title", value: "Revised | Studio" } as const;
  expect(() => prepareMetadataEdit(policy, entry, assets, [edit], ["name"])).toThrow(/Duplicate/);
  expect(() => prepareMetadataEdit(policy, entry, assets, [edit, edit])).toThrow(/Duplicate/);
  expect(() => prepareMetadataEdit({ title: policy.title }, entry, assets, [{ input: "ogTitle", value: "" }])).toThrow(/Undeclared/);
  const patch = prepareMetadataEdit(policy, entry, assets, [edit, { input: "keywords", value: "One、Two，One" }, { input: "ogDescription", value: null }]);
  expect(patch.values).toEqual({ name: "Revised", tags: ["One", "Two"], ogIntro: "" });
  expect(patch.resolved.og).toMatchObject({ title: "Social", descriptionInherited: true });
  expect(entry.values.tags).toEqual(["A"]);
});
