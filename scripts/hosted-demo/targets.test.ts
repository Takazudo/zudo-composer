// @vitest-environment node

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSiteManifest, SITE_HEADERS, SITE_MANIFEST, siteHeaders, verifySiteStaticArtifact } from "../../server/site-build/artifact.mjs";
import { createDocSiteManifest, DOC_SITE_MANIFEST, verifyDocSiteArtifact } from "./doc-site-artifact.mjs";
import { CLOUDFLARE_COMPATIBILITY_DATE, cloudflareConfigForMode, TARGET_KEYS, TARGETS, resolveTarget } from "./targets.mjs";

import { demoEditorRoutes } from "../routes.mjs";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });

describe("hosted-demo deploy targets", () => {
  it("keeps the address of every target in the README", async () => {
    const readme = await readFile(resolve(import.meta.dirname, "../../README.md"), "utf8");
    expect(TARGET_KEYS.filter((key) => !readme.includes(`<https://${TARGETS[key].domain}>`))).toEqual([]);
  });

  it("names all thirteen Workers, configs, domains, host directories and artifact directories", () => {
    expect(TARGET_KEYS).toEqual(["doc", "sample", "shop", "landing", "blog", "sample-editor", "shop-editor", "landing-editor", "blog-editor", "sample-sg", "shop-sg", "landing-sg", "blog-sg"]);
    expect(TARGETS.doc).toMatchObject({ workerName: "zudo-composer", cloudflareMode: "doc", domain: "zudo-composer.zudolab.dev", kind: "doc-site" });
    expect(TARGETS["sample-sg"]).toMatchObject({ workerName: "zc-sg-sample", cloudflareMode: "sample-sg", domain: "zc-sg-sample.zudolab.dev", kind: "doc-site", artifactDirectory: resolve(import.meta.dirname, "../..", "styleguide/sample/dist"), manifestFileName: DOC_SITE_MANIFEST, ciArtifactName: expect.any(Function) });
    for (const [key, slug] of [["shop-sg", "shop"], ["landing-sg", "landing"], ["blog-sg", "blog"]]) {
      const target = TARGETS[key];
      expect(target).toMatchObject({
        workerName: `zc-sg-${slug}`,
        cloudflareMode: `${slug}-sg`,
        domain: `zc-sg-${slug}.zudolab.dev`,
        hostDirectory: resolve(import.meta.dirname, "../..", `styleguide/${slug}`),
        artifactDirectory: resolve(import.meta.dirname, "../..", `styleguide/${slug}/dist`),
        manifestFileName: DOC_SITE_MANIFEST,
        ciArtifactName: expect.any(Function),
      });
      expect(target.ciArtifactName("a".repeat(40))).toBe(`${slug}-sg-site-${"a".repeat(40)}`);
      expect(target.verifyArtifact).toBe(verifyDocSiteArtifact);
    }
    expect(TARGETS.sample).toMatchObject({ workerName: "zc-demo-sample", cloudflareMode: "sample", domain: "zc-demo-sample.zudolab.dev", kind: "site-static" });
    expect(TARGETS.shop).toMatchObject({ workerName: "zc-demo-shop", cloudflareMode: "shop", domain: "zc-demo-shop.zudolab.dev", kind: "site-static" });
    expect(TARGETS.landing).toMatchObject({ workerName: "zc-demo-landing", cloudflareMode: "landing", domain: "zc-demo-landing.zudolab.dev", kind: "site-static" });
    expect(TARGETS.blog).toMatchObject({ workerName: "zc-demo-blog", cloudflareMode: "blog", domain: "zc-demo-blog.zudolab.dev", kind: "site-static" });
    for (const [key, hostDirectory] of Object.entries({
      sample: "packages/demo-sample",
      shop: "packages/demo-webshop",
      landing: "packages/demo-landing",
      blog: "packages/demo-blog",
      "sample-editor": "packages/demo-sample",
      "shop-editor": "packages/demo-webshop",
      "landing-editor": "packages/demo-landing",
      "blog-editor": "packages/demo-blog",
    })) {
      const target = TARGETS[key];
      expect(target.hostDirectory).toBe(resolve(import.meta.dirname, "../..", hostDirectory));
      const artifactName = key.endsWith("-editor") ? "dist-editor" : "dist-site";
      expect(target.artifactDirectory).toBe(resolve(target.hostDirectory!, artifactName));
    }
    for (const name of ["sample", "shop", "landing", "blog"]) {
      expect(TARGETS[`${name}-editor`]).toMatchObject({
        kind: "demo-editor",
        workerName: `zc-demo-${name}-editor`,
        cloudflareMode: `${name}-editor`,
        domain: `zc-demo-${name}-editor.zudolab.dev`,
        manifestFileName: "demo-editor-manifest.json",
        ciArtifactName: expect.any(Function),
      });
      expect(TARGETS[`${name}-editor`].ciArtifactName("a".repeat(40))).toBe(`demo-editor-${name}-${"a".repeat(40)}`);
    }
    expect(TARGETS.doc.ciArtifactName("a".repeat(40))).toBe(`doc-site-${"a".repeat(40)}`);
    expect(TARGETS["sample-sg"].ciArtifactName("a".repeat(40))).toBe(`sample-sg-site-${"a".repeat(40)}`);
    for (const name of ["sample", "shop", "landing", "blog"]) expect(TARGETS[name].ciArtifactName("a".repeat(40))).toBe(`demo-site-${name}-${"a".repeat(40)}`);
  });

  it("rejects an unknown target", () => {
    expect(() => resolveTarget("nope")).toThrow(/Unknown hosted-demo deploy target: nope/);
    expect(() => resolveTarget(undefined)).toThrow(/target is required/i);
    expect(resolveTarget("shop")).toBe(TARGETS.shop);
  });

  it("takes editor authoring and host routes from the verified editor manifest", () => {
    const routes = demoEditorRoutes(["/", "/host-specific"]);
    expect(TARGETS["sample-editor"].liveRoutes({ routes })).toEqual(routes);
    expect(routes).toContain("/composer");
    expect(routes).not.toContain("/review");
    expect(routes).toContain("/site/host-specific");
    expect(() => TARGETS["sample-editor"].liveRoutes({})).toThrow("routes must be an array");
  });

  it("reads a static demo site's live routes from its own manifest", () => {
    expect(TARGETS.shop.liveRoutes({ routes: ["/", "/about"] })).toEqual(["/", "/about"]);
  });

  it.each(["sample-sg", "shop-sg", "landing-sg", "blog-sg"])("maps %s routes and assets through the doc-site target", (key) => {
    const target = TARGETS[key];
    expect(target.routeFile?.("/", {})).toBe("index.html");
    expect(target.routeFile?.("/components/", {})).toBe("components/index.html");
    expect(target.routeFile?.("/components/cta-button/", {})).toBe("components/cta-button/index.html");
    expect(target.assetUrl?.("assets/styles-abc.css")).toBe("/assets/styles-abc.css");
    expect(target.assetUrl?.("theme-packs/default/meta.json")).toBe("/theme-packs/default/meta.json");
    expect(target.assetUrl?.("components/index.html")).toBeNull();
    expect(target.verifyArtifact).toBe(verifyDocSiteArtifact);
  });

  it("derives one cf Worker config per target and leaves no Wrangler config behind", async () => {
    const root = resolve(import.meta.dirname, "../..");
    expect((await readdir(root)).filter((file) => /^wrangler/u.test(file))).toEqual([]);
    expect(await readFile(join(root, "cloudflare.config.ts"), "utf8")).toMatch(/defineConfig\(\(\{ mode \}\) => cloudflareConfigForMode\(mode\)\)/u);
    const names = new Set<string>();
    for (const key of TARGET_KEYS) {
      const target = TARGETS[key];
      expect(target.cloudflareMode).toBe(key);
      expect(cloudflareConfigForMode(key)).toEqual({
        worker: {
          name: target.workerName,
          compatibilityDate: CLOUDFLARE_COMPATIBILITY_DATE,
          workersDev: false,
          previewUrls: false,
          assets: { notFoundHandling: target.kind === "doc-site" ? "404-page" : "single-page-application" },
          domains: [target.domain],
        },
      });
      names.add(target.workerName);
    }
    expect(names.size).toBe(TARGET_KEYS.length);
    for (const mode of [undefined, "", "production", "toString", "__proto__"]) {
      expect(() => cloudflareConfigForMode(mode)).toThrow(/needs --mode set to a hosted-demo target key/u);
    }
  });

  it("maps doc-site routes and assets and verifies a multi-page tree", async () => {
    const directory = await mkdtemp(join(tmpdir(), "doc-site-target-"));
    directories.push(directory);
    const files: Record<string, string> = {
      "index.html": "<!doctype html><h1>Docs</h1>",
      "docs/a/index.html": "<!doctype html><h1>A</h1>",
      "x.html": "<!doctype html><h1>X</h1>",
      "404.html": "<!doctype html><h1>Not found</h1>",
      "assets/site.css": "body { color: black; }",
      "assets/favicon.ico": "ico bytes",
      "sitemap.xml": "<urlset />",
    };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(directory, path, ".."), { recursive: true });
      await writeFile(join(directory, path), content);
    }
    const sourceRevision = "a".repeat(40);
    const manifest = await createDocSiteManifest({ directory, sourceRevision });
    await writeFile(join(directory, DOC_SITE_MANIFEST), JSON.stringify(manifest));
    const target = TARGETS.doc;

    expect(target.liveRoutes(manifest)).toEqual(["/", "/docs/a/", "/x"]);
    expect(target.routeFile?.("/", manifest)).toBe("index.html");
    expect(target.routeFile?.("/docs/a/", manifest)).toBe("docs/a/index.html");
    expect(target.routeFile?.("/x", manifest)).toBe("x.html");
    expect(target.assetUrl?.("index.html")).toBeNull();
    expect(target.assetUrl?.("docs/a/index.html")).toBeNull();
    expect(target.assetUrl?.("404.html")).toBe("/404");
    expect(target.assetUrl?.("x.html")).toBe("/x");
    expect(target.assetUrl?.("assets/site.css")).toBe("/assets/site.css");
    expect(target.verifyArtifact).toBe(verifyDocSiteArtifact);

    const artifact = await target.verifyArtifact({ directory, expectedSourceRevision: sourceRevision });
    expect(artifact.manifest.sourceRevision).toBe(sourceRevision);
    expect(artifact.files.find((file) => file.path === "assets/favicon.ico")).toMatchObject({
      mime: "image/vnd.microsoft.icon",
      acceptedMimes: ["image/vnd.microsoft.icon", "image/x-icon"],
    });
    expect(artifact.files.find((file) => file.path === "sitemap.xml")).toMatchObject({
      mime: "application/xml",
      acceptedMimes: ["application/xml", "text/xml"],
    });
    await writeFile(join(directory, DOC_SITE_MANIFEST), JSON.stringify({ ...manifest, sourceRevision: undefined }));
    await expect(target.verifyArtifact({ directory })).resolves.toMatchObject({ manifest: { kind: "doc-site" } });
  });

  it("adapts a static site artifact to the shared { root, manifest, files } shape, dropping _headers", async () => {
    const directory = await mkdtemp(join(tmpdir(), "site-static-target-"));
    directories.push(directory);
    const pinBytes = Buffer.from("pinned");
    const pinPath = `uploaded-assets/sha256-${createHash("sha256").update(pinBytes).digest("hex")}.png`;
    const files: Record<string, string | Buffer> = {
      "index.html": "<!doctype html><div id=\"app\"></div>",
      "assets/index-abc.js": "console.log('site');",
      [pinPath]: pinBytes,
      [SITE_HEADERS]: siteHeaders([{ path: pinPath, byteLength: pinBytes.byteLength }]),
    };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(directory, path, ".."), { recursive: true });
      await writeFile(join(directory, path), content);
    }
    const sourceRevision = "a".repeat(40);
    const manifest = await createSiteManifest({ directory, projectId: "demo-webshop", sourceRevision, projectSourceRevision: "b".repeat(64), routes: ["/", "/about"] });
    await writeFile(join(directory, SITE_MANIFEST), JSON.stringify(manifest));

    const artifact = await TARGETS.shop.verifyArtifact({ directory, expectedSourceRevision: sourceRevision });
    expect(artifact.files.map((file) => file.path)).toEqual(["assets/index-abc.js", "index.html", pinPath].sort());
    expect(artifact.files.find((file) => file.path === "index.html")).toMatchObject({ mime: "text/html" });
    expect(artifact.files.find((file) => file.path === pinPath)).toMatchObject({ mime: "image/png" });
    expect(artifact.manifest.projectId).toBe("demo-webshop");
    expect(artifact.root.endsWith(directory.split("/").pop()!)).toBe(true);
    await expect(TARGETS.shop.verifyArtifact({ directory, expectedSourceRevision: "c".repeat(40) })).rejects.toThrow(/sourceRevision does not match/);
    // Local artifacts can omit a revision or use another revision system;
    // the existing production target contract still requires a full Git SHA.
    for (const sourceRevision of [undefined, "release-local"]) {
      await writeFile(join(directory, SITE_MANIFEST), JSON.stringify({ ...manifest, sourceRevision }));
      await expect(verifySiteStaticArtifact({ directory })).resolves.toMatchObject({ projectId: "demo-webshop" });
      await expect(TARGETS.shop.verifyArtifact({ directory })).rejects.toThrow(/Deployed site artifact requires/);
      await expect(TARGETS.shop.verifyArtifact({ directory, expectedSourceRevision: "a".repeat(40) })).rejects.toThrow(/sourceRevision does not match/);
    }
  });
});
