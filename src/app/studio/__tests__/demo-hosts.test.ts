import { join } from "node:path";
import { expect, it } from "vitest";
import { APP_ROOT } from "../../../../plugins/roots.mjs";
import { buildSiteIndex } from "../site-index";
import { loadHostContext } from "../../../../server/host-context.mjs";
import { compileStaticSite } from "../../../../server/site-build/compile";

it.each(["demo-blog", "demo-landing", "demo-sample", "demo-webshop"])("%s names every section of every page in an author's words", async (name) => {
  const host = join(APP_ROOT, "packages", name);
  const { composerConfig: { hostDocument, paths }, pack } = await loadHostContext({ workspaceRoot: host, env: {} });
  const { project, build } = await compileStaticSite({ projectPath: join(host, "site-project.json"), pack, assetsStoreRoot: paths.assets });
  const components = hostDocument!.componentPresentation!, { manifest } = pack;
  const site = buildSiteIndex({ project, published: project, routes: build.routes, manifest, components, entries: hostDocument!.entryPresentation, pageMetadata: hostDocument!.pageMetadata });

  const arrangers = new Set(Object.entries(components).filter(([, row]) => row.transparent).map(([id]) => id));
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
