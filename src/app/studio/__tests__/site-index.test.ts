import { beforeAll, describe, expect, it } from "vitest";
import { activeComponentManifest, activeComponentProvider } from "../../../features/composer/active-pack";
import { defineSite, entryRef, node } from "../../../site-project/authoring";
import { compileSiteProject } from "../../../site-project/compiler/compiler";
import type { SiteProject } from "../../../site-project/model/types";
import { brochureIndex, brochurePack, brochureSite } from "../../../test/brochure-site";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { entryKey } from "../entry-refs";
import { buildSiteIndex, type SiteIndexInput } from "../site-index";

const PROVIDER = "content-filesystem";
const article = (recordId: string) => entryKey({ providerId: PROVIDER, modelId: "journal-articles", recordId });

let project: SiteProject;
beforeAll(async () => { project = (await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog)).project; });

async function index(value: SiteProject, options: Partial<SiteIndexInput> = {}) {
  const compiled = await compileSiteProject(value, { componentCatalog: activeComponentProvider.catalog, policy: "authoring-preview" });
  return buildSiteIndex({
    project: value, published: project, manifest: activeComponentManifest,
    routes: compiled.status === "ready" ? compiled.build.routes : compiled.routes,
    diagnostics: compiled.status === "ready" ? [] : compiled.diagnostics,
    ...options,
  });
}

/** The sample site with its Journal articles also listed on the home page. */
function withHomeList(): SiteProject {
  const value = structuredClone(project);
  const compositions = value.providers.compositions[0]!.records;
  const mappings = value.providers.mappings[0]!.records;
  const card = structuredClone(compositions.find((record) => record.id === "journal-entry-page")!);
  const detached = structuredClone(card.document);
  delete detached.binding;
  compositions.push({ ...card, id: "journal-card", document: { ...detached, id: "journal-card", root: detached.root.slice(0, 1) } });
  const rule = structuredClone(mappings.find((record) => record.id === "journal-entry-mapping")!);
  mappings.push({ ...rule, id: "journal-card-mapping", document: {
    ...rule.document, id: "journal-card-mapping", composition: { providerId: "files", recordId: "journal-card" },
    bindings: rule.document.bindings.filter((row) => row.target.nodeId === detached.root[0]!.id),
  } });
  value.collectionAttachments.push({
    id: "home-journal", order: 0, composition: { providerId: "files", recordId: "home-page" },
    target: { nodeId: "home-copy-stack", slotId: "content" }, mapping: { providerId: "mapping-filesystem", recordId: "journal-card-mapping" },
  });
  return value;
}

