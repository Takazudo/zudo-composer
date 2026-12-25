import { describe, expect, it } from "vitest";
import { layoutMap, trailTo, type MapTree } from "../map-layout";

const branch = (path: string, children: readonly MapTree[] = [], hidden = 0): MapTree => ({ path, hidden, children });
const leaves = (parent: string, count: number) => Array.from({ length: count }, (_, at) => branch(`${parent}/${at + 1}`));

describe("map layout", () => {
  it("puts one level per column, siblings 82 px apart and the first page beside their middle", () => {
    // Nine pages under the first one, the sixth with five of its own: the shape the design was drawn with.
    const map = layoutMap([branch("/", [...leaves("", 5), branch("/notes", leaves("/notes", 5)), ...leaves("/more", 2)])]);
    const at = (path: string) => map.node(path)!;
    expect(at("/")).toMatchObject({ x: 30, width: 202, height: 64, parent: null });
    expect(at("/1")).toMatchObject({ x: 330, y: 29, width: 221, parent: "/" });
    expect(at("/2").y).toBe(29 + 82);
    expect(at("/more/2").y).toBe(29 + 7 * 82);
    expect(at("/").y).toBe((at("/1").y + at("/more/2").y) / 2);
    expect(at("/notes/1")).toMatchObject({ x: 643, width: 287, parent: "/notes" });
    expect(at("/notes").y).toBe(at("/notes/3").y);
    expect(map.width).toBe(643 + 287 + 30);
    expect(map.height).toBe(at("/more/2").y + 64 + 33);
    expect(map.pages).toEqual({ x: 30, y: 29, width: 900, height: at("/more/2").y + 64 - 29 });
  });

  it("never lets pages touch, at any depth and with several first pages", () => {
    const map = layoutMap([
      branch("/a", [branch("/a/1", leaves("/a/1", 4)), branch("/a/2", [branch("/a/2/x", leaves("/a/2/x", 7))]), branch("/a/3", leaves("/a/3", 3))]),
      branch("/b", leaves("/b", 2)), branch("/c"),
    ]);
    expect(new Set(map.nodes.map((node) => node.path)).size).toBe(map.nodes.length);
    for (const one of map.nodes) for (const other of map.nodes) if (one !== other && one.x === other.x) expect(Math.abs(one.y - other.y), `${one.path} ${other.path}`).toBeGreaterThanOrEqual(82);
    for (const node of map.nodes) {
      expect(node.x + node.width).toBeLessThanOrEqual(map.width);
      expect(node.y).toBeGreaterThanOrEqual(29);
      expect(node.y + node.height).toBeLessThanOrEqual(map.height);
    }
    // Every level past the third gets a column of its own.
    expect(new Set(map.nodes.map((node) => node.x)).size).toBe(4);
  });

  it("draws one line per page that shows children, and one from the first page to a chosen one", () => {
    const map = layoutMap([branch("/", [branch("/about"), branch("/notes", leaves("/notes", 2)), branch("/shut", [], 3)])]);
    expect(map.lines.map((line) => line.path).sort()).toEqual(["/", "/notes"]);
    expect(map.node("/shut")!.hidden).toBe(3);
    expect(trailTo(map, "/")).toBe("");
    const about = map.node("/about")!, home = map.node("/")!;
    expect(trailTo(map, "/about")).toBe(`M232 ${home.y + 32}H282V${about.y + 32}H330`);
    expect(trailTo(map, "/notes/2").startsWith(trailTo(map, "/notes"))).toBe(true);
    expect(trailTo(map, "/gone")).toBe("");
  });

  it("has nothing to draw without pages", () => {
    expect(layoutMap([])).toMatchObject({ nodes: [], lines: [] });
  });
});
