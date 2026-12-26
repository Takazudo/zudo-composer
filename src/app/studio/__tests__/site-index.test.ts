import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { beforeAll, describe, expect, it } from "vitest";
import { activeComponentManifest, activeComponentProvider } from "../../../features/composer/active-pack";
import { defineSite, entryRef, node, type Model, type NodeInput } from "../../../site-project/authoring";
import { compileSiteProject } from "../../../site-project/compiler/compiler";
import type { SiteProject } from "../../../site-project/model/types";
import { brochureIndex, brochurePack, brochureSite } from "../../../test/brochure-site";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { topicsSite } from "../../../test/topics-site";
import { entryKey } from "../entry-refs";
import type { ComponentPresentation } from "../place-names";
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

/** Shared texts and links in the header of every page, a type with the texts of each page, notes with a page of their own, and a 404 page. */
function schoolSite(): SiteProject {
  const site = defineSite({ id: "school", name: "School", componentPack: brochurePack });
  const link = site.model({ id: "link", name: "Links", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }] });
  const common = site.model({ id: "common", name: "Common texts", kind: "collection", fields: [{ key: "brand", kind: "text", label: "Brand" }] });
  const words = site.model({ id: "words", name: "Page texts", kind: "collection", fields: [{ key: "title", kind: "text", label: "Title" }, { key: "heading", kind: "text", label: "Heading" }] });
  const note = site.model({ id: "note", name: "Notes", kind: "collection", fields: [{ key: "name", kind: "text", label: "Name" }, { key: "slug", kind: "slug", label: "Slug" }] });
  for (const label of ["Lessons", "Notes"]) site.entry(link, { id: label.toLowerCase(), values: { label } });
  site.entry(common, { id: "common", values: { brand: "School" } });
  const texts = [["home", "Learn to draw"], ["not-found", "No such page"]].map(([id, heading]) => ({ id: id!, entry: site.entry(words, { id: id!, values: { title: `${heading} | School`, heading: heading! } }) }));
  for (const name of ["Paper", "Pencils"]) site.entry(note, { id: name.toLowerCase(), values: { name, slug: name.toLowerCase() } });

  const framed = (id: string, ...main: NodeInput[]) => site.page({ id: `${id}-page`, name: id, root: [
    node("frame", {}, { header: [node("cards", {}, {}, `${id}-links`), node("stack", {}, {}, `${id}-brand`)], main, footer: [] }, `${id}-frame`),
  ] });
  const [home, missing] = texts.map(({ id }) => framed(id, node("stack", {}, {}, `${id}-lead`)));
  const detail = framed("note", node("heading", { text: "" }, {}, "note-name"), node("cards", {}, {}, "more-notes"));
  const row = (id: string, model: Model, field: string, component: string, one?: { pins?: { providerId: string; modelId: string; recordId: string }[] }) => site.mapping({ id, name: id, model, mode: { kind: "collection", ...(one && { limit: 1, ...one }) },
    composition: site.page({ id: `${id}-part`, name: id, root: [node(component, { text: "" }, {}, `${id}-text`)] }), bindings: [{ field, nodeId: `${id}-text`, prop: "text" }] });
  const links = row("links", link, "label", "card"), brand = row("brand", common, "brand", "copy", {});
  for (const id of ["home", "not-found", "note"]) {
    site.attach(links, { nodeId: `${id}-links`, slotId: "items" });
    site.attach(brand, { nodeId: `${id}-brand`, slotId: "items" });
  }
  site.attach(row("notes", note, "name", "card"), { nodeId: "more-notes", slotId: "items" });
  for (const { id, entry } of texts) site.attach(row(`${id}-words`, words, "heading", "heading", { pins: [entryRef(entry)] }), { nodeId: `${id}-lead`, slotId: "items" });
  const notes = site.mapping({ id: "note-rule", name: "Note", model: note, composition: detail, mode: { kind: "collection" }, bindings: [{ field: "name", nodeId: "note-name", prop: "text" }] });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home!, children: [
    { id: "note", title: "Note", slug: "notes", mapping: notes, route: "entry-field", field: "slug" },
    { id: "not-found", title: "404", slug: "404.html", page: missing! },
  ] } });
  return site.toSiteProject();
}
const pageTexts = ["home", "not-found"].map((id) => ({ sitemapProviderId: "sitemap-filesystem", sitemapId: "main", pageId: id, templateId: "page", providerId: PROVIDER, modelId: "words", recordId: id, title: "words-title" }));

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

  it("offers the lists of a page that nothing was added to yet", async () => {
    const site = brochureSite();
    const provider = site.providers.content[0]!;
    provider.entries = provider.entries.filter(({ modelId }) => modelId !== "course");
    const groups = async () => (await brochureIndex(site)).groups("/").map(({ kind, type, entries, shared }) => [type.split("/")[1], kind, entries.length, shared]);
    expect(await groups()).toEqual([["home-copy", "single", 1, false], ["course", "list", 0, false]]);
    site.collectionAttachments[0]!.target = { nodeId: "home-splash", slotId: "art" };
    expect(await groups()).toEqual([["course", "list", 0, false], ["home-copy", "single", 1, false]]);
    // Entries that source code picks, or a spot for one of them, take nothing new.
    const { mode } = site.providers.mappings[0]!.records.find(({ id }) => id === site.collectionAttachments[0]!.mapping.recordId)!.document;
    if (mode.kind === "collection") mode.query.limit = 1;
    expect(await groups()).toEqual([["home-copy", "single", 1, false]]);
  });

  it("names a spot inside an attached fragment by its own place, not by the fragment's heading", async () => {
    const site = defineSite({ id: "prices", name: "Prices", componentPack: brochurePack });
    const words = site.model({ id: "words", name: "Words", kind: "collection", fields: [{ key: "title", kind: "text", label: "Title" }, { key: "note", kind: "text", label: "Note" }] });
    site.entry(words, { id: "words", values: { title: "What it costs", note: "Paper is included" } });
    const part = site.page({ id: "part", name: "Prices", root: [node("splash", { title: "" }, { art: [node("copy", { text: "" }, {}, "note")] }, "prices")] });
    const home = site.page({ id: "home-page", name: "Home page", root: [node("stack", {}, {}, "place"), node("copy", { text: "See you" }, {}, "end")] });
    site.attach(site.mapping({ id: "words-rule", name: "Words", model: words, composition: part, mode: { kind: "collection", limit: 1 }, bindings: [{ field: "title", nodeId: "prices", prop: "title" }, { field: "note", nodeId: "note", prop: "text" }] }), { nodeId: "place", slotId: "items" });
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home } });
    const labels = async (copy: ComponentPresentation[string]) => (await brochureIndex(site.toSiteProject(), { components: { stack: { transparent: true }, splash: { labelProp: "title" }, copy } })).placementsOn("/").map(({ placement }) => placement.label);
    expect(await labels({})).toEqual(["What it costs"]);
    expect(await labels({ place: "{section} note" })).toEqual(["What it costs", "What it costs note"]);
    expect(await labels({ place: "Small print" })).toEqual(["What it costs", "Small print"]);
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

  it("keeps a list where the page shows it when a shared Entry frames it", async () => {
    const site = defineSite({ id: "shop", name: "Shop", componentPack: brochurePack });
    const type = (id: string) => {
      const made = site.model({ id, name: id, kind: "collection", fields: [{ key: "text", kind: "text" }] });
      site.entry(made, { id, values: { text: id } });
      return made;
    };
    const row = (id: string, model: Model, component: string, prop: string) => site.mapping({
      id, name: id, model, mode: { kind: "collection", limit: 1 }, bindings: [{ field: "text", nodeId: id, prop }],
      composition: site.page({ id: `${id}-part`, name: id, root: [node(component, {}, {}, id)] }),
    });
    const stacks = (page: string, parts: string[]) => site.page({ id: `${page}-page`, name: page, root: parts.map((part) => node("stack", {}, {}, `${page}-${part}`)) });
    const common = type("common"), words = type("words"), price = type("price");
    const home = stacks("home", ["head", "lead", "prices"]), about = stacks("about", ["head"]);
    const brand = row("brand", common, "copy", "text");
    for (const page of ["home", "about"]) site.attach(brand, { nodeId: `${page}-head`, slotId: "items" });
    site.attach(row("lead", words, "copy", "text"), { nodeId: "home-lead", slotId: "items" });
    site.attach(row("table", common, "splash", "title"), { nodeId: "home-prices", slotId: "items" });
    site.attach(row("price", price, "card", "text"), { nodeId: "table", slotId: "art" });
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home, children: [{ id: "about", title: "About", slug: "about", page: about }] } });
    const found = await brochureIndex(site.toSiteProject());
    expect(found.groups("/").map((group) => [found.type(group.type)!.modelId, group.shared])).toEqual([["words", false], ["price", false], ["common", true]]);
  });

  it("opens an Entry where a page says most about it", async () => {
    const site = defineSite({ id: "guide", name: "Guide", componentPack: brochurePack });
    const field = (key: string) => ({ key, kind: "text", label: key }) as const;
    const common = site.model({ id: "common", name: "Common texts", kind: "collection", fields: [field("brand"), field("motto")] });
    const topic = site.model({ id: "topic", name: "Topics", kind: "collection", fields: [field("name")] });
    const question = site.model({ id: "question", name: "Questions", kind: "collection", fields: [field("text"), field("answer")] });
    const entries = { common: site.entry(common, { id: "common", values: { brand: "School", motto: "Come and draw" } }), topic: site.entry(topic, { id: "fees", values: { name: "Fees" } }),
      question: site.entry(question, { id: "paper", values: { text: "Is paper included?", answer: "Yes" } }) };
    const attach = (at: string, slotId: string, model: Model, root: NodeInput, bindings: { field: string; nodeId: string; prop: string }[]) => {
      const id = `${at}-${model.id}`;
      site.attach(site.mapping({ id, name: id, model, mode: { kind: "collection" }, composition: site.page({ id: `${id}-part`, name: id, root: [root] }), bindings }), { nodeId: at, slotId });
    };
    const word = (at: string, model: Model, key: string, component: string) => attach(at, "items", model, node(component, { text: "" }, {}, `${at}-text`), [{ field: key, nodeId: `${at}-text`, prop: "text" }]);
    const stacks = (...ids: string[]) => ids.map((id) => node("stack", {}, {}, id));
    const home = site.page({ id: "home-page", name: "Home", root: stacks("home-header", "teaser", "motto", "topic-links", "question-links", "topics") });
    const about = site.page({ id: "about-page", name: "About", root: stacks("about-header") });
    for (const at of ["home-header", "about-header"]) word(at, common, "brand", "heading");
    word("teaser", common, "motto", "card");
    word("motto", common, "motto", "copy");
    word("topic-links", topic, "name", "card");
    word("question-links", question, "text", "card");
    attach("topics", "items", topic, node("splash", { title: "" }, { art: stacks("questions") }, "topic"), [{ field: "name", nodeId: "topic", prop: "title" }]);
    attach("questions", "items", question, node("splash", { title: "" }, { art: [node("copy", { text: "" }, {}, "answer")] }, "question"), [{ field: "text", nodeId: "question", prop: "title" }, { field: "answer", nodeId: "answer", prop: "text" }]);
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home, children: [{ id: "about", title: "About", slug: "about", page: about }] } });
    const markdown: ComponentPackManifest = { ...brochurePack.manifest, components: brochurePack.manifest.components.map((component) => (component.id === "copy"
      ? { ...component, fields: [{ prop: "text", label: "Text", schema: { type: "string" }, editor: { kind: "text", multiline: true, mode: "markdown-source" } }] } : component)) };
    const found = await brochureIndex(site.toSiteProject(), { manifest: markdown, components: { heading: { place: "Header" }, card: { place: "Link" }, splash: { place: "Section" }, copy: {} } });
    const at = (entry: keyof typeof entries, pathname?: string, fieldId?: string) => {
      const place = found.mainPlacement(entryKey(entryRef(entries[entry])), pathname, fieldId);
      return place && [place.pathname, place.label];
    };
    // All of its fields rather than one, what holds others rather than a link to it, and running text rather than a line.
    expect([at("question", "/"), at("topic", "/"), at("common", "/")]).toEqual([["/", "Section"], ["/", "Section"], ["/", "Copy"]]);
    // The header only where the page has nothing else, or where it is what shows the field.
    expect([at("common", "/about"), at("common", "/", "common-brand")]).toEqual([["/about", "Header"], ["/", "Header"]]);
    // Another page when this one does not show the Entry, or the field.
    expect([at("topic", "/about"), at("topic"), at("common", "/about", "common-motto"), at("topic", "/", "topic-none")]).toEqual([["/", "Section"], ["/", "Section"], ["/", "Copy"], undefined]);
  });

  it("knows what the rules behind a page's lists ask for", async () => {
    const index = await brochureIndex(brochureSite());
    const course = index.types.find((type) => type.modelId === "course")!;
    expect(index.lists("/").filter(({ type }) => type === course.key).map(({ query }) => query.conditions)).toEqual([[{ fieldId: "course-open", operator: "equals", value: true }]]);
    expect(index.lists("/about").filter(({ type }) => type === course.key)).toEqual([]);
  });

  it("tells each list inside another Entry what it asks for there", async () => {
    const index = await brochureIndex(topicsSite());
    const question = index.types.find((type) => type.modelId === "question")!;
    const [field] = question.model.document.fields.filter(({ key }) => key === "topic");
    const topic = (recordId: string) => ({ providerId: question.providerId, modelId: "topic", recordId });
    expect(index.lists("/").filter(({ type }) => type === question.key).map(({ query }) => query.conditions)).toEqual(["exams", "fees", "travel"].map((id) => [{ fieldId: field!.id, operator: "equals", value: topic(id) }]));
    // The topics group their questions, in the order the page shows them.
    expect(question.scopeField).toBe(field!.id);
    expect(question.entries.map((key) => index.entry(key)!.title)).toEqual(["Exams 1", "Exams 2", "Fees 1", "Fees 2"]);
    expect(index.groups("/").map(({ type, entries }) => [index.type(type)!.name, entries.length])).toEqual([["Questions", 4], ["Topics", 3]]);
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

  it("leaves a type ungrouped once more of its lists show every Entry together", async () => {
    const titles = async (...together: { id: string; attached: boolean }[]) => {
      const project = topicsSite();
      const rules = project.providers.mappings[0]!.records;
      const attachment = project.collectionAttachments.find(({ mapping }) => mapping.recordId === "its-questions")!;
      for (const { id, attached } of together) {
        const rule = structuredClone(rules.find((record) => record.id === "its-questions")!);
        if (rule.document.mode.kind === "collection") rule.document.mode.query.conditions = [];
        rules.push({ ...rule, id, document: { ...rule.document, id } });
        if (attached) project.collectionAttachments.push({ ...attachment, mapping: { ...attachment.mapping, recordId: id }, target: { nodeId: id, slotId: "items" } });
      }
      const found = await brochureIndex(project);
      return found.types.find((type) => type.modelId === "question")!.entries.map((key) => found.entry(key)!.title);
    };
    const grouped = ["Exams 1", "Exams 2", "Fees 1", "Fees 2"];
    expect(await titles({ id: "all", attached: true })).toEqual(grouped);
    expect(await titles({ id: "all", attached: true }, { id: "archive", attached: true })).toEqual(["Exams 1", "Fees 1", "Exams 2", "Fees 2"]);
    expect(await titles({ id: "all", attached: true }, { id: "pages", attached: false })).toEqual(grouped);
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

  it("counts an Entry in the trash as a draft as long as visitors see it, on its type and on the pages that list it", async () => {
    const removing = async (recordId: string, change: (before: SiteProject) => void = () => {}) => {
      const published = brochureSite();
      change(published);
      const saved = structuredClone(published), content = saved.providers.content[0]!;
      (content as { entries: typeof content.entries }).entries = content.entries.filter(({ id }) => id !== recordId);
      const { removed, draftPages, types } = await brochureIndex(saved, { published });
      return { removed, pages: [...draftPages], drafts: types.map(({ drafts }) => drafts) };
    };
    const row = (recordId: string, title: string) => ({ key: entryKey({ providerId: PROVIDER, modelId: "course", recordId }), type: `${PROVIDER}/course`, title });
    expect(await removing("course-2")).toEqual({ removed: [row("course-2", "Oil painting")], pages: ["/"], drafts: [0, 1] });
    expect(await removing("course-3")).toEqual({ removed: [row("course-3", "Printmaking")], pages: [], drafts: [0, 1] });
    const one = (before: SiteProject) => { const { mode } = before.providers.mappings[0]!.records.find(({ id }) => id === "open-courses")!.document; if (mode.kind === "collection") Object.assign(mode.query, { limit: 1 }); };
    expect((await removing("course-2", one)).pages).toEqual([]);
    const offline = (before: SiteProject) => { before.providers.content[0]!.entries.find(({ id }) => id === "course-2")!.lifecycle = "draft"; };
    expect(await removing("course-2", offline)).toEqual({ removed: [], pages: [], drafts: [0, 0] });
  });

  it("waits for nothing once an Entry is off the site, until its text changes", async () => {
    const heading = project.providers.content[0]!.models.find(({ id }) => id === "journal-articles")!.document.fields.find(({ key }) => key === "heading")!.id;
    const off = (values: Record<string, string>) => {
      const value = structuredClone(project);
      const entry = value.providers.content[0]!.entries.find(({ id }) => id === "article-small-loops")!;
      entry.lifecycle = "draft"; Object.assign(entry.values, values);
      return value;
    };
    const quiet = await index(off({}), { published: off({}) });
    expect(quiet.entry(article("article-small-loops"))).toMatchObject({ offline: true, drafted: false, state: "draft", placements: [] });
    expect(quiet.types.find(({ modelId }) => modelId === "journal-articles")!.drafts).toBe(0);
    expect((await index(off({ [heading]: "Later" }), { published: off({}) })).entry(article("article-small-loops"))).toMatchObject({ offline: true, drafted: true, changed: [heading] });
  });

  it("calls an Entry that leaves with the next publish a draft, although no page of the draft shows it", async () => {
    const value = structuredClone(project);
    value.providers.content[0]!.entries.find(({ id }) => id === "article-small-loops")!.lifecycle = "draft";
    expect((await index(value)).entry(article("article-small-loops"))).toMatchObject({ offline: false, drafted: true, state: "draft", placements: [] });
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

  it("shows addresses as visitors get them", async () => {
    const addresses = async (trailingSlash: boolean) => (await brochureIndex(schoolSite(), { site: { name: "School", trailingSlash } })).pages.map(({ pathname, address }) => [pathname, address]);
    expect(await addresses(true)).toEqual([["/", "/"], ["/notes/paper", "/notes/paper/"], ["/notes/pencils", "/notes/pencils/"], ["/404.html", "/404.html"]]);
    expect((await addresses(false))[1]).toEqual(["/notes/paper", "/notes/paper"]);
  });

  it("tells the texts of a page from what every page shares, which comes last and starts with its texts", async () => {
    const site = await brochureIndex(schoolSite(), { pageMetadata: pageTexts });
    const groups = (pathname: string) => site.groups(pathname).map((group) => [group.kind, site.type(group.type)!.modelId, group.shared, group.entries.length]);
    expect(groups("/")).toEqual([["page-text", "words", false, 1], ["single", "common", true, 1], ["list", "link", true, 2]]);
    expect(site.heading("/")).toBe("Learn to draw");
    expect(site.page("/")).toMatchObject({ metadata: { recordId: "home" }, metadataShared: false });
  });

  it("knows the texts of a page search engines never list, without metadata for it", async () => {
    const site = await brochureIndex(schoolSite(), { pageMetadata: pageTexts });
    expect(site.page("/404.html")).toMatchObject({ system: true, texts: { providerId: PROVIDER, modelId: "words", recordId: "not-found" } });
    expect(site.page("/404.html")!.metadata).toBeUndefined();
    expect(site.groups("/404.html").map((group) => group.kind)).toContain("page-text");
  });

  it("lists only its own Entry on a page made from one", async () => {
    const site = await brochureIndex(schoolSite());
    const notes = (pathname: string) => site.groups(pathname).filter((group) => site.type(group.type)!.modelId === "note").map((group) => group.entries.map((key) => site.entry(key)!.title));
    expect([notes("/notes/paper"), notes("/notes/pencils")]).toEqual([[["Paper"]], [["Pencils"]]]);
  });

  it("orders the types as the host asks and keeps the others after them", async () => {
    const order = async (typeOrder?: readonly string[]) => (await brochureIndex(schoolSite(), typeOrder ? { typeOrder } : {})).types.map((type) => type.modelId);
    expect(await order()).toEqual(["link", "common", "words", "note"]);
    expect(await order(["words", "gone", "common"])).toEqual(["words", "common", "link", "note"]);
  });

  it("treats a type with one Entry as single when no rule would ever choose another", async () => {
    const single = async (change: (project: SiteProject) => void = () => {}) => {
      const value = schoolSite();
      change(value);
      return (await brochureIndex(value)).types.find((type) => type.modelId === "common")!.single;
    };
    const query = (value: SiteProject) => {
      const { mode } = value.providers.mappings[0]!.records.find((record) => record.id === "brand")!.document;
      return mode.kind === "collection" ? mode.query : undefined!;
    };
    const entries = (value: SiteProject) => value.providers.content[0]!.entries;
    expect(await single()).toBe(true);
    expect(await single((value) => { query(value).pins = [{ providerId: PROVIDER, modelId: "common", recordId: "common" }]; })).toBe(true);
    expect(await single((value) => { query(value).limit = 2; })).toBe(false);
    expect(await single((value) => { query(value).sort = [{ fieldId: "common-brand", direction: "asc" }]; })).toBe(false);
    expect(await single((value) => { entries(value).push({ ...structuredClone(entries(value).find((entry) => entry.id === "common")!), id: "another" }); })).toBe(false);
  });

  it("goes by the order the authors set, whatever most lists sort by", async () => {
    const titles = async (change: (project: SiteProject) => void = () => {}) => {
      const value = brochureSite();
      change(value);
      const found = await brochureIndex(value);
      return found.types.find((type) => type.modelId === "course")!.entries.map((key) => found.entry(key)!.title);
    };
    const byName = (value: SiteProject, ...rules: string[]) => {
      for (const { id, document: { mode } } of value.providers.mappings[0]!.records) if (rules.includes(id) && mode.kind === "collection") mode.query.sort = [{ fieldId: "course-name", direction: "desc" }];
    };
    expect(await titles()).toEqual(["Figure drawing", "Oil painting", "Printmaking"]);
    expect(await titles((value) => byName(value, "course-page-rule"))).toEqual(["Figure drawing", "Oil painting", "Printmaking"]);
    expect(await titles((value) => byName(value, "course-page-rule", "open-courses"))).toEqual(["Printmaking", "Oil painting", "Figure drawing"]);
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

  it.each([[1, 3], [3, 1]])("leaves an address to the page visitors find there when course %i takes the one of course %i", async (taker, owner) => {
    const saved = brochureSite(), draft = structuredClone(saved);
    const course = (value: SiteProject, number: number) => value.providers.content[0]!.entries.find(({ id }) => id === `course-${number}`)!;
    const key = (number: number) => entryKey({ providerId: PROVIDER, modelId: "course", recordId: `course-${number}` });
    const slug = course(saved, owner).values["course-slug"]!;
    course(draft, taker).values["course-slug"] = slug;
    course(draft, owner).values["course-name"] = "Also changed";
    const site = await brochureIndex(draft, { published: saved });
    expect(site.page(`/courses/${slug}`)).toMatchObject({ entry: key(owner), title: "Also changed" });
    expect(site.page(`/courses/${slug}`)!.problem).toBeUndefined();
    expect(site.placementsOn(`/courses/${slug}`).map(({ entry }) => entry)).toEqual([key(owner)]);
    expect(site.pages.filter(({ problem }) => problem)).toMatchObject([{ entry: key(taker), pathname: `/courses/${slug}/…`, problem: "Another page has the same address." }]);
    expect(site.draftPages).toContain(`/courses/${slug}/…`);
  });

  it("leaves out what lies below a page that lost its address", async () => {
    const value = brochureSite();
    const top = value.providers.sitemaps[0]!.records[0]!.document.root[0]!;
    const about = top.children.find(({ id }) => id === "about")!;
    const below = (id: string, slug: string) => ({ ...structuredClone(top), id, slug, children: [] });
    top.children.push({ ...structuredClone(about), id: "about-again", children: [below("again-team", "team"), below("again-press", "press")] });
    about.children.push(below("team", "team"));
    const site = await brochureIndex(value);
    const inside = site.pages.filter(({ pathname }) => pathname.startsWith("/about"));
    expect(inside.map(({ pathname, nodeId, problem }) => [pathname, nodeId, problem])).toEqual([
      ["/about", "about", undefined], ["/about/team", "team", undefined], ["/about/…", "about-again", "Another page has the same address."],
    ]);
    expect([site.placementsOn("/about/team"), site.placementsOn("/about/press")].map(({ length }) => length > 0)).toEqual([true, false]);
  });
});
