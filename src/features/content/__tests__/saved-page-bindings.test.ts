import { expect, it } from "vitest";
import { activeComponentProvider } from "../../composer/active-pack";
import { compileSiteProject } from "../../../site-project/compiler";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { boundPages } from "../saved-page-bindings";

it("distinguishes compiled owners from unused definitions and repeated ancestors", async () => {
  const { project, lock } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const compiled = await compileSiteProject(project, { componentCatalog: activeComponentProvider.catalog, assetLock: lock });
  if (compiled.status !== "ready") throw new Error("Sample must compile");
  const owner = { providerId: "content-filesystem", modelId: "about-content", recordId: "about-entry" };
  const pages = boundPages(project, compiled.build.routes, owner);
  expect(pages.map(page => page.pathname)).toEqual(["/about"]);
  expect(pages[0]!.fields.has("about-heading-field")).toBe(true);
  expect(boundPages(project, compiled.build.routes, { ...owner, providerId: "other" })).toEqual([]);

  const definition = project.providers.mappings[0]!.records.find(item => item.id === "about-page-mapping")!.document;
  const binding = definition.bindings[0]!;
  const page = compiled.build.routes.find(route => route.source.kind === "composition")!;
  const attachment = { id: "repeat", order: 0, composition: { providerId: "files" as const, recordId: page.composition.local.recordId },
    target: { nodeId: "list", slotId: "items" }, mapping: { providerId: "mapping-filesystem" as const, recordId: definition.id } };
  const other = { ...owner, recordId: "other" };
  const source = { ...definition.composition, attachmentId: attachment.id, renderedNodeId: "nested", nodeId: binding.target.nodeId, entries: [other, owner] };
  const nested = { ...page, materializationSources: [source, { ...source, renderedNodeId: "another" }] };
  expect(boundPages(project, [nested], owner)).toEqual([]);
  project.collectionAttachments.push(attachment);
  expect(boundPages(project, [nested], owner)).toHaveLength(1);
  expect(boundPages(project, [nested], other)).toEqual([]);
});
