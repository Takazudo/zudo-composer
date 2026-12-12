import { describe, expect, it } from "vitest";
import { type SitemapDocument, type SitemapNode } from "../../../sitemapper/model/types";
import { pageChoices } from "../page-options";

const page: SitemapNode = {
  id: "home", title: "Home", children: [],
  source: { kind: "composition", ref: { providerId: "files", recordId: "home-page" } },
};
const sitemap: SitemapDocument = {
  id: "main", name: "Main", schemaVersion: 3, navigation: { primary: [], footer: [] }, root: [page],
};

describe("Native Canvas page options", () => {
  it("keeps authored order and parent slugs, and routes unassigned pages to their Sitemap owner", () => {
    const options = pageChoices("sitemap-filesystem", "main", { ...sitemap, root: [
      { ...page, slug: "shop", children: [
        { id: "p", title: "Products", slug: "製品", source: { kind: "unassigned" }, children: [] },
      ] },
    ] });
    expect(options.map(option => option.name)).toEqual(["Home · /shop · Main", "Products · /shop/%E8%A3%BD%E5%93%81 · Main"]);
    expect(options[0]?.sourceUrl).toBe("/composer?provider=files&composition=home-page");
    expect(options[1]?.sourceUrl).toBe("/sitemapper?provider=sitemap-filesystem&sitemap=main&page=p");
  });

  it("does not promote an arbitrary entry to the visitor path of a route family or its descendants", () => {
    const options = pageChoices("sitemap-filesystem", "main", { ...sitemap, root: [{
      id: "detail", title: "Product", slug: "products",
      source: { kind: "mapping", route: { kind: "entry-field", fieldId: "slug" }, ref: { providerId: "mapping-filesystem", recordId: "detail-map" } },
      children: [page],
    }] });
    expect(options.map(option => option.name)).toEqual(["Product · Dynamic routes · Main", "Home · Dynamic routes · Main"]);
    expect(options[0]?.sourceUrl).toBe("/mapping?provider=mapping-filesystem&mapping=detail-map");
  });
});
