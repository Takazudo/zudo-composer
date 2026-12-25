import { beforeAll, describe, expect, it } from "vitest";
import { brochureIndex, brochurePresentation, brochureSite } from "../../../../test/brochure-site";
import type { SiteIndex } from "../../site-index";
import { ruleSentence } from "../../rules/rule-words";
import type { PageBlock } from "../page-outline";

const cards = (blocks: readonly PageBlock[]) => blocks.map(({ title, icon, note }) => [title, icon, note]);

describe("page outline", () => {
  let site: SiteIndex;
  beforeAll(async () => { site = await brochureIndex(brochureSite()); });

  it("sets what every page shares apart from the page's own sections", () => {
    for (const { pathname } of site.pages) {
      const { header, footer } = site.outline(pathname);
      expect(cards(header), pathname).toEqual([["Copy", "panel-top", "Shared · 5 pages"]]);
      expect(cards(footer), pathname).toEqual([["Copy", "panel-bottom", "Shared · 5 pages"]]);
    }
    expect(site.outline("/")).toMatchObject({ composition: "Home page", template: "Site frame" });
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
    expect(broken.outline("/about")).toEqual({ header: [], main: [], footer: [] });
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
