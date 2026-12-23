import { describe, expect, it } from "vitest";
import { CONTENT_FIELD_KINDS } from "../../../content";
import { CONTENT_FIELD_KIND_PRESENTATIONS, contentFieldKindPresentation } from "../field-kind-picker";

describe("content field kind presentation", () => {
  it("names every stored kind with an explanation", () => {
    expect(CONTENT_FIELD_KIND_PRESENTATIONS.map(({ kind }) => kind).sort()).toEqual([...CONTENT_FIELD_KINDS].sort());
    for (const presentation of CONTENT_FIELD_KIND_PRESENTATIONS) {
      expect(presentation.label.length).toBeGreaterThan(0);
      expect(presentation.explanation.length).toBeGreaterThan(0);
    }
  });

  it("shows a friendly name rather than the stored enum value", () => {
    expect(contentFieldKindPresentation("long-text").label).toBe("Long text");
  });
});
