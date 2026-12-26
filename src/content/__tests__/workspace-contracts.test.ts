import { describe, expect, it } from "vitest";
import { buildContentGraphIndex, createContentEntryRecord, createContentModelRecord } from "../library";
import type { ContentEntryRef, ContentFieldDefinition, ContentAssetUse, ContentValueSchema } from "../model";
import { CONTENT_ENTRY_SCHEMA_VERSION, loadContentEntryRecord } from "../model";
import { applyMappingTransform, isMappingCompatible } from "../../mapping/resolver";
import { createAssetRecord } from "../../assets/library";
import { ASSET_SCHEMA_VERSION, loadAssetRecord } from "../../assets/model";
import type { ContentSnapshot } from "../library";

const timestamp = "2026-09-01T00:00:00.000Z";
const contentProviderId = "content-filesystem";
const assetProviderId = "asset-files";
const contentModelRef = { providerId: contentProviderId, recordId: "article" };
const targetEntryRef: ContentEntryRef = { providerId: contentProviderId, modelId: "article", recordId: "target" };

function field(id: string, schema: ContentValueSchema, required = false): ContentFieldDefinition {
  return { id, key: id, label: id, required, ...schema } as ContentFieldDefinition;
}

function assetUse(kind: ContentAssetUse["kind"], assetId: string): ContentAssetUse {
  const asset = { providerId: assetProviderId, assetId };
  if (kind === "image") return { kind, asset, alt: "Alt", decorative: false, caption: "Caption" };
  if (kind === "download") return { kind, asset, label: "Download", showSize: true, showType: true };
  if (kind === "link") return { kind, asset, label: "Download" };
  return { kind, asset, title: "Card", description: "Description" };
}

function fixture() {
  const model = createContentModelRecord({
    name: "Article",
    kind: "collection",
    fields: [
      field("asset", { kind: "object", fields: [
        field("image", { kind: "asset-use", use: "image" }),
        field("link", { kind: "asset-use", use: "link" }),
        field("card", { kind: "asset-use", use: "card" }),
      ] }),
      field("related", { kind: "reference", target: contentModelRef }),
    ],
  }, { id: "article", timestamp });
  const entry = createContentEntryRecord("article", {
    asset: {
      image: assetUse("image", "hero"),
      link: assetUse("link", "document"),
      card: assetUse("card", "card"),
    },
    related: { ...targetEntryRef },
  }, { id: "entry", timestamp });
  const target = createContentEntryRecord("article", {}, { id: "target", timestamp });
  const contentSnapshot: ContentSnapshot = { providerId: contentProviderId, mutationToken: 7, models: [model], entries: [entry, target] };

  return { contentSnapshot, entry };
}

describe("headless Content/Asset/Mapping workspace contracts", () => {
  it("keeps image/link/card authoring refs free of a version", () => {
    const { contentSnapshot } = fixture();
    const graph = buildContentGraphIndex([contentSnapshot]);
    expect(graph.complete).toBe(true);
    expect(graph.assetUses.map(({ location }) => location.path)).toEqual([
      ["asset", "image"], ["asset", "link"], ["asset", "card"],
    ]);
    expect(graph.relations).toMatchObject([{ owner: { entry: { recordId: "entry" }, path: ["related"] }, target: targetEntryRef }]);

    for (const { use } of graph.assetUses) expect(Object.keys(use.asset).sort()).toEqual(["assetId", "providerId"]);
  });

  it("never treats incomplete reference/asset scans as proof of unused data", () => {
    const { contentSnapshot, entry } = fixture();
    const missingTarget: ContentSnapshot = { ...contentSnapshot, entries: [entry] };
    const incomplete = buildContentGraphIndex([missingTarget]);
    expect(incomplete.complete).toBe(false);
    expect(incomplete.incoming({ ...targetEntryRef })).not.toHaveLength(0);
  });

  it("rejects rich scalar mappings, and old schemas before recovery is guessed", () => {
    const { entry } = fixture();
    for (const kind of ["choice", "reference", "reference-list", "object", "list", "asset-use"] as const) {
      expect(isMappingCompatible(kind, "text", { kind: "identity" })).toBe(false);
    }
    expect(() => applyMappingTransform({ kind: "image" } as never, { kind: "identity" })).toThrow("structured Content");

    const oldEntry = { ...entry, schemaVersion: 0 as never };
    expect(loadContentEntryRecord(oldEntry)).toMatchObject({ status: "invalid", raw: oldEntry });
    const futureEntry = { ...entry, schemaVersion: CONTENT_ENTRY_SCHEMA_VERSION + 1 };
    expect(loadContentEntryRecord(futureEntry)).toMatchObject({ status: "future-schema", raw: futureEntry });
    const record = createAssetRecord({ fileName: "hero.png", mimeType: "image/png", byteLength: 4, checksum: "a".repeat(64) }, { id: "hero", timestamp });
    const oldAsset = { ...record, document: { ...record.document, schemaVersion: 0 as never } };
    expect(loadAssetRecord(oldAsset)).toMatchObject({ status: "invalid", raw: oldAsset });
    const futureAsset = { ...record, document: { ...record.document, schemaVersion: ASSET_SCHEMA_VERSION + 1 } };
    expect(loadAssetRecord(futureAsset)).toMatchObject({ status: "future-schema", raw: futureAsset });
  });
});
