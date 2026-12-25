import { describe, expect, it } from "vitest";
import { createContentEntryRecord } from "../../../content/library";
import type { ContentFieldDefinition, ContentModelRecord } from "../../../content/model";
import { entryText, entryTextFields, plainText, valueText, type EntryPresentation } from "../entry-text";

const field = (key: string, kind: "text" | "long-text" | "markdown" | "number" | "boolean", label = key): ContentFieldDefinition => ({ id: `${key}-field`, key, label, required: false, kind });
function model(fields: readonly ContentFieldDefinition[], kind: "collection" | "single" = "collection"): ContentModelRecord {
  return { id: "result", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", document: { schemaVersion: 1, id: "result", name: "Result", description: "", kind, fields: [...fields] } };
}

describe("how an Entry reads in a list", () => {
  const read = (type: ContentModelRecord, values: Record<string, string | number>, presentation?: EntryPresentation) => {
    const byId = Object.fromEntries(Object.entries(values).map(([key, value]) => [`${key}-field`, value]));
    return entryText(type, createContentEntryRecord("result", byId, { id: "result-1", timestamp: "2026-01-01T00:00:00.000Z" }), entryTextFields(type, type.document.kind === "single", presentation));
  };

  it("finds the name and the line under it by the keys that usually carry them", () => {
    const type = model([field("code", "text"), field("name", "text"), field("note", "text"), field("summary", "markdown")]);
    expect(read(type, { code: "A1", name: "Oil painting", note: "Bring an apron", summary: "Two **long** days" })).toEqual({ title: "Oil painting", subtitle: "Two long days" });
    expect(read(type, { summary: "Two days" })).toEqual({ title: "Two days", subtitle: "" });
    expect(read(type, {})).toEqual({ title: "Untitled", subtitle: "result-1" });
  });

  it("reads the fields a host names, alone or inside a sentence", () => {
    const type = model([field("label", "text"), field("places", "number"), field("taken", "number")]);
    expect(read(type, { label: "Spring", places: 9 }, { result: { title: "label", subtitle: "places" } }).subtitle).toBe("9");
    expect(read(type, { label: "Spring", places: 9, taken: 4 }, { result: { subtitle: "{taken} of {places-field} places taken" } })).toEqual({ title: "Spring", subtitle: "4 of 9 places taken" });
    expect(read(type, { label: "Spring" }, { result: { subtitle: "{taken} places taken" } }).subtitle).toBe("");
    expect(read(type, { label: "Spring" }, { result: { subtitle: "nothing" } }).subtitle).toBe("");
  });

  it("calls the only Entry of its type by the type's name", () => {
    const type = model([field("name", "text", "Name"), field("lead", "text", "Lead"), field("body", "markdown", "Body"), field("note", "text", "Note")], "single");
    expect(read(type, { name: "Mina" })).toEqual({ title: "Result", subtitle: "Name · Lead · Body …" });
    expect(read(type, { name: "Mina", lead: "Painter" }, { result: { title: "name", subtitle: "lead" } })).toEqual({ title: "Mina", subtitle: "Painter" });
  });
});

describe("a value as text", () => {
  it("is one plain line in a list and keeps its lines where it is compared", () => {
    const body = field("body", "markdown");
    expect(plainText(body, "## Opening\n\n- See [the map](/map)")).toBe("Opening See the map");
    expect(valueText(body, "## Opening\n\nText")).toBe("## Opening\n\nText");
    expect(valueText(field("open", "boolean"), false)).toBe("No");
    expect(valueText(body, undefined)).toBe("");
  });
});
