import { describe, expect, it } from "vitest";
import { createContentEntryRecord } from "../../../content/library";
import type { ContentFieldDefinition, ContentModelRecord, ContentValueSchema } from "../../../content/model";
import { entryText, entryTextFields, plainText, valueText, type EntryPresentation, type ValueNames } from "../entry-text";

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

const names: ValueNames = { entry: (reference) => `Entry ${(reference as { recordId: string }).recordId}`, file: ({ assetId }) => `${assetId}.jpg` };

describe("a value as text", () => {
  it("is one plain line in a list and keeps its lines where it is compared", () => {
    const body = field("body", "markdown");
    expect(plainText(body, "## Opening\n\n- See [the map](/map)")).toBe("Opening See the map");
    expect(valueText(body, "## Opening\n\nText", names)).toBe("## Opening\n\nText");
    expect(valueText(field("open", "boolean"), false, names)).toBe("No");
    expect(valueText(body, undefined, names)).toBe("");
  });

  it("goes by labels, titles and file names where it has parts", () => {
    const target = { providerId: "content", recordId: "course" };
    const level: ContentFieldDefinition = { id: "level-field", key: "level", label: "Level", required: false, kind: "choice", options: [{ value: "a1", label: "Beginners" }] };
    const session: ContentValueSchema = { kind: "object", fields: [field("day", "text", "Day"), level, field("full", "boolean", "Full")] };
    const linked = (recordId: string) => ({ providerId: "content", modelId: "course", recordId });
    const asset = { providerId: "files", assetId: "hero", versionId: "a".repeat(64) };
    const read = (schema: ContentValueSchema, value: Parameters<typeof valueText>[1]) => valueText(schema, value, names);
    expect(read({ kind: "list", item: { kind: "text" } }, ["Paper", "Ink"])).toBe("Paper\nInk");
    expect(read({ kind: "list", item: session }, [{ "day-field": "Monday", "level-field": "a1" }, { "day-field": "Friday", "full-field": true }])).toBe("Day: Monday\nLevel: Beginners\n\nDay: Friday\nFull: Yes");
    expect(read({ kind: "reference", target }, linked("oil"))).toBe("Entry oil");
    expect(read({ kind: "reference-list", target, ordered: true }, [linked("oil"), linked("ink")])).toBe("Entry oil, Entry ink");
    expect(read({ kind: "asset-use", use: "image" }, { kind: "image", asset, alt: "A brush", decorative: false, caption: "" })).toBe("hero.jpg\nAlt text: A brush");
    expect(read({ kind: "asset-use", use: "image" }, { kind: "image", asset, alt: "", decorative: true, caption: "" })).toBe("hero.jpg\nDecorative image: Yes");
    expect(read({ kind: "asset-use", use: "download" }, { kind: "download", asset, label: "Price list", showSize: true, showType: false })).toBe("hero.jpg\nDownload label: Price list\nShow file size: Yes");
    // Saved before the field was a list.
    expect([read({ kind: "list", item: { kind: "text" } }, "Paper, ink"), read({ kind: "text" }, ["Paper"])]).toEqual(["Paper, ink", "[\n  \"Paper\"\n]"]);
  });
});
