import { expect, it } from "vitest";
import { createEmptySiteProject } from "../../../app/empty-site-project";
import { fixedEntries } from "../fixed-entry";

it("requires an exclusive qualified pin in every mapping and no creation capability", () => {
  const project = createEmptySiteProject("Shop");
  const provider = project.providers.content[0]!;
  const providerId = provider.id;
  const modelId = "settings";
  const stamp = { createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  provider.models.push({ ...stamp, id: modelId, document: {
    id: modelId, schemaVersion: 1, name: "Settings", description: "", fields: [], kind: "collection",
  } });
  provider.entries.push({ ...stamp, id: "shop", modelId, lifecycle: "published", values: {}, schemaVersion: 1, generation: 1 });
  const resolve = () => fixedEntries(project, providerId).get(modelId);
  expect(resolve()).toBeUndefined();
  const pin = { providerId, modelId, recordId: "shop" };
  const rows = project.providers.mappings[0]!.records;
  for (const id of ["header", "footer"]) rows.push({ ...stamp, id, document: {
    schemaVersion: 2, id, name: id, contentModel: { providerId, recordId: modelId },
    composition: { providerId: "files", recordId: id }, bindings: [],
    mode: { kind: "collection", query: { publication: "published-only", sort: [], conditions: [], limit: 1, pins: [pin] } },
  } });
  expect(resolve()).toBe("shop");
  expect(fixedEntries(project, providerId, { settings: 3 }).size).toBe(0);
  expect(fixedEntries(project, "foreign").size).toBe(0);
  const mode = rows[1]!.document.mode;
  if (mode.kind !== "collection") throw new Error("Expected collection");
  mode.query.pins = [];
  expect(resolve()).toBeUndefined();
  mode.query.pins = [{ ...pin, providerId: "other" }];
  expect(resolve()).toBeUndefined();
  mode.query.pins = [pin];
  provider.entries.push({ ...provider.entries[0]!, id: "extra", lifecycle: "draft" });
  expect(resolve()).toBeUndefined();
});
