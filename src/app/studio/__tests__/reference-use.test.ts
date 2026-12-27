import { beforeAll, expect, it } from "vitest";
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
