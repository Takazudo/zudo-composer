import { beforeAll, describe, expect, it } from "vitest";
import type { ContentEntryRecord } from "../../../../content/model";
import { brochureIndex, brochureSite } from "../../../../test/brochure-site";
import { topicsSite } from "../../../../test/topics-site";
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

  it("tries an Entry in the list it would move to, where lists stand inside other Entries", async () => {
    const project = topicsSite();
    const site = await brochureIndex(project);
    const { entries: all } = project.providers.content[0]!;
    const own = contentRules(site, project).find((rule) => rule.record.id === "its-questions")!;
    const name = (key: string) => site.entry(key)!.title;
    const topic = own.type.model.document.fields.find(({ key }) => key === "topic")!.id;
    const first = firstTrial(own, all)!;
    expect(first).toEqual({ entry: "exams-1", fieldId: topic, value: { providerId: own.type.providerId, modelId: "topic", recordId: "fees" } });
    const result = tryChange(own, all, first, name);
    if (result.status !== "ready") throw new Error(result.message);
    expect(result.summary).toBe("“Exams 1” would join the list in “Fees”.");
    expect(result.after.map((row) => [name(row.entry), row.change])).toEqual([["Exams 1", "joins"], ["Fees 1", "stays"], ["Fees 2", "stays"]]);
    const order = own.type.model.document.fields.find(({ key }) => key === "order")!.id;
    expect(tryChange(own, all, { entry: "fees-1", fieldId: order, value: 5 }, name)).toMatchObject({ summary: "The same entries in another order.", before: [{ change: "stays" }, { change: "stays" }] });
    const lost = all.map((entry) => (entry.id === "fees-1" ? { ...entry, values: { ...entry.values, [topic]: null } } : entry));
    expect(tryChange(own, lost, { entry: "fees-1", fieldId: order, value: 5 }, name)).toEqual({ status: "unreadable", message: "This entry names no other entry yet, so no list takes it." });
  });

  it("tries an Entry that names several others in the list it joins, or else in the one it leaves", async () => {
    const project = topicsSite();
    const provider = project.providers.content[0]!;
    const model = provider.models.find(({ id }) => id === "question")!;
    const topic = model.document.fields.find(({ key }) => key === "topic")!;
    model.document.fields = model.document.fields.map((candidate) => (candidate.kind === "reference" ? { ...candidate, kind: "reference-list" as const, ordered: false } : candidate));
    for (const entry of provider.entries) if (entry.modelId === "question") entry.values[topic.id] = [entry.values[topic.id]!];
    const about = (...ids: string[]) => ids.map((recordId) => ({ providerId: provider.id, modelId: "topic", recordId }));
    provider.entries.find(({ id }) => id === "exams-2")!.values[topic.id] = about("exams", "fees");
    const site = await brochureIndex(project);
    const own = contentRules(site, project).find((rule) => rule.record.id === "its-questions")!;
    const name = (key: string) => site.entry(key)!.title;
    const tried = (entry: string, ...ids: string[]) => {
      const result = tryChange(own, provider.entries, { entry, fieldId: topic.id, value: about(...ids) }, name);
      if (result.status !== "ready") throw new Error(result.message);
      return [result.summary, result.before.map((row) => name(row.entry)), result.after.map((row) => name(row.entry))];
    };
    const inFees = ["Fees 1", "Exams 2", "Fees 2"];
    expect(tried("exams-1", "exams", "fees")).toEqual(["“Exams 1” would join the list in “Fees”.", inFees, ["Exams 1", ...inFees]]);
    expect(tried("exams-2", "fees")).toEqual(["“Exams 2” would drop out of the list in “Exams”.", ["Exams 1", "Exams 2"], ["Exams 1"]]);
    expect(tried("exams-2", "fees", "exams")[0]).toBe("Nothing would change.");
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
