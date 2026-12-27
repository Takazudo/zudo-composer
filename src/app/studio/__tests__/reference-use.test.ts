import { beforeAll, expect, it } from "vitest";
import { createFilesystemAssetStore } from "../../../assets/storage/filesystem";
import { captureSiteProjectAssetLock } from "../../../site-project/assets/capture";
import { compileSiteProject } from "../../../site-project/compiler/compiler";
import { loadDemoHost } from "../../../test/demo-host";
import { areasAround, fieldUnder, readPageAreas } from "../preview/page-areas";
import { buildSiteIndex } from "../site-index";

let blog: Awaited<ReturnType<typeof loadDemoHost>>;
beforeAll(async () => { blog = await loadDemoHost("demo-blog"); });

async function preview(address?: string) {
  const { project: source, pack, presentation } = blog;
  const project = structuredClone(source);
  const entries = project.providers.content[0]!.entries;
  if (address) entries.find(record => record.id === "navigation-craft")!.values["navigation-links-href"] = address;
  const compiled = await compileSiteProject(project, { componentCatalog: pack.catalog, policy: "authoring-preview", withoutSource: true });
  if (compiled.status !== "ready") throw new Error(JSON.stringify(compiled.diagnostics));
  return buildSiteIndex({ project, published: source, routes: compiled.build.routes, manifest: pack.manifest, ...presentation });
}

it("attributes projected text and pictures to the author at every actual use", async () => {
  const index = await preview();
  const key = "content-filesystem/authors/author-mina-okafor";
  const placements = index.entry(key)!.placements;
  const articles = new Set(placements.filter(place => place.pathname.startsWith("/articles/")).map(place => place.pathname));
  expect(articles.size).toBe(4);
  expect(articles.has("/articles/the-quiet-hour")).toBe(false);
  const pathname = "/articles/reading-slowly-on-purpose";
  const areas = placements.filter(place => place.pathname === pathname).flatMap(place => place.areas);
  for (const [fieldId, markup] of [["authors-name", "<a>Mina Okafor</a>"], ["authors-avatar", '<img alt="Abstract painterly avatar in ochre and cream">']] as const) {
    const field = areas.flatMap(area => area.fields).find(row => row.fieldId === fieldId)!;
    const doc = document.implementation.createHTMLDocument("");
    doc.body.innerHTML = `<div data-composer-target="${field.nodeId}">${markup}</div>`;
    const target = doc.body.firstElementChild!.firstElementChild!;
    if (fieldId === "authors-avatar") target.setAttribute("src", String(index.nodes(pathname).node(field.nodeId)!.props.src));
    const page = readPageAreas(doc, index, pathname);
    expect(fieldUnder(page, areasAround(page, target), [target])).toMatchObject({ area: { entry: key }, fieldId });
  }
});

it.each([
  ["/gone?ref=header#intro", "attention"], ["/craft/?ref=header#intro", "draft"],
  ["https://example.org/gone", "draft"], ["//example.org/gone", "draft"], ["#intro", "draft"], ["mailto:hello@example.org", "draft"],
])("checks a literal navigation address %s against site routes", async (href, expected) => {
  const index = await preview(href);
  expect(index.entry("content-filesystem/navigation-links/navigation-craft")?.state).toBe(expected);
});

it("counts only rendered labels, links, headings and filters for a fourth tag", async () => {
  const { project: published, pack, presentation } = blog;
  const project = structuredClone(published);
  const { id: providerId, entries } = project.providers.content[0]!;
  const extra = structuredClone(entries.find(entry => entry.id === "tag-craft")!);
  extra.id = "fourth";
  Object.assign(extra.values, { "tags-name": "Fourth", "tags-slug": "more" });
  entries.push(extra);
  const article = entries.find(entry => entry.id === "article-reading-slowly-on-purpose")!;
  article.values["articles-tags"] = ["tag-tools", "tag-craft", "tag-attention", extra.id].map(recordId => ({ providerId, modelId: "tags", recordId }));
  const result = await compileSiteProject(project, { componentCatalog: pack.catalog, policy: "authoring-preview", withoutSource: true });
  if (result.status !== "ready") throw new Error(JSON.stringify(result.diagnostics));
  const index = buildSiteIndex({ project, published, routes: result.build.routes, manifest: pack.manifest, ...presentation });
  const locations = index.entry(providerId + "/tags/fourth")!.placements.map(place => place.pathname);
  expect(locations.sort()).toEqual(["/articles", "/articles/reading-slowly-on-purpose", "/more"]);
});

