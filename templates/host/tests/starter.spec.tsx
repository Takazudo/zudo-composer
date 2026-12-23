import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import { describe, expect, it } from "vitest";
import { renderHostDocument } from "zudo-composer/authoring";
import type { SiteProject } from "zudo-composer/site-project";
import { compileStaticSite } from "zudo-composer/site-build";
import { name } from "../package.json";
import { componentPack, Welcome } from "../components/pack";
import { renderDocument } from "../host-document";

const root = resolve(import.meta.dirname, "..");

describe("starter site", () => {
  it("renders the host's zudo-react component as a region named by its heading", () => {
    const html = renderToString(<Welcome heading="A fresh start" description="This is your page." />);
    expect(html).toContain("This is your page.");
    expect(html).toMatch(/<section aria-label="A fresh start"[^>]*>\s*<h1[^>]*>A fresh start<\/h1>/);
  });

  it("keeps the committed aggregate tied to the host's own component exports", async () => {
    const project = JSON.parse(await readFile(resolve(root, "site-project.json"), "utf8")) as SiteProject;
    expect(project.componentPack.packId).toBe(name);
    expect(componentPack.manifest.components.map(({ source }) => source.module)).toEqual(Array(3).fill(`${name}/components`));
    expect(project.providers.content[0].models).toHaveLength(1);
    expect(project.providers.content[0].entries).toHaveLength(1);
    expect(project.providers.mappings[0].records).toHaveLength(1);
    expect(project.providers.sitemaps[0].records).toHaveLength(1);
  });

  it("compiles the mapped home page with its committed image", async () => {
    const compiled = await compileStaticSite({ projectPath: resolve(root, "site-project.json"), pack: componentPack, assetsStoreRoot: resolve(root, "cms/assets") });
    expect(compiled.build.routes.map(({ pathname }) => pathname)).toEqual(["/"]);
    expect(JSON.stringify(compiled.build.routes[0].composition.document)).toContain("Welcome to your site");
    expect(compiled.assetFiles).toHaveLength(1);
    const asset = compiled.assetFiles[0];
    expect(Buffer.from(asset.source)).toEqual(await readFile(resolve(root, "public", asset.fileName)));
  });

  it("previews the saved home page through the host document renderer", async () => {
    const compiled = await compileStaticSite({ projectPath: resolve(root, "site-project.json"), pack: componentPack, assetsStoreRoot: resolve(root, "cms/assets") });
    const route = compiled.build.routes[0];
    const identity = { workspaceId: "initial", revision: "r", pathname: route.pathname, packId: name, packVersion: "1.0.0", rendererId: "starter-pack", rendererVersion: "1", rendererDigest: "a".repeat(64) };
    const preview = await renderHostDocument({ renderDocument }, route, identity, compiled.project);
    expect(preview.html).toContain("Welcome to your site");
    expect(preview.html).toContain('<link rel="stylesheet" href="/styles/base.css">');
    const marked = [...preview.html.matchAll(/data-composer-target="([^"]+)"/g)].map(match => match[1]);
    expect(marked.length).toBeGreaterThan(0);
    for (const id of marked) expect(preview.targets.some(target => target.renderedNodeId === id), id).toBe(true);
  });
});
