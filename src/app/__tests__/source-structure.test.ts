import { expect, it } from "vitest";
import { collectNodeIds } from "../../components/outline-tree";
import { createEmptySiteProject } from "../empty-site-project";
import { COMPOSITION_SCHEMA_VERSION } from "../../composer/model/types";
import { MAPPING_SCHEMA_VERSION } from "../../mapping/model/types";
import { structureNodes } from "../source-structure";

it("keeps provider and page identity without falling back to another page", () => {
  const project = createEmptySiteProject("Studio");
  const provider = project.providers.sitemaps[0]!;
  const map = provider.records[0]!;
  const target = { route: "sitemapper", providerId: provider.id, sitemapId: map.id, pageId: map.document.root[0]!.id } as const;
  expect(structureNodes(project, "/sitemapper", target)).toHaveLength(1);
  expect(structureNodes(project, "/sitemapper", { ...target, pageId: "missing-page" })).toEqual([]);
  expect(structureNodes(project, "/sitemapper", { ...target, providerId: "another-store" })).toEqual([]);
});

it("keeps every occurrence distinguishable and refuses creation, native and assistant intents", () => {
  const project = createEmptySiteProject("Studio");
  const stamp = "2026-01-01T00:00:00.000Z";
  for (const id of ["one", "two"]) {
    const metadata = { id, createdAt: stamp, updatedAt: stamp };
    project.providers.compositions[0]!.records.push({ ...metadata, document: {
      schemaVersion: COMPOSITION_SCHEMA_VERSION, id, name: "Banner",
      root: [{ id: "headline", componentId: "studio.heading", componentVersion: 1, props: {}, slots: {} }],
    } });
    project.providers.mappings[0]!.records.push({ ...metadata, document: {
      schemaVersion: MAPPING_SCHEMA_VERSION, id, name: "Banner rule", mode: { kind: "single" },
      contentModel: { providerId: "content-filesystem", recordId: "copy" },
      composition: { providerId: "files", recordId: id },
      bindings: [{ id: "heading", source: { kind: "entry-id" }, transform: { kind: "identity" }, target: { nodeId: "headline", prop: "title" } }],
    } });
  }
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
