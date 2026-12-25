import { beforeAll, describe, expect, it } from "vitest";
import { brochureIndex, brochurePack, brochurePresentation, brochureSite } from "../../../test/brochure-site";
import { createPlaceNames, pageNodes, type ComponentPresentation, type PageNodes } from "../place-names";
import type { SiteIndex } from "../site-index";

const manifest = brochurePack.manifest;

describe("place names", () => {
  let site: SiteIndex;
  beforeAll(async () => { site = await brochureIndex(brochureSite()); });

  const around = (nodeId: string, { pathname = "/", components = brochurePresentation, except }: { pathname?: string; components?: ComponentPresentation; except?: string } = {}) => {
    const nodes = site.nodes(pathname);
    return createPlaceNames(manifest, components).around(nodes, nodes.all.find((node) => node.nodeId === nodeId)!, except);
  };

  it("finds the heading above a component, however deep it sits, up to the next heading", () => {
    expect(around("home-courses")).toEqual({ label: "Our courses" });
    expect(around("card")).toEqual({ label: "Our courses", holder: "Cards" });
    expect(around("about-copy", { pathname: "/about" })).toEqual({ label: "Who we are" });
    expect(around("about-place", { pathname: "/about" })).toEqual({ label: "Where to find us" });
  });

  it("falls back to the component that holds it, never to one that only arranges", () => {
    expect(around("home-splash")).toEqual({});
    expect(around("splash-art")).toEqual({ holder: "Hero" });
    expect(around("home-splash", { components: {} })).toEqual({ holder: "Stack" });
  });

  it("uses the text of the section around it when nothing above it is a heading", () => {
    expect(around("splash-art", { components: { ...brochurePresentation, splash: { labelProp: "title" } } })).toEqual({ label: "Learn to draw" });
  });

  it("passes over a name that only repeats the Entry's own title", () => {
    expect(around("course-copy", { pathname: "/courses/oil-painting" })).toEqual({ label: "Oil painting" });
    expect(around("course-copy", { pathname: "/courses/oil-painting", except: "Oil painting" })).toEqual({});
  });

  it("reads a component's children in the order of its slots", () => {
    const target = (id: string, slotId: string | null, parent: string | null = "frame") => ({ renderedNodeId: id, nodeId: id, providerId: "files", recordId: "page", componentId: id === "frame" ? "frame" : "copy", parentRenderedNodeId: parent, slotId, props: {}, entries: [] });
    const nodes: PageNodes = pageNodes([target("frame", null, null), target("legal", "footer"), target("elsewhere", "unknown"), target("body", "main"), target("brand", "header")], manifest);
    expect(nodes.all.map((node) => node.nodeId)).toEqual(["frame", "brand", "body", "legal", "elsewhere"]);
    expect(nodes.parent(nodes.node("body")!)?.nodeId).toBe("frame");
  });
});

it("places each Entry under the section that shows it", async () => {
  const site = await brochureIndex(brochureSite());
  const places = (modelId: string) => site.types.find((type) => type.modelId === modelId)!.entries.map((key) => [site.entry(key)!.title, site.entry(key)!.placements.map((place) => `${place.pathname} ${place.label}`)]);
  expect(places("course")).toEqual([
    ["Figure drawing", ["/ Our courses", "/courses/figure-drawing Section heading"]],
    ["Oil painting", ["/ Our courses", "/courses/oil-painting Section heading"]],
    ["Printmaking", ["/courses/printmaking Section heading"]],
  ]);
});
