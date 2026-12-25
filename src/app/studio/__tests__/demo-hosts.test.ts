import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileStaticSite } from "../../../../server/site-build/compile";
import type { AssetSnapshot } from "../../../assets";
import { loadDemoHost } from "../../../test/demo-host";
import { libraryKey } from "../../../features/assets/files";
import { findFileUses } from "../assets/file-uses";
import { fieldProblems } from "../field-problems";
import { layoutMap, type MapTree } from "../map/map-layout";
import { createPlaceNames } from "../place-names";
import { contentRules } from "../rules/content-rules";
import { buildSiteIndex, type SiteIndex } from "../site-index";

describe.each(["demo-blog", "demo-landing", "demo-sample", "demo-webshop"] as const)("%s", async (name) => {
  const { projectPath, pack, assetsStoreRoot, presentation } = await loadDemoHost(name);
  const { manifest } = pack;
  const { project, build } = await compileStaticSite({ projectPath, pack: pack.pack, assetsStoreRoot });
  const site: SiteIndex = buildSiteIndex({ project, published: project, routes: build.routes, manifest, ...presentation });

  it("names every section of every page in an author's words", () => {
    const arrangers = new Set(Object.entries(presentation.components).filter(([, row]) => row.transparent).map(([id]) => id));
    for (const { pathname } of site.pages) {
      const { header, main, footer } = site.outline(pathname);
      expect(main.length, pathname).toBeGreaterThan(0);
      for (const block of [...header, ...main, ...footer]) {
        expect(manifest.components.map(({ id }) => id), `${pathname} ${block.title}`).not.toContain(block.title);
        expect([block, ...block.parts].filter(({ component }) => arrangers.has(component)), `${pathname} ${block.title}`).toEqual([]);
      }
    }
    const unplaced = site.types.flatMap((type) => type.entries).flatMap((key) => site.entry(key)!.placements.filter((place) => place.areas.length && !place.label));
    expect(unplaced).toEqual([]);
  });

  it("has nothing to object to in what is published", () => {
    const problems = site.types.flatMap((type) => type.entries.flatMap((key) => fieldProblems(site, type, key, site.entry(key)!.record.values).map((problem) => ({ key, ...problem }))));
    expect(problems).toEqual([]);
  });

  it("shows where every one of its files is used", async () => {
    const { records } = JSON.parse(await readFile(join(assetsStoreRoot, "catalog.json"), "utf8")) as AssetSnapshot;
    const named = JSON.stringify(project);
    const uses = findFileUses({ index: site, names: createPlaceNames(manifest, presentation.components), providerId: "asset-files", stored: records.map(({ id, document }) => ({ id, versions: document.versions })), site: [] });
    for (const { id, document } of records) {
      const places = uses.get(libraryKey(id)) ?? [];
      expect(places.length > 0, document.fileName).toBe(named.includes(id));
      for (const { target, title, detail } of places) {
        expect([title, detail].every((text) => text.trim() !== ""), document.fileName).toBe(true);
        expect(target.kind === "entry" ? site.entry(target.entry) : site.page(target.pathname), `${document.fileName} ${detail}`).toBeDefined();
      }
    }
  });

  it("has room for every page on the map", () => {
    const tree = (path: string): MapTree => ({ path, hidden: 0, children: site.page(path)!.children.map(tree) });
    const { nodes } = layoutMap(site.roots.map(tree));
    expect(nodes.map((node) => node.path).sort()).toEqual(site.pages.map((page) => page.pathname).sort());
    for (const node of nodes) expect(nodes.filter((other) => other !== node && other.x === node.x && Math.abs(other.y - node.y) < node.height), node.path).toEqual([]);
  });

  it("says for every Content rule what it takes and where that shows", () => {
    const rules = contentRules(site, project);
    expect(rules).toHaveLength(project.providers.mappings.flatMap((provider) => provider.records).length);
    for (const rule of rules) {
      expect(rule.entries.length, rule.name).toBeGreaterThan(0);
      expect(rule.places.length, rule.name).toBeGreaterThan(0);
      expect(rule.places.filter((place) => !place.label || !site.page(place.pathname)), rule.name).toEqual([]);
    }
  });
});
