import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SiteProject } from "../../../../site-project/model/types";
import type { SitemapDocument, SitemapNode } from "../../../../sitemapper/model/types";
import { buildSitemapOutline } from "../../ui/tree/outline-model";
import { layoutSourceMap } from "../map-layout";
import { collectionCounts, sourcePageDetails } from "../page-details";

const packages = resolve(import.meta.dirname, "../../../../../packages");
const hosts = readdirSync(packages).filter(name => name.startsWith("demo-")).sort();

function load(host: string) {
  const project = JSON.parse(readFileSync(join(packages, host, "site-project.json"), "utf8")) as SiteProject;
  const active = project.activeSitemap!;
  const provider = project.providers.sitemaps!.find(row => row.id === active.providerId)!;
  const document = provider.records.find(row => row.id === active.recordId)!.document as SitemapDocument;
  return { project, document, sitemap: { providerId: active.providerId, sitemapId: active.recordId } };
}

const flatten = (nodes: readonly SitemapNode[]): SitemapNode[] => nodes.flatMap(node => [node, ...flatten(node.children)]);

describe("source Sitemap against the demo hosts", () => {
  it("discovers all four demos", () => {
    expect(hosts).toEqual(["demo-blog", "demo-landing", "demo-sample", "demo-webshop"]);
  });

  for (const host of hosts) describe(host, () => {
    const { project, document, sitemap } = load(host);
    const routes = buildSitemapOutline(document).routes;
    const pages = flatten(document.root);

    it("lays out every page once on the map", () => {
      const layout = layoutSourceMap(document, collectionCounts(project, document));
      expect(layout.nodes.map(node => node.id).sort()).toEqual(pages.map(page => page.id).sort());
      expect(layout.nodes.filter(node => node.kind === "home")).toHaveLength(1);
    });

    it("details every page with a route, a source and readable content links", () => {
      for (const page of pages) {
        const details = sourcePageDetails(project, document, page.id, routes, sitemap);
        expect(details, page.id).not.toBeNull();
        expect(details!.route, page.id).toBe(routes.get(page.id));
        expect(details!.template.label, page.id).not.toBe("");
        for (const link of details!.content) expect(link.href, `${page.id} ${link.label}`).toMatch(/^\/content/u);
      }
    });

    it("labels bound entries by their title, not their record id", () => {
      const labels = pages.flatMap(page => sourcePageDetails(project, document, page.id, routes, sitemap)!.content);
      const titled = labels.filter(link => !/^[a-z0-9]+(?:-[a-z0-9]+)+$/u.test(link.label));
      expect(titled.length).toBe(labels.length);
    });
  });
});
