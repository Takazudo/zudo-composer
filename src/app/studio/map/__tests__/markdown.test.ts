import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeLink } from "../markdown";

describe("markdown notes", () => {
  it("reads headings, lists, tasks, quotes, code and paragraphs", () => {
    const blocks = parseMarkdown("# Goal\nShort *intro* and **more**.\n\n- [ ] write copy\n- [x] pick photo\n\n1. one\n2. two\n\n> quoted\n\n```\nconst a = 1;\n```");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "list", "list", "quote", "code"]);
    expect(blocks[2]).toMatchObject({ ordered: false, items: [{ checked: false }, { checked: true }] });
    expect(blocks[3]).toMatchObject({ ordered: true });
    expect(blocks[5]).toEqual({ kind: "code", text: "const a = 1;" });
    expect(parseInline("a `b` c")).toEqual([{ kind: "text", text: "a " }, { kind: "code", text: "b" }, { kind: "text", text: " c" }]);
  });

  it("keeps only safe links and never treats text as HTML", () => {
    expect(parseInline("[x](javascript:alert(1))").some((node) => node.kind === "link")).toBe(false);
    expect(parseInline("[x](javascript:void)")).toEqual([{ kind: "text", text: "x" }]);
    expect(parseInline("[x](https://example.com)")).toEqual([{ kind: "link", href: "https://example.com", external: true, children: [{ kind: "text", text: "x" }] }]);
    expect(safeLink("java\tscript:alert(1)")).toBeNull();
    expect(safeLink("/about")).toEqual({ href: "/about", external: false });
    expect(safeLink("mailto:a@example.com")).toEqual({ href: "mailto:a@example.com", external: false });
    expect(safeLink("a&#58;b")).toBeNull();
    expect(parseMarkdown("<img src=x onerror=alert(1)>")).toEqual([{ kind: "paragraph", children: [{ kind: "text", text: "<img src=x onerror=alert(1)>" }] }]);
  });
});
