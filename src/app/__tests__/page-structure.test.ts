import { expect, it } from "vitest";
import { createEmptySiteProject } from "../empty-site-project";
import { COMPOSITION_SCHEMA_VERSION, type CompositionNode } from "../../composer/model/types";
import { CONTENT_ENTRY_SCHEMA_VERSION, CONTENT_MODEL_SCHEMA_VERSION, type ContentModelRecord } from "../../content/model";
import { MAPPING_SCHEMA_VERSION, type MappingRecord } from "../../mapping/model";
import { pageStructure } from "../page-structure";
import type { OutlineNode } from "../../components/outline-tree";

const titles = (nodes: readonly OutlineNode[]): unknown[] => nodes.map(node => node.children?.length ? [node.title, titles(node.children)] : node.title);

it("skips transparent wrappers and names nodes by their label prop", () => {
  const project = createEmptySiteProject("Studio");
  const stamp = "2026-01-01T00:00:00.000Z";
  const page = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
  page.source = { kind: "composition", ref: { providerId: project.providers.compositions[0]!.id, recordId: "home" } };
  project.providers.compositions[0]!.records.push({ id: "home", createdAt: stamp, updatedAt: stamp, document: {
    schemaVersion: COMPOSITION_SCHEMA_VERSION, id: "home", name: "Home",
    root: [{ id: "wrap", componentId: "studio.group", componentVersion: 1, props: {}, slots: { children: [
      { id: "faq", componentId: "studio.faq", componentVersion: 1, props: { question: "  Why study abroad?  " }, slots: {} },
      { id: "blank", componentId: "studio.faq", componentVersion: 1, props: { question: " " }, slots: {} },
    ] } }],
  } });
  const plain = pageStructure(project, page, "/");
  expect(titles(plain)).toEqual([["Page", [["studio.group", [["children", ["studio.faq", "studio.faq"]]]]]]]);
  const shaped = pageStructure(project, page, "/", { "studio.group": { transparent: true }, "studio.faq": { labelProp: "question" } });
  expect(titles(shaped)).toEqual([["Page", ["Why study abroad?", "studio.faq"]]]);
  expect(shaped[0]!.children!.map(node => node.slug)).toEqual(["studio.faq", "studio.faq"]);
});

it("expands an attached list once per resolved Entry, titled from its bound label", () => {
  const project = createEmptySiteProject("Studio");
  const stamp = "2026-01-01T00:00:00.000Z";
  const compositions = project.providers.compositions[0]!, content = project.providers.content[0]!, mappings = project.providers.mappings[0]!;
  const page = project.providers.sitemaps[0]!.records[0]!.document.root[0]!;
  page.source = { kind: "composition", ref: { providerId: compositions.id, recordId: "home" } };
  const composition = (id: string, root: CompositionNode[]) => ({ id, createdAt: stamp, updatedAt: stamp, document: { schemaVersion: COMPOSITION_SCHEMA_VERSION, id, name: id, root } });
  compositions.records.push(
    composition("home", [{ id: "host", componentId: "studio.group", componentVersion: 1, props: {}, slots: {} }]),
    composition("faq-item", [{ id: "item", componentId: "studio.faq", componentVersion: 1, props: { question: "Fallback" }, slots: {} }]),
  );
  content.models.push({ id: "faq", createdAt: stamp, updatedAt: stamp, document: { schemaVersion: CONTENT_MODEL_SCHEMA_VERSION, id: "faq", name: "FAQ", description: "", kind: "collection",
    fields: [{ id: "question", label: "Question", kind: "text", required: false }] } } as ContentModelRecord);
  const entry = (id: string, question: string, lifecycle: "draft" | "published" = "published") => ({ schemaVersion: CONTENT_ENTRY_SCHEMA_VERSION, id, modelId: "faq", createdAt: stamp, updatedAt: stamp, values: { question }, lifecycle, generation: 1 });
  content.entries.push(entry("a", "Why abroad?"), entry("b", "How long?"), entry("c", "Draft", "draft"));
  mappings.records.push({ id: "faq-list", createdAt: stamp, updatedAt: stamp, document: { schemaVersion: MAPPING_SCHEMA_VERSION, id: "faq-list", name: "FAQ list",
    contentModel: { providerId: content.id, recordId: "faq" }, composition: { providerId: compositions.id, recordId: "faq-item" },
    mode: { kind: "collection", query: { publication: "published-only", conditions: [], sort: [], pins: [], limit: 10 } },
    bindings: [{ id: "q", sourceFieldId: "question", projection: { kind: "value" }, target: { nodeId: "item", prop: "question" }, transform: { kind: "identity" } }] } } as MappingRecord);
  project.collectionAttachments.push({ id: "attach", order: 0, composition: { providerId: compositions.id, recordId: "home" }, target: { nodeId: "host", slotId: "items" }, mapping: { providerId: mappings.id, recordId: "faq-list" } });
  const shaped = pageStructure(project, page, "/", { "studio.group": { transparent: true }, "studio.faq": { labelProp: "question" } });
  expect(titles(shaped)).toEqual([["Page", ["Why abroad?", "How long?"]]]);
  const plain = pageStructure(project, page, "/");
  expect(titles(plain)).toEqual([["Page", [["studio.group", [["items", ["studio.faq", "studio.faq"]]]]]]]);
  expect(plain[0]!.children![0]!.children![0]!.hint).toBe("FAQ list");
});
