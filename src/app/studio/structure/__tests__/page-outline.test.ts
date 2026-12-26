import { beforeAll, describe, expect, it } from "vitest";
import { defineSite, entryRef, node } from "../../../../site-project/authoring";
import { brochureIndex, brochurePack, brochurePresentation, brochureSite } from "../../../../test/brochure-site";
import { topicsSite } from "../../../../test/topics-site";
import { entryKey } from "../../entry-refs";
import type { ComponentPresentation } from "../../place-names";
import type { SiteIndex } from "../../site-index";
import { ruleSentence } from "../../rules/rule-words";
import type { PageBlock } from "../page-outline";
import { questionsSite } from "./questions-site";

const cards = (blocks: readonly PageBlock[]) => blocks.map(({ title, icon, note }) => [title, icon, note]);
const outline = async (components: ComponentPresentation) => (await brochureIndex(questionsSite(), { components: { ...brochurePresentation, ...components } })).outline("/").main;

describe("page outline", () => {
  let site: SiteIndex;
  beforeAll(async () => { site = await brochureIndex(brochureSite()); });

  it("sets what every page shares apart from the page's own sections", () => {
    for (const { pathname } of site.pages) {
      const { header, footer } = site.outline(pathname);
      expect(cards(header), pathname).toEqual([["Copy", "panel-top", "Shared · 5 pages"]]);
      expect(cards(footer), pathname).toEqual([["Copy", "panel-bottom", "Shared · 5 pages"]]);
    }
    expect(site.outline("/").layout).toBe("Home page in Site frame");
  });

  it("reads a list in the template as content that every page shares", async () => {
    const framed = defineSite({ id: "framed", name: "Framed", componentPack: brochurePack });
    const link = framed.model({ id: "link", name: "Links", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }] });
    const entries = ["Lessons", "Notes"].map((label) => framed.entry(link, { id: label.toLowerCase(), values: { label } }));
    const template = framed.template({ id: "frame", name: "Frame", outlet: { target: { parentId: "frame", slotId: "main" } }, root: [
      node("frame", {}, { header: [node("cards", {}, {}, "frame-links")], main: [], footer: [] }, "frame"),
    ] });
    const part = framed.page({ id: "link-part", name: "Link", root: [node("card", { text: "" }, {}, "link")] });
    const links = framed.mapping({ id: "links", name: "Header links", model: link, composition: part, mode: { kind: "collection" }, bindings: [{ field: "label", nodeId: "link", prop: "text" }] });
    framed.attach(links, { nodeId: "frame-links", slotId: "items" });
    const page = (id: string) => framed.page({ id: `${id}-page`, name: id, template, root: [node("copy", { text: id }, {}, `${id}-copy`)] });
    framed.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: page("home"), children: [{ id: "about", title: "About", slug: "about", page: page("about") }] } });
    const read = await brochureIndex(framed.toSiteProject());
    const keys = entries.map((entry) => entryKey(entryRef(entry)));
    for (const { pathname } of read.pages) {
      expect(read.groups(pathname), pathname).toEqual([expect.objectContaining({ kind: "list", shared: true, entries: keys })]);
      const { header, main } = read.outline(pathname);
      expect(cards(header), pathname).toEqual([["Cards", "panel-top", "Shared · 2 pages"]]);
      expect(header[0], pathname).toMatchObject({ fields: ["Label"], lists: [{ name: "Header links" }], parts: [{ title: "Card", count: 2 }] });
      expect(cards(main), pathname).toEqual([["Copy", "file-code-2", "Set in source code"]]);
    }
    expect(read.entry(keys[0]!)!.placements.map(({ pathname, label }) => [pathname, label])).toEqual([["/", "Cards"], ["/about", "Cards"]]);
  });

  it("names each section by its heading and says where its content comes from", () => {
    expect(cards(site.outline("/").main)).toEqual([
      ["Hero", "file-text", "Home copy"],
      ["Our courses", "list", "Course · 2 entries"],
      ["Artwork", "image", "Decoration"],
      ["Copy", "file-text", "Home copy"],
      ["Newsletter sign-up", "mail", "Set in source code"],
    ]);
    expect(cards(site.outline("/about").main)).toEqual([["Who we are", "file-code-2", "Set in source code"], ["Where to find us", "file-code-2", "Set in source code"]]);
  });

  it("lists the components of a section, repeated ones once, with the rule that fills its list", () => {
    const [hero, courses] = site.outline("/").main;
    expect(hero).toMatchObject({ decoration: false, fields: ["Title"], lists: [], parts: [{ title: "Artwork", count: 1, depth: 0 }] });
    expect(courses.fields).toEqual(["Name"]);
    expect(courses.parts.map(({ title, count, depth }) => [title, count, depth])).toEqual([["Section heading", 1, 0], ["Card", 2, 0]]);
    expect(courses.lists).toEqual([{ name: "Open courses", mapping: { providerId: "mapping-filesystem", recordId: "open-courses" },
      rule: "Published entries · Open for booking is “on” · sorted by Order, ascending · up to 6" }]);
    // The card stands for the list itself, so locating it points at the list and not at its heading.
    expect(site.nodes("/").node(courses.nodeId)?.nodeId).toBe("home-courses");
  });

  it("does not call a section by the title of the very Entry it shows", () => {
    expect(cards(site.outline("/courses/oil-painting").main)).toEqual([["Section heading", "file-text", "Course"], ["Copy", "file-code-2", "Set in source code"]]);
  });

  it("keeps a container the host names, and the pack's title where the host has none", async () => {
    const named = await brochureIndex(brochureSite(), { components: { ...brochurePresentation, stack: { name: "Page body" }, splash: {} } });
    expect(cards(named.outline("/").main).map(([title]) => title)).toEqual(["Splash", "Our courses", "Artwork", "Copy", "Newsletter sign-up"]);
    const plain = await brochureIndex(brochureSite(), { components: {} });
    expect(cards(plain.outline("/about").main).map(([title]) => title)).toEqual(["Section heading", "Copy", "Section heading", "Copy"]);
  });

  it("calls a container by the one block that shared words put in it, and a list of one Entry by itself", async () => {
    const site = defineSite({ id: "words", name: "Words", componentPack: brochurePack });
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: site.page({ id: "home-page", name: "Home page", root: [node("cards", {}, {}, "box"), node("cards", {}, {}, "news")] }) } });
    const fill = (name: string, component: string, nodeId: string, limit?: number) => {
      const model = site.model({ name, kind: "collection", fields: [{ key: "text", kind: "text" }] });
      site.entry(model, { id: `${nodeId}-words`, values: { text: "Hello" } });
      const composition = site.page({ name: `${name} part`, root: [node(component, {}, {}, `${nodeId}-part`)] });
      const rule = site.mapping({ name, model, composition, mode: { kind: "collection", ...(limit ? { limit } : {}) }, bindings: [{ field: "text", nodeId: `${nodeId}-part`, prop: "text" }] });
      site.attach(rule, { nodeId, slotId: "items" });
    };
    fill("Site copy", "sign-up", "box", 1);
    fill("News", "card", "news");
    expect(cards((await brochureIndex(site.toSiteProject())).outline("/").main)).toEqual([["Newsletter sign-up", "file-text", "Site copy"], ["Cards", "file-text", "News"]]);
  });

  it("gives every spot the host named its own card, and the words around them after all of them", async () => {
    const main = await outline({ splash: { place: "Heading", labelProp: "title" }, copy: { place: "{section} note" } });
    expect(cards(main)).toEqual([
      ["What we teach", "list", "Question · 4 entries"],
      ["Artwork", "image", "Decoration"],
      ["Heading", "list", "Topics · 2 entries"],
      ["Exams", "list", "Question · 2 entries"],
      ["Fees", "list", "Question · 2 entries"],
      ["What we teach note", "file-text", "Words"],
      ["Newsletter sign-up", "mail", "Set in source code"],
    ]);
    // The topics are a list of their own, each one with the questions it brings.
    expect(main.slice(2, 5).map(({ lists }) => lists.map(({ name }) => name))).toEqual([["Exams topic", "Fees topic"], ["Exams"], ["Fees"]]);
    expect(main[2]).toMatchObject({ fields: ["Label"], parts: [{ title: "Heading", count: 2, depth: 0 }] });

    expect(cards(await outline({ splash: { place: "Heading", labelProp: "title" }, copy: { place: "Note" }, "sign-up": { place: "Letters" } })).filter(([, icon]) => icon !== "list")).toEqual([
      ["Note", "file-text", "Words"],
      ["Artwork", "image", "Decoration"],
      ["Letters", "mail", "Set in source code"],
    ]);
  });

  it("gives a text the host named apart a card of its own, and none to a component with nothing else", async () => {
    const main = await outline({ splash: { place: "Heading", labelProp: "title" }, copy: { place: "Note", propPlaces: { text: "Small print" } } });
    expect(cards(main).filter(([, icon]) => icon === "file-text")).toEqual([["Small print", "file-text", "Words"]]);
    expect(main.at(-2)).toMatchObject({ component: "copy", fields: ["Note"], parts: [{ title: "Note", count: 1 }], lists: [] });
  });

  it("names both rules where one list stands inside the Entries of another", async () => {
    const { main } = (await brochureIndex(topicsSite(), { components: { ...brochurePresentation, splash: { name: "Topic", place: "Topics" } } })).outline("/");
    expect(main.map(({ title, note, lists }) => [title, note, lists.map(({ name }) => name)])).toEqual([
      ["Topics", "Questions · 2 entries", ["Every topic", "Its questions"]],
      ["Topics", "Questions · 2 entries", ["Every topic", "Its questions"]],
      ["Topics", "Topics", ["Every topic", "Its questions"]],
    ]);
  });

  it("tells where a rule shows even when no card lists it", async () => {
    const project = questionsSite();
    const [content] = project.providers.content;
    const components = { ...brochurePresentation, splash: { propPlaces: { title: "Topic title" } } };
    const spots = async () => {
      const { rules } = (await brochureIndex(project, { components })).outline("/");
      return Object.fromEntries(["exams-rule", "exams-list", "fees-rule", "fees-list"].map((id) => [id, rules.flatMap(({ mapping, title }) => (mapping.recordId === id ? [title] : []))]));
    };
    // Without its questions, the part of the exams holds one text, and that has a card of its own.
    content!.entries = content!.entries.filter(({ id }) => !/^exams-\d$/.test(id));
    expect(await spots()).toEqual({ "exams-rule": ["Topic title"], "exams-list": ["Topic title"], "fees-rule": ["Splash"], "fees-list": ["Splash"] });
    // A rule that picks nothing now still belongs to its page.
    const { mode } = project.providers.mappings[0]!.records.find(({ id }) => id === "exams-rule")!.document;
    const label = content!.models.find(({ id }) => id === "topic")!.document.fields[0]!.id;
    if (mode.kind === "collection") Object.assign(mode.query, { pins: [], conditions: [{ fieldId: label, operator: "equals", value: "Drawing" }] });
    expect(await spots()).toEqual({ "exams-rule": ["Home"], "exams-list": [], "fees-rule": ["Splash"], "fees-list": ["Splash"] });
  });

  it("calls nothing shared on a site of one page", async () => {
    const project = brochureSite();
    project.providers.sitemaps[0]!.records[0]!.document.root[0]!.children = [];
    const single = await brochureIndex(project);
    expect(single.pages.map((page) => page.pathname)).toEqual(["/"]);
    expect(single.outline("/")).toMatchObject({ header: [], footer: [] });
    expect(single.outline("/").main[0].title).toBe("Copy");
  });

  it("has an empty outline for a page that does not compile", async () => {
    const project = brochureSite();
    project.providers.sitemaps[0]!.records[0]!.document.root[0]!.children[0]!.source = { kind: "unassigned" };
    const broken = await brochureIndex(project);
    expect(broken.outline("/about")).toEqual({ header: [], main: [], footer: [], rules: [], layout: "" });
  });

  it("puts every part of a rule into words", () => {
    const type = site.types.find((candidate) => candidate.modelId === "course")!;
    const field = (key: string) => type.model.document.fields.find((candidate) => candidate.key === key)!.id;
    const query = { publication: "include-drafts", limit: 3, sort: [{ fieldId: field("name"), direction: "desc" }],
      pins: [{ providerId: "content-filesystem", modelId: "course", recordId: "course-1" }],
      conditions: [{ fieldId: field("open"), operator: "not-equals", value: false }, { fieldId: field("slug"), operator: "exists" }, { fieldId: "gone", operator: "contains", value: "ink" }] } as const;
    expect(ruleSentence(structuredClone(query) as never, type, () => "")).toBe("Published and draft entries · Open for booking is not “off” · Slug is filled in · gone contains “ink” · sorted by Name, descending · 1 pinned first · up to 3");
  });
});
