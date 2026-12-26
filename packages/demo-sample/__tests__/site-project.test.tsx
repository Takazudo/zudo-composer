import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { h, type Component, type Description } from "@takazudo/zfb/zudo-react";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { componentPack } from "@zudo-composer/ui/composer-pack";
import { beforeAll, describe, expect, it } from "vitest";
import { canonicalStringifyJson, validateSiteProject } from "zudo-composer/authoring";
import { compileStaticSite, type StaticSiteCompilation } from "zudo-composer/site-build";
import type { CompositionNode, SitemapNode } from "zudo-composer/site-project";
import site from "../site-project";
import config from "../zudo-composer.config";

const packageRoot = resolve(import.meta.dirname, "..");
const projectPath = resolve(packageRoot, "site-project.json");
// SHA-256 of the committed Sample Studio fixture. This exact-byte assertion
// keeps the host self-contained, without a second JSON input or a dependency
// on the tool repository's test files.
const projectDigest = "0e5e4aceb3de875f6c642a5025483a4fbe9bb80bb7378a58337584c93c556749";
const headings: Record<string, string> = {
  "/": "Clear ideas, carefully shaped",
  "/about": "A studio built around useful clarity",
  "/services": "Ways to work together",
  "/journal": "Working notes",
  "/journal/map-the-moving-parts": "Map the moving parts",
  "/journal/review-in-small-loops": "Review in small loops",
  "/journal/start-with-the-question": "Start with the question",
};