describe("site index", () => {
  it("lists pages as the sitemap nests them, generated pages in the site's own order", async () => {
    const site = await index(project);
    expect(site.roots).toEqual(["/"]);
    expect(site.page("/")).toMatchObject({ title: "Home", home: true, parent: null, children: ["/about", "/services", "/journal"] });
    expect(site.page("/journal")!.children).toEqual(["/journal/review-in-small-loops", "/journal/map-the-moving-parts", "/journal/start-with-the-question"]);
    expect(site.page("/journal/map-the-moving-parts")).toMatchObject({ title: "Map the moving parts", entry: article("article-moving-parts"), parent: "/journal" });
  });

  it("keeps a page whose source is missing in the tree with the reason", async () => {
    const value = structuredClone(project);
    const about = value.providers.sitemaps[0]!.records[0]!.document.root[0]!.children[0]!;
    about.source = { kind: "unassigned" };
    const site = await index(value);
    expect(site.page("/about")).toMatchObject({ title: "About", problem: "This page is planned but not built yet.", problemDetail: "The Sitemap page has no assigned source." });
    expect(site.page("/services")!.problem).toBeUndefined();
  });

  it("reads each Content type in site order with a title, a line under it and a position", async () => {
    const site = await index(project);
    const articles = site.types.find((type) => type.modelId === "journal-articles")!;
    expect(articles).toMatchObject({ single: false, drafts: 0 });
    expect(articles.entries.map((key) => [site.entry(key)!.index, site.entry(key)!.title])).toEqual([
      ["01", "Review in small loops"], ["02", "Map the moving parts"], ["03", "Start with the question"],
    ]);
    const single = site.types.find((type) => type.modelId === "home-content")!;
    expect(single.single).toBe(true);
    expect(site.entry(single.entries[0]!)).toMatchObject({ title: single.name, subtitle: "Heading · Lead · Introduction …" });
  });

  it("names every place an Entry shows by its section", async () => {
    const site = await index(withHomeList(), { components: { "ui.stack": { transparent: true } } });
    const listed = site.entry(article("article-small-loops"))!.placements;
    expect(listed.map((place) => place.pathname)).toEqual(["/", "/journal/review-in-small-loops"]);
    expect(listed[0]!.areas).toHaveLength(1);
    expect(site.nodes("/").all.some((target) => target.renderedNodeId === listed[0]!.areas[0].nodeId)).toBe(true);
    const home = site.types.find((type) => type.modelId === "home-content")!.entries[0];
    const own = site.placementsOn("/").filter((row) => row.entry === home).map((row) => row.placement);
    expect(own.length).toBeGreaterThan(0);
    expect(new Set(own.map((place) => place.label)).size).toBe(own.length);
  });

  it("groups one page's Content by type", async () => {
    const site = await index(withHomeList());
    expect(site.groups("/").map((group) => [group.kind, site.type(group.type)!.modelId, group.entries.length, group.shared])).toEqual(expect.arrayContaining([
      ["single", "home-content", 1, false], ["list", "journal-articles", 3, false],
    ]));
    expect(site.groups("/nowhere")).toEqual([]);
  });

  it("puts what fills a list before the Entry that only frames it", async () => {
    const order = async (site: SiteProject) => {
      const found = await brochureIndex(site);
      return found.groups("/").map((group) => found.type(group.type)!.modelId);
    };
    const framed = brochureSite();
    framed.collectionAttachments[0]!.target = { nodeId: "home-splash", slotId: "art" };
    expect(await order(brochureSite())).toEqual(["home-copy", "course"]);
    expect(await order(framed)).toEqual(["course", "home-copy"]);
  });

  it("knows what the rules behind a page's lists ask for", async () => {
    const index = await brochureIndex(brochureSite());
    const course = index.types.find((type) => type.modelId === "course")!;
    expect(index.listQueries("/", course.key).map((query) => query.conditions)).toEqual([[{ fieldId: "course-open", operator: "equals", value: true }]]);
    expect([index.listQueries("/about", course.key), index.listQueries("/", index.types.find((type) => type.modelId === "home-copy")!.key)]).toEqual([[], []]);
  });

  it("starts a page with the lists its host declares first", async () => {
    const found = await brochureIndex(brochureSite(), { lists: { home: ["course", "nothing"], about: ["home-copy"] } });
    expect(found.groups("/").map((group) => found.type(group.type)!.modelId)).toEqual(["course", "home-copy"]);
  });

  it("lists the groups of a type in the order the page shows them", async () => {
    const site = defineSite({ id: "questions", name: "Questions", componentPack: brochurePack });
    const topic = site.model({ id: "topic", name: "Topic", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }] });
    const question = site.model({ id: "question", name: "Question", kind: "collection", fields: [
      { key: "question", kind: "text", label: "Question" }, { key: "topic", kind: "reference", label: "Topic", target: topic }, { key: "order", kind: "number", label: "Order" },
    ] });
    const topics = ["exams", "fees", "travel"].map((id) => site.entry(topic, { id, values: { label: id } }));
    const card = site.page({ id: "card", name: "Card", root: [node("card", { text: "" }, {}, "card")] });
    for (const about of topics) {
      for (const order of [1, 2]) site.entry(question, { id: `${about.id}-${order}`, values: { question: `${about.id} ${order}`, topic: entryRef(about), order } });
    }
    const [exams, fees] = topics;
    const rule = (about: typeof topics[number], nodeId: string) => site.attach(site.mapping({ id: `${about.id}-questions`, name: about.id, model: question, composition: card,
      mode: { kind: "collection", conditions: [{ field: "topic", operator: "equals", value: entryRef(about) }], sort: [{ field: "order", direction: "asc" }] },
      bindings: [{ field: "question", nodeId: "card", prop: "text" }] }), { nodeId, slotId: "items" });
    const home = site.page({ id: "home-page", name: "Home page", root: [node("cards", {}, {}, "first"), node("cards", {}, {}, "second")] });
    rule(exams!, "second");
    rule(fees!, "first");
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home } });
    const found = await brochureIndex(site.toSiteProject());
    const listed = found.types.find((type) => type.modelId === "question")!.entries.map((key) => found.entry(key)!.title);
    expect(listed).toEqual(["fees 1", "fees 2", "exams 1", "exams 2", "travel 1", "travel 2"]);
  });

  it("counts what an Entry holds when it has nothing else to say", async () => {
    const site = defineSite({ id: "questions", name: "Questions", componentPack: brochurePack });
    const topic = site.model({ id: "topic", name: "Topic", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }] });
    const question = site.model({ id: "question", name: "Question", kind: "collection", fields: [{ key: "question", kind: "text", label: "Question" }, { key: "topic", kind: "reference", label: "Topic", target: topic }] });
    const [exams, fees] = ["Exams", "Fees", "Travel"].map((label) => site.entry(topic, { id: label.toLowerCase(), values: { label } }));
    for (const [id, about] of [["when", exams], ["where", exams], ["how-much", fees]] as const) site.entry(question, { id, values: { question: id, topic: entryRef(about!) } });
    const home = site.page({ id: "home-page", name: "Home page", root: [node("copy", { text: "Ask away" }, {}, "copy")] });
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home } });
    const found = await brochureIndex(site.toSiteProject());
    const topics = found.types.find((type) => type.modelId === "topic")!.entries.map((key) => found.entry(key)!);
    expect(new Map(topics.map((entry) => [entry.title, entry.subtitle]))).toEqual(new Map([["Exams", "2 entries"], ["Fees", "1 entry"], ["Travel", "0 entries"]]));
  });

  it("marks changed Entries as drafts and incomplete or unplaced ones as needing attention", async () => {
    const value = structuredClone(project);
    const entries = value.providers.content[0]!.entries;
    const changed = entries.find((entry) => entry.id === "article-small-loops")!;
    const incomplete = entries.find((entry) => entry.id === "article-moving-parts")!;
    const model = value.providers.content[0]!.models.find((candidate) => candidate.id === "journal-articles")!;
    const heading = model.document.fields.find((field) => field.key === "heading")!;
    changed.values[heading.id] = "Review in tiny loops";
    delete incomplete.values[heading.id];
    entries.push({ ...structuredClone(changed), id: "article-new", lifecycle: "draft", generation: 0 });
    const site = await index(value);
    expect(site.entry(article("article-small-loops"))).toMatchObject({ state: "draft", title: "Review in tiny loops" });
    expect(site.entry(article("article-moving-parts"))!.state).toBe("attention");
    expect(site.entry(article("article-new"))!.state).toBe("attention");
    expect(site.entry(article("article-first-question"))!.state).toBe("published");
    expect(site.types.find((type) => type.modelId === "journal-articles")!.drafts).toBe(3);
    expect(site.entry(article("article-small-loops"))).toMatchObject({ drafted: true, changed: [heading.id] });
    expect(site.entry(article("article-first-question"))).toMatchObject({ drafted: false, changed: [] });
    expect(site.draftPages.has("/journal/review-in-small-loops")).toBe(true);
    expect(site.draftPages.has("/journal/start-with-the-question")).toBe(false);
  });

  it("gives a page its metadata owner and says when the title also shows on the page", async () => {
    const sitemap = project.providers.sitemaps[0]!;
    const model = project.providers.content[0]!.models.find((candidate) => candidate.id === "journal-articles")!;
    const field = (key: string) => model.document.fields.find((candidate) => candidate.key === key)!.id;
    const journal = sitemap.records[0]!.document.root[0]!.children[2]!.children[0]!;
    const row = { sitemapProviderId: sitemap.id, sitemapId: sitemap.records[0]!.id, templateId: "article", providerId: PROVIDER, modelId: "journal-articles", title: field("heading") };
    const site = await index(project, { pageMetadata: [{ ...row, pageId: journal.id, recordId: "article-small-loops" }] });
    expect(site.page("/journal/review-in-small-loops")).toMatchObject({ metadataShared: true, metadata: { recordId: "article-small-loops" } });
    expect(site.page("/journal/map-the-moving-parts")!.metadata).toBeUndefined();
  });

  it("has no page for a node no Entry makes one from", async () => {
    const value = structuredClone(project);
    const content = value.providers.content[0]!;
    content.entries = content.entries.filter((entry) => entry.modelId !== "journal-articles");
    const site = await index(value);
    expect(site.page("/journal")!.children).toEqual([]);
    expect(site.pages.map((page) => page.pathname)).toEqual(["/", "/about", "/services", "/journal"]);
  });

  it("gives a page that cannot be made an address of its own and the reason", async () => {
    const value = structuredClone(project);
    const rule = value.providers.mappings[0]!.records.find((record) => record.id === "journal-entry-mapping")!;
    rule.document.composition.recordId = "gone";
    const site = await index(value);
    const [path] = site.page("/journal")!.children;
    expect(path).toBe("/journal/…");
    expect(site.page(path!)).toMatchObject({ parent: "/journal", children: [], problem: expect.any(String) });
    expect(new Set(site.pages.map((page) => page.pathname)).size).toBe(site.pages.length);
  });
});
