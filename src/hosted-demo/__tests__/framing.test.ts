import { describe, expect, it } from "vitest";
import { framedBySameOriginEditor } from "../framing";

function view(parent: unknown, origin = "https://demo.example"): Window {
  const self: { location: { origin: string }; parent: unknown } = { location: { origin }, parent: undefined };
  self.parent = parent === "self" ? self : parent;
  return self as unknown as Window;
}

describe("framedBySameOriginEditor", () => {
  it("is false for a top-level document, so a preview tab keeps the public-demo notice", () => {
    expect(framedBySameOriginEditor(view("self"))).toBe(false);
  });

  it("is true inside the editor's same-origin preview frame", () => {
    expect(framedBySameOriginEditor(view({ location: { origin: "https://demo.example" } }))).toBe(true);
  });

  it("is false when another origin frames the preview", () => {
    const foreign = { get location(): never { throw new DOMException("Blocked", "SecurityError"); } };
    expect(framedBySameOriginEditor(view(foreign))).toBe(false);
    expect(framedBySameOriginEditor(view({ location: { origin: "https://other.example" } }))).toBe(false);
  });
});
