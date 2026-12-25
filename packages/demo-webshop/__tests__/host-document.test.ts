// The source-authority preview: the host's trusted document renderer, called
// the way the editor calls it, over the committed site-project.json.
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { hostDocumentTargets, renderHostDocument } from "zudo-composer/authoring";
import { compileStaticSite, type StaticSiteCompilation } from "zudo-composer/site-build";
import { componentPack } from "../components/pack";
import { renderDocument } from "../host-document";

const packageRoot = resolve(import.meta.dirname, "..");
let compiled: StaticSiteCompilation;

beforeAll(async () => {
  compiled = await compileStaticSite({ projectPath: resolve(packageRoot, "site-project.json"), pack: componentPack, assetsStoreRoot: resolve(packageRoot, "cms/assets") });
});

const route = (pathname: string) => compiled.build.routes.find(candidate => candidate.pathname === pathname)!;
const identity = (pathname: string) => ({ workspaceId: "initial", revision: "r", pathname, packId: "demo-webshop", packVersion: "1", rendererId: "demo-webshop-pack", rendererVersion: "1", rendererDigest: "a".repeat(64) });

describe("demo-webshop host document", () => {
  it("previews a templated route with its real roots marked and no added wrappers", async () => {
    const preview = await renderHostDocument({ renderDocument }, route("/"), identity("/"), compiled.project);
    expect(preview.html).not.toContain("could not be verified");
    expect(preview.html).not.toContain("data-zc-pack-target");
    expect(preview.html).toContain('<link rel="stylesheet" href="/styles/base.css">');
    expect(preview.html).toContain("<title>Nightjar Supply: objects for quiet work</title>");
    const marked = new Set([...preview.html.matchAll(/data-composer-target="([^"]+)"/g)].map(match => match[1]));
    const targets = new Set(preview.targets.map(target => target.renderedNodeId));
    expect(marked.size).toBeGreaterThan(5);
    for (const id of marked) expect(targets.has(id), id).toBe(true);
    // Visitor paths stay real routes, never the editor's /site mount.
    expect(preview.html).toContain('href="/products"');
    expect(preview.html).not.toContain('href="/site');
  });

  it("renders visitor output without selection marks", async () => {
    const current = route("/products/field-pen");
    const html = await renderDocument({ purpose: "visitor", route: current, project: compiled.project, identity: identity(current.pathname), targets: hostDocumentTargets(current) });
    expect(html).toContain("Field Pen");
    expect(html).not.toContain("data-composer-target");
  });
});
