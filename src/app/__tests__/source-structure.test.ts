import { expect, it } from "vitest";
import { collectNodeIds } from "../../components/outline-tree";
import { loadSampleSiteProject } from "../../test/site-project-fixture";
import { activeSiteProjectValidationContext } from "../site-project-manifest";
import { structureNodes } from "../source-structure";

it("keeps provider and page identity without falling back to another page", () => {
  const project = loadSampleSiteProject(activeSiteProjectValidationContext);
  const provider = project.providers.sitemaps[0]!;
  const map = provider.records[0]!;
  const target = { route: "sitemapper", providerId: provider.id, sitemapId: map.id, pageId: map.document.root[0]!.id } as const;
  expect(structureNodes(project, "/sitemapper", target)).toHaveLength(1);
  expect(structureNodes(project, "/sitemapper", { ...target, pageId: "missing-page" })).toEqual([]);
  expect(structureNodes(project, "/sitemapper", { ...target, providerId: "another-store" })).toEqual([]);
});

it("keeps every occurrence distinguishable and refuses creation, native and assistant intents", () => {
  const project = loadSampleSiteProject(activeSiteProjectValidationContext);
  const original = structuredClone(project);
  for (const path of ["/sitemapper", "/composer", "/mapping"] as const) {
    const ids = collectNodeIds(structureNodes(project, path, null));
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  }
  for (const target of [{ action: "new" }, { mode: "page" }, { mode: "assistant" }] as const) {
    expect(structureNodes(project, "/composer", { route: "composer", ...target })).toEqual([]);
  }
  expect(project).toEqual(original);
});
