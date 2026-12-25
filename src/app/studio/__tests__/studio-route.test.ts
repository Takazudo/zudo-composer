import { beforeAll, describe, expect, it } from "vitest";
import { activeComponentManifest, activeComponentProvider } from "../../../features/composer/active-pack";
import { compileSiteProject } from "../../../site-project/compiler/compiler";
import { fileHref, libraryKey, siteKey } from "../../../features/assets/files";
import type { SiteProject } from "../../../site-project/model/types";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { buildSiteIndex, type SiteIndex } from "../site-index";
import { contentHref, isStudioPath, pageHref, readStudioRoute, routePage, ruleHref } from "../studio-route";

let project: SiteProject;
let index: SiteIndex;
beforeAll(async () => {
  project = (await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog)).project;
  const compiled = await compileSiteProject(project, { componentCatalog: activeComponentProvider.catalog, policy: "authoring-preview" });
  if (compiled.status !== "ready") throw new Error("The sample project must compile.");
  index = buildSiteIndex({ project, published: project, manifest: activeComponentManifest, routes: compiled.build.routes });
});

const opened = (href: string) => routePage(readStudioRoute(href)!, index, project)?.pathname;

describe("studio addresses", () => {
  it("lands every page on itself, including the ones one Sitemap node makes from Entries", () => {
    for (const page of index.pages) for (const mode of ["sitemap", "compositions"] as const) {
      const href = pageHref(mode, index, page);
      expect(opened(href), href).toBe(page.pathname);
      expect(readStudioRoute(href)!.mode).toBe(mode);
    }
  });

  it("carries the view and the open Entry", () => {
    const type = index.types.find((candidate) => candidate.modelId === "journal-articles")!;
    const entry = type.entries[0]!;
    const page = index.page("/journal")!;
    expect(readStudioRoute(pageHref("sitemap", index, page, { view: "metadata" }))).toMatchObject({ view: "metadata" });
    expect(readStudioRoute(pageHref("sitemap", index, page, { entry, fieldId: "heading" }))).toMatchObject({ mode: "sitemap", view: "content", entry, fieldId: "heading" });
    expect(readStudioRoute(contentHref(type, entry))).toEqual({ mode: "content", view: "content", type: type.key, entry });
    expect(readStudioRoute(contentHref(type))).toEqual({ mode: "content", view: "content", type: type.key });
  });

  it("carries the open Content rule", () => {
    const provider = project.providers.mappings[0]!;
    const key = `${provider.id}/${provider.records[0]!.id}`;
    expect(readStudioRoute(ruleHref(key))).toEqual({ mode: "rules", view: "content", rule: key });
    expect(readStudioRoute("/mapping")).toEqual({ mode: "rules", view: "content" });
  });

  it("opens a Composition link on the first page that uses it, and leaves a bare address to the last page", () => {
    expect(opened("/composer?provider=files&composition=journal-entry-page")).toBe("/journal/review-in-small-loops");
    expect(opened("/composer?provider=files&composition=home-page")).toBe("/");
    expect(opened("/sitemapper")).toBeUndefined();
    expect(readStudioRoute("/")).toEqual({ mode: "sitemap", view: "content" });
    expect(readStudioRoute("/composer")).toEqual({ mode: "compositions", view: "structure" });
    expect(readStudioRoute("/composer/preview")).toBeNull();
    expect(["/", "/content", "/composer", "/mapping", "/sitemapper", "/assets"].every(isStudioPath)).toBe(true);
  });

  it("carries the open file, whether the library or the site's own code holds it", () => {
    for (const key of [libraryKey("assets-1"), siteKey("illustrations/10 form & light.png")]) {
      expect(readStudioRoute(fileHref("asset-files", key))).toEqual({ mode: "assets", view: "content", file: key });
    }
    expect(readStudioRoute(fileHref("asset-files"))).toEqual({ mode: "assets", view: "content" });
  });
});
