import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
// The committed site compiled in Node exactly as the static build does it
// (release policy, exact Assets lock from cms/assets), then every route's
// evaluated documents rendered through the pack's own components.
import { resolve } from "node:path";
import { h, type Child, type Component } from "@takazudo/zfb/zudo-react";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { beforeAll, describe, expect, it } from "vitest";
import type { CompositionNode } from "zudo-composer/site-project";
import { compileStaticSite, type StaticSiteCompilation } from "zudo-composer/site-build";
import { componentPack } from "../components/pack";

type SiteCompiledRoute = StaticSiteCompilation["build"]["routes"][number];

const packageRoot = resolve(import.meta.dirname, "..");

const ARTICLES = {
  "a-desk-with-one-thing-on-it": "A desk with one thing on it",
  "choosing-tools-you-can-repair": "Choosing tools you can repair",
  "notes-that-survive-the-week": "Notes that survive the week",
  "reading-slowly-on-purpose": "Reading slowly on purpose",
  "sharpen-before-you-cut": "Sharpen before you cut",
  "the-half-finished-list": "The half-finished list",
  "the-quiet-hour": "The quiet hour",
  "why-drafts-should-look-unfinished": "Why drafts should look unfinished",
};

const H1_BY_ROUTE: Record<string, string> = {
  "/": "Notes from the margin",
  "/articles": "All articles",
  ...Object.fromEntries(Object.entries(ARTICLES).map(([slug, title]) => [`/articles/${slug}`, title])),
  "/craft": "Craft",
  "/attention": "Attention",
  "/tools": "Tools",
  "/authors": "Authors",
  "/authors/mina-okafor": "Mina Okafor",
  "/authors/teodor-lindqvist": "Teodor Lindqvist",
  "/about": "About Margin Notes",
  "/newsletter": "The Sunday note",
};

const manifestById = new Map(componentPack.manifest.components.map((component) => [component.id, component]));

function renderNodes(nodes: readonly CompositionNode[], outlet?: { parentId: string; slotId: string; nodes: readonly CompositionNode[] }): Child[] {
  return nodes.map((node) => {
    const manifest = manifestById.get(node.componentId);
    const runtime = componentPack.runtime.components[node.componentId];
    if (!manifest || !runtime) throw new Error(`Unknown component ${node.componentId}`);
    const props: Record<string, unknown> = { ...node.props };
    for (const slot of manifest.slots ?? []) {
      const children = [...(node.slots[slot.id] ?? []), ...(outlet && outlet.parentId === node.id && outlet.slotId === slot.id ? outlet.nodes : [])];
      props[slot.prop] = renderNodes(children, outlet);
    }
    return h(runtime.component as Component, props);
  });
}