it("keeps the Sitemap shelf order on a tie even when a filter label changes", async () => {
  const { project: published, pack, presentation } = await loadDemoHost("demo-webshop");
  const project = structuredClone(published);
  project.providers.mappings[0]!.records.sort((a, b) => a.id.localeCompare(b.id));
  const carry = project.providers.content[0]!.entries.find(entry => entry.id === "carry")!;
  for (const name of ["Carry", "Zebra"]) {
    carry.values["categories-name"] = name;
    const result = await compileSiteProject(project, { componentCatalog: pack.catalog, policy: "authoring-preview", withoutSource: true });
    if (result.status !== "ready") throw new Error(JSON.stringify(result.diagnostics));
    const index = buildSiteIndex({ project, published, routes: result.build.routes, manifest: pack.manifest, ...presentation });
    expect.soft(index.pages.filter(page => page.entry?.includes("/categories/")).map(page => page.pathname)).toEqual(["/desk", "/carry", "/light"]);
  }
});

it.each(["selected-entry", "entry-field"])("rejects a forward list on a %s Sitemap route with its rule and field", async kind => {
  const project = structuredClone(blog.project);
  const rules = project.providers.mappings[0]!.records;
  rules.find(rule => rule.id === "tag-page")!.document.mode = rules.find(rule => rule.id === "tag-link")!.document.mode;
  const tag = project.providers.sitemaps[0]!.records[0]!.document.root[0]!.children.find(node => node.id === "tag")!;
  if (kind === "selected-entry" && tag.source.kind === "mapping") {
    tag.slug = "pinned";
    tag.source.route = { kind: "selected-entry", entry: { providerId: "content-filesystem", modelId: "tags", recordId: "tag-craft" } };
  }
  const result = await compileSiteProject(project, { componentCatalog: blog.pack.catalog, policy: "authoring-preview", withoutSource: true });
  expect(result.status).toBe("blocked");
  expect(result.diagnostics.some(d => d.message.includes("tag-page") && d.message.includes("articles-tags"))).toBe(true);
});

it.each([["tag-tools", "articles-tags"], ["author-mina-okafor", "articles-author"]])("keeps release strict for draft %s even with unfinishedEntries", async (id, field) => {
  const { project: published, pack, assetsStoreRoot } = blog;
  const componentCatalog = pack.catalog;
  const captured = await captureSiteProjectAssetLock(published, componentCatalog, await createFilesystemAssetStore({ assetsStoreRoot }));
  if (captured.status !== "ready" || !captured.lock) throw new Error("Expected a complete release lock");
  const project = structuredClone(published);
  project.providers.content[0]!.entries.find(entry => entry.id === id)!.lifecycle = "draft";
  for (const unfinishedEntries of [false, true]) {
    const result = await compileSiteProject(project, { componentCatalog, assetLock: captured.lock, policy: "release", withoutSource: true, unfinishedEntries });
    expect.soft(result.status).toBe("blocked");
    expect.soft(result.diagnostics.some(d => d.message.includes(field) && d.message.includes("unpublished"))).toBe(true);
  }
  const preview = await compileSiteProject(project, { componentCatalog, policy: "authoring-preview", unfinishedEntries: true, withoutSource: true });
  expect(preview.status).toBe("ready");
});

it("keeps all articles in date order when related lists omit the current entry", async () => {
  const index = await preview();
  const articles = index.type("content-filesystem/articles")!;
  const dates = articles.entries.map(key => String(index.entry(key)!.record.values["articles-date"]));
  expect(dates).toHaveLength(8);
  expect(dates).toEqual([...dates].sort().reverse());
});
