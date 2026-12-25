import { describe, expect, it } from "vitest";
import { EMPTY_MARKS, markLabel, readMarks, renameMark, toggleMark, writeMarks } from "../marks";

function memory() {
  const store = new Map<string, string>();
  return { store, storage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } } };
}

describe("page marks", () => {
  it("puts marks on a page in one order and takes them off again", () => {
    let state = toggleMark(EMPTY_MARKS, "about", "blue");
    state = toggleMark(state, "about", "red");
    expect(state.pages.about).toEqual(["red", "blue"]);
    state = toggleMark(toggleMark(state, "about", "red"), "about", "blue");
    expect(state.pages).toEqual({});
    expect(EMPTY_MARKS.pages).toEqual({});
  });

  it("renames a mark but keeps a label that would be empty", () => {
    const state = renameMark(EMPTY_MARKS, "green", "  Signed off ");
    expect(markLabel(state, "green")).toBe("Signed off");
    expect(renameMark(state, "green", "  ")).toBe(state);
  });

  it("keeps marks per sitemap, and ignores stored colors and labels it does not know", () => {
    const { store, storage } = memory();
    writeMarks(storage, "map", toggleMark(EMPTY_MARKS, "about", "yellow"));
    expect(readMarks(storage, "map").pages).toEqual({ about: ["yellow"] });
    expect(readMarks(storage, "other")).toBe(EMPTY_MARKS);
    store.set("zudo-composer:structure-marks:bad", JSON.stringify({ legend: [{ color: "pink", label: "x" }, { color: "red", label: 3 }], pages: { a: ["pink"], b: ["red", "nope"] } }));
    expect(readMarks(storage, "bad")).toEqual({ legend: EMPTY_MARKS.legend, pages: { b: ["red"] } });
    store.set("zudo-composer:structure-marks:broken", "{");
    expect(readMarks(storage, "broken")).toBe(EMPTY_MARKS);
    writeMarks(storage, "map", EMPTY_MARKS);
    expect(store.has("zudo-composer:structure-marks:map")).toBe(false);
  });
});
