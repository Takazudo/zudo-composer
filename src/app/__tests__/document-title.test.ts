import { describe, expect, it } from "vitest";
import { documentTitle } from "../document-title";

describe("documentTitle", () => {
  it("names the route, then what is open in it", () => {
    expect(documentTitle([{ label: "Compositions" }, { label: "Home" }])).toBe("Compositions · Home — zudo-composer");
    expect(documentTitle([{ label: "Content", href: "/content" }, { label: "Article", href: "/content?model=a" }, { label: "Hello" }])).toBe("Content · Article: Hello — zudo-composer");
  });

  it("falls back to the route alone, or the product alone", () => {
    expect(documentTitle([{ label: "Assets" }])).toBe("Assets — zudo-composer");
    expect(documentTitle([])).toBe("zudo-composer");
    expect(documentTitle([{ label: "Content" }, { label: "  " }])).toBe("Content — zudo-composer");
  });
});
