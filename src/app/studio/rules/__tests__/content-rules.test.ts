import { beforeAll, describe, expect, it } from "vitest";
import { brochureIndex, brochurePresentation, brochureSite } from "../../../../test/brochure-site";
import type { SiteProject } from "../../../../site-project/model/types";
import { topicsSite } from "../../../../test/topics-site";
import type { SiteIndex } from "../../site-index";
import { contentRules, namedInWords, type ContentRule } from "../content-rules";
import { ruleSentence, ruleWords } from "../rule-words";

let project: SiteProject;
let index: SiteIndex;
let rules: readonly ContentRule[];
const rule = (id: string) => rules.find((candidate) => candidate.record.id === id)!;
beforeAll(async () => {
  project = brochureSite();
  index = await brochureIndex(project);
  rules = contentRules(index, project);
});

describe("Content rules", () => {
  it("tells lists, pages made from Entries and single pages apart, and says what each shows where", () => {
    expect(rules.map(({ record, kind, type }) => [record.id, kind, type.name])).toEqual([["home-copy-rule", "page", "Home copy"], ["open-courses", "list", "Course"], ["course-page-rule", "pages", "Course"]]);
    const titles = (id: string) => rule(id).entries.map((key) => index.entry(key)!.title);
    expect(titles("open-courses")).toEqual(["Figure drawing", "Oil painting"]);
    expect(titles("course-page-rule")).toEqual(["Figure drawing", "Oil painting", "Printmaking"]);
    expect(titles("home-copy-rule")).toEqual(["Home copy"]);
    expect(rule("open-courses").places).toEqual([{ pathname: "/", label: "Our courses", nodeId: expect.any(String) }]);
    expect(rule("home-copy-rule").places).toEqual([{ pathname: "/", label: "Home" }]);
    expect(rule("course-page-rule").places.map(({ pathname }) => pathname)).toEqual(["/courses/figure-drawing", "/courses/oil-painting", "/courses/printmaking"]);
    expect(rule("course-page-rule").addressField).toBe(rule("course-page-rule").type.model.document.fields.find((field) => field.key === "slug")!.id);
    expect(rule("open-courses").addressField).toBeUndefined();
  });

  it("calls a rule by what it fills where the source code only has a key for it", () => {
    expect(rules.map(({ name }) => name)).toEqual(["Home copy rule", "Open courses", "Course page rule"]);
    const named = (change: (rule: SiteProject["providers"]["mappings"][number]["records"][number]["document"], id: string) => void) => {
      const keyed = structuredClone(project);
      for (const { records } of keyed.providers.mappings) for (const { id, document } of records) { document.name = id; change(document, id); }
      return contentRules(index, keyed).map(({ name }) => name);
    };
    expect(named(() => {})).toEqual(["Home", "Our courses · Home", "Course"]);
    expect(named(({ mode }) => { if (mode.kind === "collection") mode.query.limit = 1; })).toEqual(["Home", "Our courses · Figure drawing", "Course"]);
    expect(namedInWords({ id: "a", document: { name: "home-news-list" } })).toBe(false);
    expect(namedInWords({ id: "a", document: { name: "News" } })).toBe(true);
  });

  it("picks for a list inside another Entry what each of those shows", async () => {
    const nested = topicsSite();
    const site = await brochureIndex(nested);
    const own = contentRules(site, nested).find(({ record }) => record.id === "its-questions")!;
    expect(own.entries.map((key) => site.entry(key)!.title)).toEqual(["Exams 1", "Exams 2", "Fees 1", "Fees 2"]);
    expect([own.name, own.kind]).toEqual(["Its questions", "list"]);
    expect(own.places.length).toBeGreaterThan(0);
    const { mode } = own.record.document;
    if (mode.kind !== "collection") throw new Error("Expected a list");
    expect(ruleSentence(mode.query, own.type, String)).toBe("Published entries · Topic is the entry around the list · sorted by Order, ascending · up to 100");
  });

  it("calls a rule by its type where the parts it fills have different names", async () => {
    const nested = topicsSite();
    for (const { id, document } of nested.providers.mappings[0]!.records) document.name = id;
    const site = await brochureIndex(nested, { components: { ...brochurePresentation, splash: { name: "Topic", labelProp: "title" } } });
    const own = contentRules(site, nested).find(({ record }) => record.id === "its-questions")!;
    // Nobody asked about travel yet, so that part holds no list to name.
    expect(own.places.map(({ label }) => label)).toEqual(["Exams", "Fees", "Topic"]);
    expect(own.name).toBe("Questions · Home");
  });

  it("follows the author's order of Content types", () => {
    expect(contentRules(index, project, [...index.types].reverse()).map(({ record }) => record.id)).toEqual(["open-courses", "course-page-rule", "home-copy-rule"]);
  });

  it("reads a query aloud in the field labels an author knows", () => {
    const { record, type } = rule("open-courses");
    if (record.document.mode.kind !== "collection") throw new Error("Expected a list");
    const { query } = record.document.mode;
    expect(ruleWords(query, type, String)).toEqual({ takes: "Published entries", conditions: ["Open for booking is “on”"], order: ["Order, ascending"] });
    expect(ruleSentence(query, type, String)).toBe("Published entries · Open for booking is “on” · sorted by Order, ascending · up to 6");
    const id = (key: string) => type.model.document.fields.find((field) => field.key === key)!.id;
    expect(ruleWords({ ...query, publication: "include-drafts", conditions: [{ fieldId: id("name"), operator: "exists" }], sort: [{ fieldId: id("order"), direction: "desc" }] }, type, String))
      .toEqual({ takes: "Published and draft entries", conditions: ["Name is filled in"], order: ["Order, descending"] });
  });
});
