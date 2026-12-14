import { expect, it } from "vitest";
import raw from "../../../packages/demo-webshop/site-project.json";
import type { SiteProject } from "../../site-project/model/types";
import { simulateCollectionChange } from "../resolver/query-impact";

function fixture() {
  const project = structuredClone(raw) as unknown as SiteProject;
  const provider = project.providers.content[0]!;
  const model = provider.models.find(record => record.id === "products")!;
  const mode = project.providers.mappings[0]!.records.find(record => record.id === "featured-product-cards")!.document.mode;
  if (mode.kind !== "collection") throw new Error("Expected a collection query");
  const brass = provider.entries.find(entry => entry.id === "brass-rule")!;
  return { providerId: provider.id, model, entries: provider.entries, query: mode.query, coverage: "complete" as const,
    change: { entry: { providerId: provider.id, modelId: model.id, recordId: brass.id }, generation: brass.generation,
      values: { "products-featured": true } } };
}

it("simulates the fifth Nightjar product displacing Wick Lamp without persisting a change", () => {
  const input = fixture();
  const original = JSON.stringify(input);
  const result = simulateCollectionChange(input);
  expect(result).toMatchObject({ status: "ready", before: ["field-pen", "ledger-notebook", "sling-pouch", "wick-lamp"],
    after: ["brass-rule", "field-pen", "ledger-notebook", "sling-pouch"], entered: ["brass-rule"], displaced: ["wick-lamp"] });
  expect(JSON.stringify(input)).toBe(original);
  input.query.pins = [{ ...input.change.entry, recordId: "wick-lamp" }];
  expect(simulateCollectionChange(input)).toMatchObject({ status: "ready", displaced: ["sling-pouch"], after: ["wick-lamp", "brass-rule", "field-pen", "ledger-notebook"] });
});

it("withholds membership for incomplete, stale, missing, malformed or cross-provider inputs", () => {
  const input = fixture();
  expect(simulateCollectionChange({ ...input, coverage: "partial" })).toEqual({ status: "blocked", reason: "coverage" });
  const { change } = input;
  for (const patch of [{ generation: change.generation + 1 }, { entry: { ...change.entry, providerId: "other" } },
    { entry: { ...change.entry, recordId: "missing" } }, { values: { "products-featured": 1 } }]) {
    expect(simulateCollectionChange({ ...input, change: { ...change, ...patch } })).toEqual({ status: "blocked", reason: "change" });
  }
  input.query.pins.push({ ...change.entry, recordId: "missing" });
  expect(simulateCollectionChange(input)).toEqual({ status: "blocked", reason: "query" });
});
