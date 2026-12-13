import { expect, it } from "vitest";
import { createEmptySiteProject } from "../empty-site-project";
import { pageContent } from "../page-content";
import { parseIntent } from "../route-intents";

it("resolves a qualified singleton and refuses missing or cross-provider selections", () => {
  const project = createEmptySiteProject("Studio");
  const content = project.providers.content[0]!;
  const mappings = project.providers.mappings[0]!;
  const page = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
  const timestamps = { createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  const providerId = content.id;
  const modelId = "copy";
  const entryId = "welcome";
  const ref = { providerId: mappings.id, recordId: "headline" };
  page.source = { kind: "mapping", ref, route: { kind: "single" } };
  expect(pageContent(project, page).href).toBeUndefined();
  mappings.records.push({ ...timestamps, id: ref.recordId, document: {
    schemaVersion: 2, id: ref.recordId, name: "Title", mode: { kind: "single" },
    contentModel: { providerId, recordId: modelId },
    composition: { providerId: "files", recordId: "hero" }, bindings: [],
  } });
  content.models.push({ ...timestamps, id: modelId, document: {
    schemaVersion: 1, id: modelId, name: "Welcome", description: "", kind: "single", fields: [],
  } });
  expect(pageContent(project, page).href).toBeUndefined();
  content.entries.push({ ...timestamps, schemaVersion: 1, id: entryId, modelId, lifecycle: "draft", generation: 1, values: {} });
  expect(parseIntent(pageContent(project, page).href!)).toMatchObject({ intent: { route: "content", providerId, modelId, entryId } });
  page.source.route = { kind: "selected-entry", entry: { providerId: "other", modelId, recordId: entryId } };
  expect(pageContent(project, page).href).toBeUndefined();
  page.source.route.entry.providerId = providerId;
  expect(pageContent(project, page).note).toBe("Fixed entry");
});
