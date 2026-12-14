import { expect, it, vi } from "vitest";
import { fireEvent, render, screen, settle, within } from "../../test/render";
import { loadSampleSiteProjectWithAssetLock } from "../../test/sample-asset-lock";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { SourceStructure } from "../source-structure";
import type { ProductionProviderIntegration } from "../provider-integration";

async function fixture() {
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
  return { project, mapping, provider };
}

it("pages through the actual group links without changing query order", async () => {
  const { project, mapping } = await fixture();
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

it("opens only the newly created draft from an empty attached group", async () => {
  const { project, mapping, provider } = await fixture();
  provider.entries = [];
  const modelId = mapping.contentModel.recordId;
  const write = vi.fn(async (entry: { id: string }) => { expect(entry.id).toBeTruthy(); });
  const navigate = vi.fn(async (href: string) => href.startsWith("/content"));
  const graph = { getCurrentSiteProject: async () => ({ status: "ready", project }), subscribeChanges: () => () => {},
    contentProvider: { descriptor: { id: provider.id }, store: { putEntry: write } } } as unknown as ProductionProviderIntegration;
  render(<SourceStructure graph={graph} path="/sitemapper" target={null} creation={{ limits: { [modelId]: 1 }, navigate }} />);
  const group = within(await screen.findByRole("region", { name: mapping.name }));
  expect(group.getByText(/No matching entries/)).toBeInTheDocument();
  fireEvent.click(group.getByRole("button", { name: "Add entry" }));
  await settle();
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0]![0]).toMatchObject({ modelId, lifecycle: "draft", values: {} });
  const url = new URL(navigate.mock.calls[0]![0], "https://example.org");
  expect(url.searchParams.get("entry")).toBe(write.mock.calls[0]![0].id);
  expect(url.searchParams.get("provider")).toBe(provider.id);
  expect(url.searchParams.get("model")).toBe(modelId);
});
