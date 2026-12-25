import { beforeAll, describe, expect, it } from "vitest";
import { defineSite, entryRef, node } from "../../../../site-project/authoring";
import { brochureIndex, brochurePack, brochurePresentation, brochureSite } from "../../../../test/brochure-site";
import type { ComponentPresentation } from "../../place-names";
import type { SiteIndex } from "../../site-index";
import { ruleSentence } from "../../rules/rule-words";
import type { PageBlock } from "../page-outline";

/** A page with a section of its own words around a list, and a list of topics that each hold their questions. */
function questionsSite() {
  const site = defineSite({ id: "questions", name: "Questions", componentPack: brochurePack });
  const words = site.model({ id: "words", name: "Words", kind: "single", fields: [{ key: "title", kind: "text", label: "Title" }, { key: "note", kind: "text", label: "Note" }] });
  site.entry(words, { id: "words", values: { title: "What we teach", note: "All levels" } });
  const topic = site.model({ id: "topic", name: "Topics", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }] });
  const question = site.model({ id: "question", name: "Question", kind: "collection", fields: [{ key: "text", kind: "text", label: "Text" }, { key: "topic", kind: "reference", label: "Topic", target: topic }] });
  const home = site.page({ id: "home-page", name: "Home page", root: [node("stack", {}, { items: [
    node("splash", { title: "" }, { art: [node("cards", {}, {}, "all-questions"), node("copy", { text: "" }, {}, "note")] }, "section"),
    node("artwork", {}, {}, "divider"),
    node("stack", {}, {}, "exams-place"),
    node("stack", {}, {}, "fees-place"),
    node("sign-up", { text: "Write to us" }, {}, "letters"),
  ] }, "page")] });
  const card = site.page({ id: "card", name: "Card", root: [node("card", { text: "" }, {}, "question")] });
  site.attach(site.mapping({ id: "all", name: "All questions", model: question, composition: card, mode: { kind: "collection" }, bindings: [{ field: "text", nodeId: "question", prop: "text" }] }), { nodeId: "all-questions", slotId: "items" });
  for (const label of ["Exams", "Fees"]) {
    const about = site.entry(topic, { id: label.toLowerCase(), values: { label } });
    for (const order of [1, 2]) site.entry(question, { id: `${about.id}-${order}`, values: { text: `${label} ${order}`, topic: entryRef(about) } });
    const part = site.page({ id: `${about.id}-topic`, name: label, root: [node("splash", { title: "" }, { art: [node("cards", {}, {}, `${about.id}-questions`)] }, `${about.id}-splash`)] });
    site.attach(site.mapping({ id: `${about.id}-list`, name: label, model: question, composition: card, mode: { kind: "collection", conditions: [{ field: "topic", operator: "equals", value: entryRef(about) }] }, bindings: [{ field: "text", nodeId: "question", prop: "text" }] }), { nodeId: `${about.id}-questions`, slotId: "items" });
    site.attach(site.mapping({ id: `${about.id}-rule`, name: `${label} topic`, model: topic, composition: part, mode: { kind: "collection", pins: [entryRef(about)], limit: 1 }, bindings: [{ field: "label", nodeId: `${about.id}-splash`, prop: "title" }] }), { nodeId: `${about.id}-place`, slotId: "items" });
  }
  const rule = site.mapping({ id: "words-rule", name: "Words rule", model: words, composition: home, bindings: [{ field: "title", nodeId: "section", prop: "title" }, { field: "note", nodeId: "note", prop: "text" }] });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", mapping: rule } });
  return site.toSiteProject();
}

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
    expect(broken.outline("/about")).toEqual({ header: [], main: [], footer: [], layout: "" });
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
