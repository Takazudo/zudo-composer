import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pageMetadata as webshopPages } from "../../../packages/demo-webshop/page-metadata";
import type { MappingCollectionQuery } from "../../../src/mapping/model";
import type { SiteProject } from "../../../src/site-project/model/types";
import { openSiteProjectSource, sourceCreationLimits } from "../source-host";

const project = (host: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../packages/${host}/site-project.json`), "utf8")) as SiteProject;

describe("SiteProject source binding", () => {
  it("lets every collection grow up to its longest whole list, except each page's own text", () => {
    const webshop = project("demo-webshop");
    expect(sourceCreationLimits(webshop, webshopPages)).toEqual({ categories: 100, products: 100, faq: 100, "navigation-links": 1_000, "site-copy": 1 });
    expect(sourceCreationLimits({ ...webshop, providers: { ...webshop.providers, content: [] } }, webshopPages)).toEqual({});
  });

  it("does not let a short, filtered or pinned list hold a collection back", () => {
    const rules = (query: Partial<MappingCollectionQuery>[]) => {
      const site = structuredClone(project("demo-webshop"));
      const tile = site.providers.mappings[0]!.records.find(record => record.id === "category-tile")!;
      site.providers.mappings[0]!.records = query.map((part, at) => ({ ...tile, id: `rule-${at}`, document: { ...tile.document, id: `rule-${at}`,
        mode: { kind: "collection", query: { publication: "published-only", conditions: [], sort: [], pins: [], limit: 1, ...part } } } }));
      return sourceCreationLimits(site).categories;
    };
    const condition = { fieldId: "categories-name", operator: "equals", value: "Desk" } as const;
    const pin = { providerId: "content-filesystem", modelId: "categories", recordId: "desk" };
    expect(rules([{ limit: 3 }, { limit: 40 }])).toBe(40);
    expect(rules([{ limit: 3 }, { limit: 40, conditions: [condition] }])).toBe(3);
    expect(rules([{ limit: 4, conditions: [condition] }])).toBe(1_000);
    expect(rules([{ limit: 1, pins: [pin] }])).toBe(1_000);
    expect(rules([])).toBe(1_000);
  });

  it("refuses a host without a renderer", async () => {
    await expect(openSiteProjectSource({ composerConfig: {} as never, pack: {} as never, packIdentity: {} as never }))
      .rejects.toThrow(/hostDocument renderer/);
  });
});
