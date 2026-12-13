import { expect, it } from "vitest";
import { fireEvent, render, screen, settle, within } from "../../test/render";
import { loadSampleSiteProjectWithAssetLock } from "../../test/sample-asset-lock";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { SourceStructure } from "../source-structure";
import type { ProductionProviderIntegration } from "../provider-integration";

it("pages through the actual group links without changing query order", async () => {
  const { project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const page = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
  const attachment = { id: "cards", order: 0, composition: { providerId: "files", recordId: "home-page" },
    target: { nodeId: "home-copy-stack", slotId: "content" }, mapping: { providerId: "mapping-filesystem", recordId: "journal-entry-mapping" } } as const;
  project.collectionAttachments.push(attachment);
  page.source = { kind: "composition", ref: attachment.composition };
  const mapping = project.providers.mappings[0]!.records.find(item => item.id === attachment.mapping.recordId)!.document;
  mapping.mode = { kind: "collection", query: { sort: [], pins: [], conditions: [], publication: "include-drafts", limit: 30 } };
  const provider = project.providers.content[0]!;
  const sample = provider.entries.find(row => row.modelId === mapping.contentModel.recordId)!;
  provider.entries = Array.from({ length: 21 }, (_, i) => ({ ...sample, id: "article-" + String(i + 1).padStart(2, "0") }));
  const before = JSON.stringify(project);
  const graph = { getCurrentSiteProject: async () => ({ status: "ready", project }), subscribeChanges: () => () => {} } as unknown as ProductionProviderIntegration;
  render(<SourceStructure graph={graph} path="/sitemapper" target={null} />);
  await settle();
  const group = within(await screen.findByRole("region", { name: mapping.name }));
  expect(group.getAllByRole("listitem")).toHaveLength(20);
  expect(group.getByRole("button", { name: "Previous" })).toBeDisabled();
  fireEvent.click(group.getByRole("button", { name: "Next" }));
  await settle();
  expect(group.getAllByRole("listitem")).toHaveLength(1);
  expect(group.getByRole("link", { name: /article-21/ }).getAttribute("href")).toContain("entry=article-21");
  expect(group.getByRole("button", { name: "Next" })).toBeDisabled();
  fireEvent.click(group.getByRole("button", { name: "Previous" }));
  await settle();
  expect(group.getAllByRole("listitem")).toHaveLength(20);
  expect(JSON.stringify(project)).toBe(before);
});
