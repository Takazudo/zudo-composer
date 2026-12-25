import { describe, expect, it } from "vitest";
import type { ContentFieldDefinition } from "../../../content/model";
import { entryKey } from "../entry-refs";
import { fieldProblems, problemSummary } from "../field-problems";
import type { SiteIndex, TypeInfo } from "../site-index";

const SCHOOLS = { providerId: "content", recordId: "schools" };
const key = (recordId: string, modelId = "voices") => entryKey({ providerId: "content", modelId, recordId });
const field = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, key: id, label: id[0]!.toUpperCase() + id.slice(1), required: false, kind, ...extra }) as ContentFieldDefinition;

function problems(fields: readonly ContentFieldDefinition[], values: Record<string, unknown>, options: { orderField?: string; addressField?: string; others?: Record<string, Record<string, unknown>>; pages?: readonly unknown[] } = {}) {
  const others = { [key("one", "schools")]: {}, ...options.others };
  const type = { modelId: "voices", orderField: options.orderField, addressField: options.addressField, entries: [key("open"), ...Object.keys(options.others ?? {})],
    model: { id: "voices", document: { id: "voices", kind: "collection", fields } } } as unknown as TypeInfo;
  const index = { pages: options.pages ?? [], entry: (candidate: string) => candidate in others ? { record: { values: others[candidate as keyof typeof others] } } : undefined } as unknown as SiteIndex;
  return fieldProblems(index, type, key("open"), values as never);
}

describe("field problems", () => {
  it("separates wrong values from missing ones, in field order", () => {
    const fields = [field("name", "text", { required: true }), field("order", "number", { required: true }), field("link", "url")];
    expect(problems(fields, { order: 1.5, link: "javascript:alert(1)" }, { orderField: "order" })).toEqual([
      { fieldId: "name", message: "Required", missing: true },
      { fieldId: "order", message: "Enter a positive whole number", missing: false },
      { fieldId: "link", message: "Enter a site path or an HTTPS URL", missing: false },
    ]);
    expect(problems(fields, { name: "Aoi", order: 3, link: "https://example.com/" }, { orderField: "order" })).toEqual([]);
  });

  it("keeps the ending a page template adds out of the title", () => {
    const title = [field("name", "text", { required: true })];
    const pages = [{ pathname: "/voices", metadata: { providerId: "content", modelId: "voices", recordId: "open", title: "name", suffix: " | Orrery" } }];
    expect(problems(title, { name: "Voices" }, { pages })).toEqual([]);
    expect(problems(title, { name: "Voices | Orrery" }, { pages })).toEqual([{ fieldId: "name", message: expect.any(String), missing: false }]);
  });

  it("asks for an existing record behind every reference", () => {
    const fields = [field("school", "reference", { target: SCHOOLS }), field("more", "reference-list", { target: SCHOOLS, ordered: true })];
    const known = { providerId: "content", modelId: "schools", recordId: "one" }, gone = { ...known, recordId: "gone" };
    expect(problems(fields, { school: known, more: [known] })).toEqual([]);
    expect(problems(fields, { school: gone, more: [known, gone] }).map((problem) => problem.message)).toEqual(["Select an existing record", "Select existing records"]);
  });

  it("keeps addresses unique within the type and usable, Japanese included", () => {
    const slug = [field("slug", "slug")];
    const taken = { addressField: "slug", others: { [key("other")]: { slug: "first-note" } } };
    expect(problems(slug, { slug: "はじめての記録" }, taken)).toEqual([]);
    expect(problems(slug, { slug: "first-note" }, taken)[0]!.message).toBe("Already in use");
    for (const wrong of ["two words", "a/b"]) expect(problems(slug, { slug: wrong }, taken)[0]!.message).toBe("Use letters, digits, dashes or underscores");
  });

  it("lets several Entries carry the same slug of another Entry", () => {
    const fields = [field("slug", "slug"), field("author", "slug")];
    const beside = { addressField: "slug", others: { [key("other")]: { slug: "first-note", author: "aoi" } } };
    expect(problems(fields, { slug: "second-note", author: "aoi" }, beside)).toEqual([]);
    expect(problems(fields, { slug: "second-note", author: "a o i" }, beside)).toEqual([{ fieldId: "author", message: "Use letters, digits, dashes or underscores", missing: false }]);
  });

  it("points a gap inside a group at the group", () => {
    const place = field("place", "object", { required: true, fields: [field("city", "text", { required: true })] });
    expect(problems([place], { place: {} })).toEqual([{ fieldId: "place", message: "Required: City", missing: true }]);
  });

  it("names the part of a group or list that does not fit", () => {
    const links = field("links", "list", { item: { kind: "object", fields: [field("label", "text"), field("address", "url")] } });
    const only = (values: Record<string, unknown>) => problems([links], values).map((problem) => problem.message);
    expect(only({ links: [{ label: "Shop", address: "/shop" }, { address: "javascript:alert(1)" }] })).toEqual(["Item 2: Address: Enter a site path or an HTTPS URL"]);
    expect(only({ links: [{ label: "Shop" }] })).toEqual([]);
    expect(problems([field("schools", "list", { item: { kind: "reference", target: SCHOOLS } })], { schools: [""] }).map((problem) => problem.message)).toEqual(["Item 1: Select an existing record"]);
  });

  it("sums the form up in one line", () => {
    const missing = { fieldId: "a", message: "Required", missing: true }, wrong = { fieldId: "b", message: "Enter a date", missing: false };
    expect(problemSummary([])).toBeUndefined();
    expect(problemSummary([missing])).toBe("1 required field left. You can save a partial draft.");
    expect(problemSummary([missing, { ...missing, fieldId: "c" }])).toBe("2 required fields left. You can save a partial draft.");
    expect(problemSummary([missing, wrong])).toBe("1 invalid field. Fix before saving.");
  });
});
