import { describe, expect, it } from "vitest";
import { buildChangeSet, changeSetInstructions } from "../change-set";
import { parseInline, parseMarkdown, safeLink } from "../markdown";
import { EMPTY_MARKS, markCounts, marksForExport, readMarks, renameMark, toggleMark, writeMarks } from "../marks";
import { SITEMAP_SCHEMA_VERSION } from "../../../../sitemapper/model/types";

describe("marks", () => {
  it("toggles marks in legend order and counts pages", () => {
    let state = toggleMark(EMPTY_MARKS, "about", "blue");
    state = toggleMark(state, "about", "red");
    state = toggleMark(state, "home", "red");
    expect(state.pages.about).toEqual(["red", "blue"]);
    expect(markCounts(state)).toMatchObject({ red: 2, blue: 1, green: 0 });
    state = toggleMark(state, "home", "red");
    expect(state.pages.home).toBeUndefined();
    expect(EMPTY_MARKS.pages).toEqual({});
  });

  it("renames a mark but keeps a label that would be empty", () => {
    const state = renameMark(EMPTY_MARKS, "green", "  Signed off ");
    expect(state.legend.find((mark) => mark.color === "green")!.label).toBe("Signed off");
    expect(renameMark(state, "green", "  ")).toBe(state);
  });

  it("stores marks per sitemap and drops unknown colors and labels", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    writeMarks(storage, "map", toggleMark(EMPTY_MARKS, "about", "yellow"));
    expect(readMarks(storage, "map").pages).toEqual({ about: ["yellow"] });
    store.set("zudo-composer:structure-marks:bad", JSON.stringify({ legend: [{ color: "pink", label: "x" }, { color: "red", label: 3 }], pages: { a: ["pink"], b: ["red", "nope"] } }));
    expect(readMarks(storage, "bad")).toEqual({ legend: EMPTY_MARKS.legend, pages: { b: ["red"] } });
    expect(readMarks(storage, "none")).toBe(EMPTY_MARKS);
    writeMarks(storage, "map", EMPTY_MARKS);
    expect(store.has("zudo-composer:structure-marks:map")).toBe(false);
  });

  it("exports labelled marks on existing pages as agent context", () => {
    const state = toggleMark(toggleMark(EMPTY_MARKS, "about", "red"), "gone", "green");
    const routes = new Map([["about", "/about"]]);
    const marks = marksForExport(state, routes);
    expect(marks).toEqual([{ pageId: "about", route: "/about", marks: ["Content missing"] }]);
    const document = { schemaVersion: SITEMAP_SCHEMA_VERSION, id: "m", name: "Site", navigation: { primary: [], footer: [] }, root: [] };
    const set = buildChangeSet({ providerId: "p", sitemapId: "m", name: "Site" }, document, routes, [], marks);
    expect(set.marks).toEqual(marks);
    expect(changeSetInstructions(set)).toContain("review marks");
    expect(buildChangeSet({ providerId: "p", sitemapId: "m", name: "Site" }, document, routes, []).marks).toBeUndefined();
  });
});

describe("markdown notes", () => {
  it("parses headings, lists, tasks, quotes, code and paragraphs", () => {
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
