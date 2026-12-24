import { loadSampleSiteProjectWithAssetLock } from "../../test/sample-asset-lock";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { expect, it } from "vitest";
import { createEmptySiteProject } from "../empty-site-project";
import { attachedGroups, detailPages, pageContent } from "../page-content";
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
  expect(pageContent(project, page).card).toMatchObject({ heading: entryId, description: "" });
  expect(parseIntent(pageContent(project, page).card!.href)).toMatchObject({ intent: { route: "content", providerId, modelId, entryId } });
  page.source.route = { kind: "selected-entry", entry: { providerId: "other", modelId, recordId: entryId } };
  expect(pageContent(project, page).href).toBeUndefined();
  page.source.route.entry.providerId = providerId;
  expect(pageContent(project, page).note).toBe("Fixed entry");
});

it("projects separate attached lists, pin order, empty and missing sources without mutation", async () => {
  const { project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const page = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
  const attachment = { id: "cards", order: 0, composition: { providerId: "files", recordId: "home-page" },
    target: { nodeId: "home-copy-stack", slotId: "content" }, mapping: { providerId: "mapping-filesystem", recordId: "journal-entry-mapping" } } as const;
  page.source = { kind: "composition", ref: attachment.composition };
  project.collectionAttachments.push({ ...attachment, id: "more", order: 1, target: { nodeId: "other", slotId: "items" } }, attachment);
  const mapping = project.providers.mappings[0]!.records.find(item => item.id === attachment.mapping.recordId)!.document;
  if (mapping.mode.kind !== "collection") throw new Error("Expected collection");
  const modelId = mapping.contentModel.recordId;
  const content = project.providers.content[0]!;
  const entries = content.entries.filter(row => row.modelId === modelId);
  const entryId = entries.at(-1)!.id;
  const query = mapping.mode.query;
  query.publication = "include-drafts";
  query.pins = [{ providerId: content.id, modelId, recordId: entryId }];
  query.limit = 1;
  const original = JSON.stringify(project);
  const groups = attachedGroups(project, page);
  expect(groups.map(row => row.placement)).toEqual(["home-copy-stack / content", "other / items"]);
  expect(groups[0]!.entries).toHaveLength(1);
  expect(groups[0]!.entries[0]!.pinned).toBe(true);
  expect(pageContent(project, page).preview).toMatchObject({ providerId: content.id, entry: { id: entryId, modelId } });
  const preferred = { providerId: content.id, modelId, recordId: entries[0]!.id };
  expect(pageContent(project, page, preferred).preview?.entry.id).toBe(entryId);
  expect(pageContent(project, page, { ...preferred, templateId: "landing", title: "heading" }).preview?.entry.id).toBe(preferred.recordId);
  query.limit = entries.length;
  expect(pageContent(project, page, preferred).preview?.entry.id).toBe(preferred.recordId);
  expect(pageContent(project, page, { ...preferred, providerId: "foreign" }).preview?.entry.id).toBe(entryId);
  query.limit = 1;
  expect(parseIntent(groups[0]!.entries[0]!.href)).toMatchObject({ intent: { providerId: content.id, modelId, entryId } });
  expect(JSON.stringify(project)).toBe(original);
  const model = content.models.find(row => row.id === modelId)!.document;
  const pinned = entries.at(-1)!;
  const labels = ["internal", "display", "season", "region"];
  model.fields = [...model.fields, ...labels.map(id => ({ id, key: id, label: id, kind: "text" as const, required: true }))];
  pinned.values = { ...pinned.values, internal: "Omit", display: "Market", season: "Spring", region: "East" };
  mapping.bindings = labels.slice(1).map(id => ({
    id, sourceFieldId: id, projection: { kind: "value" }, target: { nodeId: "card", prop: id }, transform: { kind: "identity" },
  }));
  expect(attachedGroups(project, page)[0]!.entries[0]!.label).toBe(`Market · Spring · East · ${entryId}`);
  expect(attachedGroups(project, page)[0]!.entries[0]).toMatchObject({
    heading: "Market", description: "Spring · East · " + entryId,
  });
  query.pins = [];
  content.entries = [];
  expect(pageContent(project, page).preview).toBeUndefined();
  expect(attachedGroups(project, page)[0]).toMatchObject({ entries: [], note: expect.stringContaining("No matching entries") });
  project.providers.mappings[0]!.records = [];
  expect(attachedGroups(project, page)[0]!.href).toBeUndefined();
});

it("projects published detail owners in query order without changing the template", () => {
  const project = createEmptySiteProject("Catalog");
  const content = project.providers.content[0]!;
  const mappings = project.providers.mappings[0]!;
  const page = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
  const stamp = { createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  const providerId = content.id;
  const modelId = "products";
  const ref = { providerId: mappings.id, recordId: "detail" };
  page.source = { kind: "mapping", ref, route: { kind: "entry-field", fieldId: "slug", titleFieldId: "name" } };
  const query = { publication: "include-drafts" as const, conditions: [], sort: [], pins: [{ providerId, modelId, recordId: "c" }], limit: 2 };
  mappings.records.push({ ...stamp, id: ref.recordId, document: {
    schemaVersion: 2, id: ref.recordId, name: "Product", mode: { kind: "collection", query },
    contentModel: { providerId, recordId: modelId }, composition: { providerId: "files", recordId: "card" }, bindings: [],
  } });
  content.models.push({ ...stamp, id: modelId, document: {
    schemaVersion: 1, id: modelId, name: "Products", description: "", kind: "collection", fields: [
      { id: "slug", key: "slug", label: "Slug", kind: "slug", required: true },
      { id: "name", key: "name", label: "Name", kind: "text", required: true },
    ],
  } });
  for (const id of ["a", "b", "c", "d"]) content.entries.push({ ...stamp, schemaVersion: 1, id, modelId,
    lifecycle: id === "a" ? "draft" : "published", generation: 1, values: { name: "Same", slug: id } });
  const before = structuredClone(project);
  const rows = detailPages(project, page);
  expect(rows.map(row => pageContent(project, row.node).preview?.entry.id)).toEqual(["c", "b"]);
  expect(rows.map(row => row.node.title)).toEqual(["Same", "Same"]);
  expect(project).toEqual(before);
  content.entries[1]!.values.slug = "c";
  expect(detailPages(project, page)).toEqual([]);
  content.entries[1]!.values.slug = "%2e%2e";
  expect(detailPages(project, page)).toEqual([]);
});