let compiled: StaticSiteCompilation;
beforeAll(async () => {
  compiled = await compileStaticSite({ projectPath, pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
});

const route = (pathname: string) => {
  const found = compiled.build.routes.find((candidate) => candidate.pathname === pathname);
  if (!found) throw new Error(`Missing Sample Studio route ${pathname}`);
  return found;
};

// Render the installed pack's components, projecting the declared slots onto
// their runtime props. This exercises the provider's real h1 markup in Node.
function renderNode(node: CompositionNode): Description {
  const manifest = componentPack.manifest.components.find((component) => component.id === node.componentId);
  if (!manifest) throw new Error(`Missing provider component ${node.componentId}`);
  const Component = componentPack.runtime.components[node.componentId]!.component as Component<Record<string, unknown>>;
  const props: Record<string, unknown> = { ...manifest.defaults, ...node.props };
  for (const slot of manifest.slots) {
    const children = (node.slots[slot.id] ?? []).map(renderNode);
    props[slot.prop] = slot.cardinality === "single" ? children[0] : children;
  }
  return h(Component, props);
}

const countPages = (nodes: readonly SitemapNode[]): number => nodes.reduce((count, node) => count + 1 + countPages(node.children), 0);

describe("Sample Studio host", () => {
  it("generates the original exact bytes through the public DSL and themeset", async () => {
    const bytes = await readFile(projectPath);
    const validation = validateSiteProject(site.toSiteProject(), { componentPack: componentPack.manifest });
    expect(validation.ok, JSON.stringify(validation.diagnostics)).toBe(true);
    if (!validation.ok) return;
    expect(canonicalStringifyJson(validation.project as never)).toBe(bytes.toString("utf8"));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(projectDigest);
    expect(config.pack).toBe("@zudo-composer/ui/composer-pack");
    expect(compiled.project.componentPack).toEqual({ contractVersion: 2, packId: "@zudo-composer/ui", packVersion: "1.0.0" });
    expect(compiled.project.id).toBe("sample-studio-site");
    expect(compiled.project.name).toBe("Sample Studio");
  });

  it("holds its page layouts, content types and mappings, and five sitemap rows", () => {
    const { providers } = compiled.project;
    expect(providers.compositions[0]!.records.map(({ document }) => document.name)).toEqual([
      "About page", "Home page", "Journal card", "Journal entry page", "Journal index page", "More notes", "Recent note", "Service card", "Service summary", "Services page", "Site frame",
    ]);
    expect(providers.content[0]!.models.map(({ document }) => [document.name, document.kind])).toEqual([
      ["About content", "single"], ["Home content", "single"], ["Journal articles", "collection"], ["Page copy", "collection"], ["Services content", "single"],
      ["Journal content", "single"], ["Services", "collection"], ["Site copy", "collection"],
    ]);
    expect(providers.content[0]!.entries).toHaveLength(15);
    expect(providers.content[0]!.entries.every((entry) => entry.lifecycle === "published")).toBe(true);
    expect(providers.mappings[0]!.records.map(({ document }) => document.name)).toEqual([
      "About page mapping", "Home page mapping", "Journal entry mapping", "Services page mapping", "Journal page mapping",
      "Recent notes", "Journal cards", "Service summaries", "Service cards", "More notes",
    ]);
    const sitemap = providers.sitemaps[0]!.records[0]!.document;
    expect(sitemap.name).toBe("Sample Studio sitemap");
    expect(countPages(sitemap.root)).toBe(5);
  });

  it("fills every card from its entry, the newest article first", () => {
    const slot = (pathname: string, nodeId: string, slotId: string) => route(pathname).composition.document.root.find((node) => node.id === nodeId)!.slots[slotId]!;
    const cards = (pathname: string, grid: string) => slot(pathname, grid, "items").map((card) => [card.props.title, card.slots.body!.at(-1)!.props.children, card.slots.body!.at(-1)!.props.href]);
    const articles = [
      ["Review in small loops", "Read Review in small loops", "/journal/review-in-small-loops"],
      ["Map the moving parts", "Read Map the moving parts", "/journal/map-the-moving-parts"],
      ["Start with the question", "Read Start with the question", "/journal/start-with-the-question"],
    ];
    expect(cards("/", "home-journal-grid")).toEqual(articles);
    expect(cards("/journal", "journal-index-grid")).toEqual(articles);
    expect(cards("/services", "services-grid")).toEqual([
      ["Direction", "Ask about Direction", "/about"], ["Design", "Ask about Design", "/about"], ["Delivery", "Ask about Delivery", "/about"],
    ]);
    expect(slot("/about", "about-grid", "items").map((card) => card.props.title)).toEqual(["Direction", "Design", "Delivery"]);
    for (const [, , address] of articles) {
      expect(slot(address!, "journal-entry-more", "content").map(({ props }) => props.title)).toEqual(["More notes"]);
    }
  });

  it("compiles every delivery route with exactly one expected h1", () => {
    expect(compiled.build.routes.map(({ pathname }) => pathname).sort()).toEqual(Object.keys(headings).sort());
    for (const [pathname, heading] of Object.entries(headings)) {
      const page = route(pathname);
      const html = renderToString(<>{page.composition.document.root.map(renderNode)}</>);
      const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map(([, inner]) => inner!.replace(/<[^>]+>/g, ""));
      expect(h1s, pathname).toEqual([heading]);
      expect(page.composition.linkedSource?.ref.recordId, pathname).toBe("site-frame");
    }
    expect(compiled.build.routes.map(({ pathname }) => `/site${pathname === "/" ? "" : pathname}`)).not.toContain("/site/does-not-exist");
    // Four distinct images: the home split, the about story and one per journal
    // article, with "map-the-moving-parts" and "review-in-small-loops" sharing one.
    expect(compiled.assetFiles).toHaveLength(4);
    expect(compiled.assetFiles.every(({ fileName }) => /^uploaded-assets\/sha256-[a-f0-9]{64}\.webp$/.test(fileName))).toBe(true);
  });

  it("fills the pages with their published content and journal dates", () => {
    expect(route("/about").source).toEqual({ kind: "mapping", ref: { providerId: "mapping-filesystem", recordId: "about-page-mapping" } });
    expect(route("/about").composition.document.root.find((node) => node.id === "about-body")!.props.markdown).toContain("## Who we are");
    const articles = [
      ["map-the-moving-parts", "Draw the relationships", "Aug 12, 2026"],
      ["review-in-small-loops", "Share something concrete", "Aug 19, 2026"],
      ["start-with-the-question", "Begin with purpose", "Aug 5, 2026"],
    ];
    for (const [slug, bodyHeading, date] of articles) {
      const page = route(`/journal/${slug}`);
      expect(page.source).toEqual({ kind: "mapping", ref: { providerId: "mapping-filesystem", recordId: "journal-entry-mapping" } });
      expect(page.displayTitle).toBe(headings[page.pathname]);
      expect(page.composition.document.root.find((node) => node.id === "journal-entry-body")!.props.markdown).toContain(`## ${bodyHeading}`);
      expect(page.composition.document.root.find((node) => node.id === "journal-entry-date")!.props.children).toBe(date);
    }
  });

  it("preserves the primary and footer menus and breadcrumb ancestors", () => {
    const { navigation } = compiled.build;
    expect(navigation.diagnostics).toEqual([]);
    for (const menu of [navigation.primary, navigation.footer]) {
      expect(menu.map(({ label, href }) => [label, href])).toEqual([
        ["Home", "/"], ["About", "/about"], ["Services", "/services"], ["Journal", "/journal"],
      ]);
    }
    expect(route("/").ancestors).toEqual([]);
    for (const pathname of ["/about", "/services", "/journal"]) {
      expect(route(pathname).ancestors.map(({ displayTitle }) => displayTitle)).toEqual(["Home"]);
    }
    for (const pathname of Object.keys(headings).filter((pathname) => pathname.startsWith("/journal/"))) {
      expect(route(pathname).ancestors.map(({ displayTitle }) => displayTitle)).toEqual(["Home", "Journal"]);
    }
  });
});
