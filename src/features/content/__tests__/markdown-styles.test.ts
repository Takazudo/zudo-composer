import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/features/content/markdown-editor.css"), "utf8");
const source = readFileSync(resolve(process.cwd(), "src/features/content/markdown-source.ts"), "utf8");

describe("Markdown editor styling contract", () => {
  it("defines every color the source editor asks for", () => {
    const wanted = new Set([...source.matchAll(/--sg-content-markdown-[a-z-]+/g)].map(([name]) => name));
    expect(wanted.size).toBeGreaterThan(0);
    for (const variable of wanted) expect(css).toContain(`${variable}:`);
  });

  it("stacks the two halves in a narrow form and leaves pack CSS to the host", () => {
    // The formatted text renders the pack's own component, whose stylesheet
    // arrives with the pack, through the host's `styles` entry.
    expect(css).not.toContain("@import");
    expect(css).toMatch(/@container \(max-width: 560px\) \{\s*\.sg-content-markdown-editor__workspace \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  });
});
