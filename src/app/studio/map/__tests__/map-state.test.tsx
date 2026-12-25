import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadDemoHost } from "../../../../test/demo-host";
import { openStudio } from "../../../../test/open-studio";
import { settle } from "../../../../test/render";
import type { StudioState } from "../../studio-state";

const WIDE = { width: 1168, height: 705 };

let shop: Awaited<ReturnType<typeof loadDemoHost>>;
beforeAll(async () => { shop = await loadDemoHost("demo-webshop"); });

let studio: StudioState;
let visit: (href: string) => Promise<void>;
beforeEach(async () => {
  ({ studio, visit } = await openStudio(shop.project, { pack: shop.pack, ...shop.presentation }));
  studio.openPage("/", { view: "map" });
  studio.map.resize(WIDE);
  studio.map.settle(studio.map.layout.value);
  await settle();
});
const paths = () => studio.map.layout.value.nodes.map((node) => node.path);
const onScreen = (path: string) => {
  const { x, y, zoom } = studio.map.camera.value, node = studio.map.layout.value.node(path)!;
  return { x: x + node.x * zoom, y: y + node.y * zoom };
};
/** What the drawn map does after every change of its layout. */
const redraw = async () => { await settle(); studio.map.settle(studio.map.layout.value); await settle(); };

describe("map state", () => {
  it("shows every page once and marks the open one", () => {
    expect(paths()).toHaveLength(21);
    expect(new Set(paths())).toEqual(new Set(studio.site.index.value!.pages.map((page) => page.pathname)));
    expect(studio.map.current.value).toBe("/");
    expect(studio.map.lit.value).toBeNull();
  });

  it("folds a branch into its page, which keeps its place on the screen", async () => {
    const { map } = studio;
    map.zoom(1.2);
    const before = onScreen("/products");
    map.toggleFold("/products");
    await redraw();
    expect(paths()).toHaveLength(9);
    expect(map.layout.value.node("/products")!.hidden).toBe(12);
    expect(onScreen("/products").x).toBeCloseTo(before.x);
    expect(onScreen("/products").y).toBeCloseTo(before.y);
    // A page opened from elsewhere unfolds the branch it is in.
    studio.openPage("/products/field-pen", { view: "map" });
    await redraw();
    expect(paths()).toHaveLength(21);
    expect(map.current.value).toBe("/products/field-pen");
  });

  it("folds and unfolds all branches, and lets a folded page stand for the open one under it", async () => {
    const { map } = studio;
    studio.openPage("/products/field-pen", { view: "map" });
    await redraw();
    map.foldAll();
    await redraw();
    expect(map.folded.value).toEqual(new Set(["/products"]));
    expect(map.current.value).toBe("/products");
    map.unfoldAll();
    await redraw();
    expect(map.folded.value.size).toBe(0);
  });

  it("shows one branch alone in the map and the tree until a page outside it is opened", async () => {
    const { map } = studio;
    expect(map.branches.value).toEqual([{ path: "/products", title: "All products", pages: 13 }]);
    expect(studio.openBranches.value.has("/products")).toBe(false);
    map.showOnly("/products");
    await redraw();
    expect(map.branch.value?.pathname).toBe("/products");
    expect(paths()).toHaveLength(13);
    expect(studio.openBranches.value.has("/products")).toBe(true);
    studio.openPage("/products/field-pen", { view: "map" });
    await redraw();
    expect(map.branch.value?.pathname).toBe("/products");
    studio.openPage("/about", { view: "map" });
    await redraw();
    expect(map.branch.value).toBeUndefined();
    expect(paths()).toHaveLength(21);
  });

  it("lets the pages found by the filter or a mark stand out, and all of them when nothing matches", () => {
    const { map } = studio;
    studio.railFilter.value = "lamp";
    expect(map.lit.value).toEqual(new Set(["/products/wick-lamp"]));
    studio.railFilter.value = "nowhere";
    expect(map.lit.value).toBeNull();
    studio.railFilter.value = "";
    const about = studio.site.index.value!.page("/about")!;
    map.notes.toggleMark(about, "green");
    map.notes.highlight.value = "green";
    expect(map.lit.value).toEqual(new Set(["/about"]));
  });

  it("keeps the camera while the window changes, except that the open page stays in the view", () => {
    const { map } = studio;
    const fitted = map.camera.value;
    map.pan(40, 10);
    const moved = map.camera.value;
    map.resize({ width: 1300, height: 705 });
    expect(map.camera.value).toEqual(moved);
    map.resize({ width: 1300, height: 300 });
    const shown = onScreen("/");
    expect(shown.y).toBeGreaterThanOrEqual(0);
    expect(shown.y + 64 * map.camera.value.zoom).toBeLessThanOrEqual(300 - 46);
    map.resize(WIDE);
    map.fit();
    expect(map.camera.value).toEqual(fitted);
    expect(map.partly.value).toBe(false);
  });

  it("brings the open page beside its details, wherever the map was moved to", async () => {
    const { map } = studio;
    map.pan(-900, 0);
    expect(onScreen("/").x).toBeLessThan(0);
    map.details.value = true;
    await settle();
    map.resize({ width: 795, height: 705 });
    expect(onScreen("/").x).toBeGreaterThan(0);
    // Closing them changes nothing about where the reader is.
    map.pan(-900, 0);
    const before = map.camera.value;
    map.details.value = false;
    await settle();
    map.resize(WIDE);
    expect(map.camera.value).toEqual(before);
  });

  it("closes the drawer when the map or the page view is chosen in it", async () => {
    studio.frame.drawer.value = true;
    studio.setView("content");
    await settle();
    expect(studio.view.value).toBe("content");
    expect(studio.frame.drawer.value).toBe(false);
  });

  it("follows Back from the map to the page before", async () => {
    await visit("/sitemapper?provider=sitemap-filesystem&sitemap=nightjar-supply-sitemap&page=about");
    expect(studio.view.value).toBe("content");
    expect(studio.page.value?.pathname).toBe("/about");
  });
});
