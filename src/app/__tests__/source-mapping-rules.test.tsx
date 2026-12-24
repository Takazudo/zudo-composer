import { expect, it } from "vitest";
import raw from "../../../packages/demo-webshop/site-project.json";
import { fireEvent, render, screen, settle, within } from "../../test/render";
import { SourceStructure } from "../source-structure";
import type { ProductionProviderIntegration } from "../provider-integration";
import type { SiteProject } from "../../site-project/model/types";
import { createChromeStore, type ChromeStore } from "../chrome-context";

function renderRules(chrome?: ChromeStore) {
  const project = structuredClone(raw) as unknown as SiteProject;
  const graph = { getCurrentSiteProject: async () => ({ status: "ready", project }), subscribeChanges: () => () => {} } as unknown as ProductionProviderIntegration;
  render(<SourceStructure graph={graph} path="/mapping" target={null} chrome={chrome} />);
  return project;
}

it("shows a selected collection rule's impact preview without changing the saved query", async () => {
  const project = renderRules();
  const before = JSON.stringify(project);
  await settle();
  expect(screen.getByText("Select a Mapping rule to see its query and impact preview.")).toBeTruthy();
  const featured = project.providers.mappings[0]!.records.find((record) => record.id === "featured-product-cards")!;
  fireEvent.click(await screen.findByRole("treeitem", { name: new RegExp(`^${featured.document.name}`) }));
  await settle();
  const rule = screen.getByRole("region", { name: "Mapping rule" });
  expect(within(rule).getByText("Collection query", { exact: false })).toBeTruthy();
  expect(within(rule).getByRole("region", { name: "After membership" })).toBeTruthy();
  expect(within(rule).getByText("Enters")).toBeTruthy();
  expect(within(rule).queryByRole("button", { name: "Save" })).toBeNull();
  expect(JSON.stringify(project)).toBe(before);
});

it("explains that a single-Entry rule has no impact preview", async () => {
  const project = renderRules();
  await settle();
  const single = project.providers.mappings.flatMap((provider) => provider.records).find((record) => record.document.mode.kind !== "collection");
  if (!single) throw new Error("Expected a single-Entry Mapping in the Webshop project");
  fireEvent.click(await screen.findByRole("treeitem", { name: new RegExp(`^${single.document.name}`) }));
  await settle();
  expect(within(screen.getByRole("region", { name: "Mapping rule" })).getByText("Impact preview applies to collection queries.")).toBeTruthy();
});

it("publishes the selected rule into the chrome trail that titles the document", async () => {
  const chrome = createChromeStore();
  const project = renderRules(chrome);
  await settle();
  expect(chrome.getSnapshot().breadcrumb.map((item) => item.label)).toEqual(["Mapping rules"]);
  const rule = project.providers.mappings[0]!.records[0]!;
  fireEvent.click(await screen.findByRole("treeitem", { name: new RegExp(`^${rule.document.name}`) }));
  await settle();
  expect(chrome.getSnapshot().breadcrumb.map((item) => item.label)).toEqual(["Mapping rules", rule.document.name]);
});
