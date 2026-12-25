import { describe, expect, it } from "vitest";
import { documentTitle } from "../document-title";

describe("documentTitle", () => {
  it("starts with what is open, then the site, then the product", () => {
    expect(documentTitle("Home", "Sample Studio")).toBe("Home · Sample Studio · zudo-composer");
  });

  it("leaves out what is not known", () => {
    expect(documentTitle(null, "Sample Studio")).toBe("Sample Studio · zudo-composer");
    expect(documentTitle("  ", undefined)).toBe("zudo-composer");
    expect(documentTitle()).toBe("zudo-composer");
  });
});