function renderRoute(route: SiteCompiledRoute): string {
  const { document, linkedSource } = route.composition;
  const tree = linkedSource
    ? renderNodes(linkedSource.document.root, { ...linkedSource.outlet.target, nodes: document.root })
    : renderNodes(document.root);
  return renderToString(h("div", null, tree));
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
const h1s = (html: string) => [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map(([, inner]) => textOf(inner!));
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

let compiled: StaticSiteCompilation;
const rendered = new Map<string, string>();

beforeAll(async () => {
  compiled = await compileStaticSite({ projectPath: resolve(packageRoot, "site-project.json"), pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
  for (const route of compiled.build.routes) rendered.set(route.pathname, renderRoute(route));
});

describe("demo-blog compiled site", () => {
  it("compiles exactly the 18 routes of docs/demo-sites/blog.md § 4", () => {
    expect(compiled.build.routes.map((route) => route.pathname).sort()).toEqual(Object.keys(H1_BY_ROUTE).sort());
  });

  it("renders one h1 per route with the expected heading, inside the Margin Notes frame", () => {
    for (const [pathname, heading] of Object.entries(H1_BY_ROUTE)) {
      const html = rendered.get(pathname)!;
      expect(h1s(html), pathname).toEqual([heading]);
      expect(html, pathname).toContain("Margin Notes");
      expect(html, pathname).toContain("Built with zudo-composer");
    }
  });

  it("fills the header and the footer of every page from the same entries", () => {
    const labels = (html: string, tag: "header" | "footer") => [...html.match(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`))![0].matchAll(/<li\b[^>]*><a\b[^>]*>([^<]+)<\/a>/g)].map(([, label]) => label);
    for (const [pathname, html] of rendered) {
      expect(labels(html, "header"), pathname).toEqual(["Articles", "Craft", "Attention", "Tools", "About"]);
      expect(labels(html, "footer"), pathname).toEqual(["About", "Authors", "Newsletter"]);
    }
  });

  it("titles entry routes from their entries", () => {
    const titles = Object.fromEntries(compiled.build.routes.map((route) => [route.pathname, route.displayTitle]));
    expect(titles["/articles/the-quiet-hour"]).toBe("The quiet hour");
    expect(titles["/authors/mina-okafor"]).toBe("Mina Okafor");
  });

  it("materialises all 8 article cards on home and /articles, newest first", () => {
    for (const pathname of ["/", "/articles"]) {
      const html = rendered.get(pathname)!;
      expect(count(html, /<article\b/g), pathname).toBe(8);
      expect([...html.matchAll(/<h3\b[^>]*><a[^>]*>([^<]+)<\/a><\/h3>/g)].map(([, title]) => title)[0], pathname).toBe("Reading slowly on purpose");
    }
  });

  it("gives each tag page only the articles carrying that tag", () => {
    expect(count(rendered.get("/craft")!, /<article\b/g)).toBe(4);
    expect(count(rendered.get("/attention")!, /<article\b/g)).toBe(4);
    expect(count(rendered.get("/tools")!, /<article\b/g)).toBe(3);
  });

  it("builds every article page from its entry: pinned images, body, author link, related cards and comments", () => {
    const html = rendered.get("/articles/sharpen-before-you-cut")!;
    expect(html).toContain("min read");
    expect(html).toContain("Stop sharpening when it cuts");
    expect(html).toContain('href="/authors/teodor-lindqvist"');
    expect(html).toContain('href="/tools"');
    expect(html).not.toContain("/uploaded-assets/asset-");
    expect(count(html, /src="\/uploaded-assets\/sha256-[0-9a-f]{64}\.webp"/g)).toBeGreaterThanOrEqual(3);
    const articlesModel = compiled.project.providers.content[0]?.models.find(({ id }) => id === "articles");
    expect(articlesModel?.document.fields.find(({ key }) => key === "cover")).toMatchObject({ kind: "asset-use", use: "image" });
    const authorsModel = compiled.project.providers.content[0]?.models.find(({ id }) => id === "authors");
    expect(authorsModel?.document.fields.find(({ key }) => key === "avatar")).toMatchObject({ kind: "asset-use", use: "image" });
    // Only the visible related cards are materialized, even before hydration.
    expect(count(html, /<article\b/g)).toBe(3);
    expect(html).not.toContain('data-slug="sharpen-before-you-cut"');
  });

  it("gives each article its own comments, in their order", () => {
    const names = (pathname: string) => [...rendered.get(pathname)!.matchAll(/<li class="border-t border-blog-border py-blog-vsp-md"><p\b[^>]*>([^<]+)<\/p>/g)].map(([, name]) => name);
    expect(names("/articles/sharpen-before-you-cut")).toEqual(["Ruth", "Marco", "Anneke"]);
    expect(names("/articles/the-quiet-hour")).toEqual(["Lucia", "Tom"]);
    expect(names("/articles/a-desk-with-one-thing-on-it")).toEqual(["Sol"]);
  });

  it("lists both authors and gives each author page the author's own articles, newest first", () => {
    expect(count(rendered.get("/authors")!, /<aside\b/g)).toBe(2);
    expect(rendered.get("/authors")!).toContain('href="/authors/mina-okafor"');
    const titles = (pathname: string) => [...rendered.get(pathname)!.matchAll(/<h3\b[^>]*><a[^>]*>([^<]+)<\/a><\/h3>/g)].map(([, title]) => title);
    expect(titles("/authors/mina-okafor")).toEqual(["Reading slowly on purpose", "Why drafts should look unfinished", "A desk with one thing on it", "The half-finished list"]);
    expect(titles("/authors/teodor-lindqvist")).toEqual(["Choosing tools you can repair", "The quiet hour", "Notes that survive the week", "Sharpen before you cut"]);
  });

  it("pins every seeded image and delivers the about page's markdown image", () => {
    expect(compiled.assetFiles).toHaveLength(10);
    expect(rendered.get("/about")!).toMatch(/src="\/uploaded-assets\/sha256-[0-9a-f]{64}\.webp"/);
  });
});

it("publishes the new author and ordered tag destinations without rewriting articles", async () => {
  const project = structuredClone(compiled.project);
  const { entries, id: providerId } = project.providers.content[0]!;
  const byId = (id: string) => entries.find(entry => entry.id === id)!;
  byId("author-mina-okafor").values["authors-name"] = "New writer";
  const craft = byId("tag-craft");
  Object.assign(craft.values, { "tags-name": "Making", "tags-slug": "making" });
  const extra = structuredClone(craft);
  extra.id = "fourth";
  Object.assign(extra.values, { "tags-name": "Fourth", "tags-slug": "more", "tags-order": 0 });
  entries.push(extra);
  const article = byId("article-reading-slowly-on-purpose");
  article.values["articles-tags"] = ["tag-tools", "tag-craft", "tag-attention", "fourth"].map(recordId => ({ providerId, modelId: "tags", recordId }));
  article.values["articles-body"] = "Short";
  const directory = await mkdtemp(resolve(tmpdir(), "blog-tags-"));
  try {
    const projectPath = resolve(directory, "candidate.json");
    await writeFile(projectPath, JSON.stringify(project));
    const result = await compileStaticSite({ projectPath, pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
    const html = (path: string) => renderRoute(result.build.routes.find(route => route.pathname === path)!);
    const view = html("/articles/reading-slowly-on-purpose");
    expect.soft(view.includes("New writer")).toBe(true);
    expect.soft(view.includes("Mina Okafor")).toBe(false);
    expect.soft(view.match(/aria-label="Tags"([\s\S]*?)<\/ul>/)?.[1]?.match(/href="[^"]+"/g)).toEqual(['href="/tools"', 'href="/making"', 'href="/attention"', 'href="/more"']);
    expect.soft(view.includes("1 min read")).toBe(true);
    expect.soft(html("/articles").split('aria-label="Filter by tag"')[1]?.split("</div>")[0]?.replace(/<[^>]+>/g, "")).toContain("AllFourthMakingAttentionTools");
    expect(html("/making")).toContain("Reading slowly on purpose");
    expect(html("/more")).toContain("Reading slowly on purpose");
    expect(html("/articles/the-half-finished-list")).toContain("New writer");
    expect(html("/articles/the-quiet-hour")).toContain("Teodor Lindqvist");
  } finally { await rm(directory, { recursive: true }); }
});
