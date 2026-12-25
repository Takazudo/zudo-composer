import { beforeAll, describe, expect, it } from "vitest";
import type { ContentEntryRecord } from "../../../../content/model";
import { brochureIndex, brochureSite } from "../../../../test/brochure-site";
import type { SiteIndex } from "../../site-index";
import { contentRules, type ContentRule } from "../content-rules";
import { firstTrial, trialFields, tryChange } from "../rule-trial";

let index: SiteIndex;
let entries: readonly ContentEntryRecord[];
let list: ContentRule;
let single: ContentRule;
const field = (key: string) => list.type.model.document.fields.find((candidate) => candidate.key === key)!.id;
const title = (key: string) => index.entry(key)!.title;
const rows = (listed: readonly { entry: string; change: string }[]) => listed.map((row) => [title(row.entry), row.change]);
beforeAll(async () => {
  const project = brochureSite();
  index = await brochureIndex(project);
  entries = project.providers.content[0]!.entries;
  const rules = contentRules(index, project);
  list = rules.find((rule) => rule.record.id === "open-courses")!;
  single = rules.find((rule) => rule.record.id === "home-copy-rule")!;
});

describe("trying a change on a rule", () => {
  it("starts with an Entry the list leaves out and the value that lets it in", () => {
    expect(trialFields(list).map((candidate) => candidate.label)).toEqual(["Open for booking", "Order"]);
    const first = firstTrial(list, entries)!;
    expect(first).toEqual({ entry: "course-3", fieldId: field("open"), value: true });
    const before = JSON.stringify(entries);
    const result = tryChange(list, entries, first, title);
    if (result.status !== "ready") throw new Error(result.message);
    expect(rows(result.before)).toEqual([["Figure drawing", "stays"], ["Oil painting", "stays"]]);
    expect(rows(result.after)).toEqual([["Figure drawing", "stays"], ["Oil painting", "stays"], ["Printmaking", "joins"]]);
    expect(result.summary).toBe("“Printmaking” would join the list.");
    expect(JSON.stringify(entries)).toBe(before);
  });

  it("says who drops out, who takes whose place, and when only the order or nothing changes", () => {
    const summary = (entry: string, fieldId: string, value: boolean | number, rule = list) => {
      const result = tryChange(rule, entries, { entry, fieldId, value }, title);
      return result.status === "ready" ? result.summary : `! ${result.message}`;
    };
    expect(summary("course-1", field("open"), false)).toBe("“Figure drawing” would drop out.");
    expect(summary("course-3", field("open"), false)).toBe("Nothing would change.");
    expect(summary("course-1", field("order"), 9)).toBe("The same entries in another order.");
    const { document } = list.record;
    if (document.mode.kind !== "collection") throw new Error("Expected a list");
    const short: ContentRule = { ...list, record: { ...list.record, document: { ...document, mode: { ...document.mode, query: { ...document.mode.query, conditions: [], limit: 2 } } } } };
    expect(summary("course-3", field("order"), 0, short)).toBe("“Printmaking” would join the list; “Oil painting” would drop out.");
  });

  it("explains a change it cannot try", () => {
    const message = (change: Parameters<typeof tryChange>[2], rule = list) => { const result = tryChange(rule, entries, change, title); return result.status === "unreadable" ? result.message : result.summary; };
    expect(message({ entry: "course-1", fieldId: field("order"), value: undefined })).toBe("Enter a value for “Order”.");
    expect(message({ entry: "course-1", fieldId: field("order"), value: "first" })).toBe("“Order” does not take this value.");
    expect(message({ entry: "gone", fieldId: field("order"), value: 1 })).toMatch(/gone/);
    expect(message({ entry: "home-copy", fieldId: field("order"), value: 1 }, single)).toMatch(/shows one entry/);
    expect(firstTrial(single, entries)).toBeNull();
    const { document } = list.record;
    if (document.mode.kind !== "collection") throw new Error("Expected a list");
    const broken: ContentRule = { ...list, record: { ...list.record, document: { ...document, mode: { ...document.mode, query: { ...document.mode.query, sort: [{ fieldId: "gone", direction: "asc" }] } } } } };
    expect(message({ entry: "course-1", fieldId: field("open"), value: false }, broken)).toMatch(/fixed in source code/);
  });
});
