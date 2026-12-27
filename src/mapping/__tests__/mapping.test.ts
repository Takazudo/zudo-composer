import { describe, expect, it } from "vitest";
import { createComponentCatalog } from "../../composer/model/types";
import type { CompositionRecord } from "../../composer/library";
import type { ContentEntryRecord, ContentFieldKind, ContentModelRecord } from "../../content/model";
import { CONTENT_ENTRY_SCHEMA_VERSION, CONTENT_FIELD_KINDS, CONTENT_MODEL_SCHEMA_VERSION } from "../../content/model";
import { createMappingRecord, discoverMappingTargets, evaluateCollectionQuery, evaluateResolvedMapping, isMappingCompatible, projectContentValue, resolveMappingDefinition, resolveMappingProjectionDefinition, validateMappingRecord, validateMappingSourceProjection } from "..";
import type { MappingSeedOptions, MappingSourceProjection, MappingTransform, ScalarMappingTargetField } from "..";

const stamp = "2026-08-29T00:00:00.000Z";
const fields = [
  { id: "title", key: "title", label: "Title", required: true, kind: "text" },
  { id: "date", key: "date", label: "Date", required: false, kind: "date" },
  { id: "tone", key: "tone", label: "Tone", required: false, kind: "slug" },
] as const;
const model: ContentModelRecord = { id: "articles", createdAt: stamp, updatedAt: stamp, document: { description: "", schemaVersion: CONTENT_MODEL_SCHEMA_VERSION, id: "articles", name: "Articles", kind: "collection", fields: [...fields] } };
const composition: CompositionRecord = { id: "landing", createdAt: stamp, updatedAt: stamp, document: { schemaVersion: 2, id: "landing", name: "Landing", root: [{ id: "hero", componentId: "hero", componentVersion: 1, props: { title: "Static", subtitle: "Keep", tone: "quiet" }, slots: { body: [{ id: "nested", componentId: "copy", componentVersion: 1, props: { text: "Nested" }, slots: {} }] } }] } };
const manifest = createComponentCatalog({ kind: "zudo-composer/component-pack", contractVersion: 2, packId: "test", packVersion: "1", components: [
  { id: "hero", schemaVersion: 1, title: "Hero", category: "Test", description: "", source: { module: "x", exportKind: "named", exportName: "Hero" }, defaults: {}, fields: [{ schema: { type: "string" }, editor: { kind: "text" }, prop: "title", label: "Title" }, { schema: { type: "string" }, editor: { kind: "text" }, prop: "subtitle", label: "Subtitle" }, { schema: { type: "string", enum: ["quiet", "loud"] }, editor: { kind: "select" }, prop: "tone", label: "Tone" }, { schema: { type: "array", items: { schema: { type: "string" }, editor: { kind: "text" } } }, editor: { kind: "list" }, prop: "tags", label: "Tags" }], slots: [{ id: "body", prop: "body", label: "Body", cardinality: "many" }] },
  { id: "copy", schemaVersion: 1, title: "Copy", category: "Test", description: "", source: { module: "x", exportKind: "named", exportName: "Copy" }, defaults: {}, fields: [{ schema: { type: "string" }, editor: { kind: "text" }, prop: "text", label: "Text" }], slots: [] },
] });

function mapping(bindings: NonNullable<MappingSeedOptions["bindings"]> = [{ id: "bind-title", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }]) { return createMappingRecord({ id: "article-landing", name: "Article landing", contentModel: { providerId: "content", recordId: "articles" }, composition: { providerId: "files", recordId: "landing" }, bindings, createdAt: stamp }); }
function catalogs(contentRecord = model, compositionRecord = composition) { return { content: { resolveModel: async () => ({ status: "resolved" as const, record: contentRecord }) }, compositions: { resolve: async () => ({ status: "resolved" as const, record: compositionRecord }) } }; }
async function evaluateMapping(record: Parameters<typeof resolveMappingDefinition>[0], selected: ContentEntryRecord, sources: ReturnType<typeof catalogs>, components: Parameters<typeof resolveMappingDefinition>[2], options?: Parameters<typeof evaluateResolvedMapping>[2]) { return evaluateResolvedMapping(await resolveMappingDefinition(record, sources, components), selected, options); }
function entry(values: ContentEntryRecord["values"]): ContentEntryRecord { return { lifecycle: "draft" as const, generation: 0, schemaVersion: CONTENT_ENTRY_SCHEMA_VERSION, id: "entry-one", modelId: "articles", createdAt: stamp, updatedAt: stamp, values }; }

describe("selected entry identity", () => {
  const identity = () => mapping([{ id: "entry-identity", source: { kind: "entry-id" }, target: { nodeId: "hero", prop: "subtitle" }, transform: { kind: "identity" } }]);

  it("uses the selected record ID, never a field value or collection position, with qualified provenance", async () => {
    const record = identity();
    const definition = await resolveMappingDefinition(record, catalogs(), manifest);
    expect(definition.status).toBe("ready");
    for (const selected of [{ ...entry({ title: "Changed title", order: 99, id: "forged" }), id: "course-two" }, { ...entry({}), id: "consultation" }]) {
      const result = evaluateResolvedMapping(definition, selected);
      expect(result.status).toBe("ready");
      expect(result.document?.root[0]?.props.subtitle).toBe(selected.id);
      expect(result.appliedBindings).toEqual([{ bindingId: "entry-identity", target: { nodeId: "hero", prop: "subtitle" }, value: selected.id, source: { kind: "entry-id", providerId: "content", modelId: "articles", recordId: selected.id } }]);
      expect(selected.values).not.toHaveProperty("subtitle");
    }
    expect(record.document.bindings[0]).not.toHaveProperty("sourceFieldId");
    expect(evaluateResolvedMapping(definition, { ...entry({}), modelId: "other" }).status).toBe("blocked");
    expect(composition.document.root[0]?.props.subtitle).toBe("Keep");
  });

  it("preserves field documents and rejects mixed, extra and transformed metadata sources", () => {
    expect(validateMappingRecord(mapping()).ok).toBe(true);
    expect(validateMappingRecord(identity()).ok).toBe(true);
    const record = identity();
    const binding = record.document.bindings[0]!;
    const invalid = [
      { ...binding, sourceFieldId: "title" }, { ...binding, projection: { kind: "value" } },
      { ...binding, source: { kind: "entry-id", value: "forged" } }, { ...binding, source: { kind: "record-index" } },
      { ...binding, transform: { kind: "prefix", prefix: "x" } },
      { ...mapping().document.bindings[0]!, source: { kind: "entry-id" } },
    ];
    for (const candidate of invalid) expect(validateMappingRecord({ ...record, document: { ...record.document, bindings: [candidate] } }).ok).toBe(false);
  });

  it.each(["tone", "tags", "missing"])("blocks non-text or missing target %s with a definition diagnostic", async (prop) => {
    const record = identity(); record.document.bindings[0]!.target.prop = prop;
    const result = await evaluateMapping(record, entry({}), catalogs(), manifest);
    expect(result.status).toBe("blocked");
    expect(result.definitionDiagnostics.some((item) => ["incompatible-binding", "structured-target-unsupported", "target-field-missing"].includes(item.code))).toBe(true);
    expect(result.appliedBindings).toEqual([]);
  });
});

describe("normative compatibility matrix", () => {
  const sources: readonly ContentFieldKind[] = CONTENT_FIELD_KINDS;
  const scalarTargetFields = [
    { prop: "text", label: "Text", schema: { type: "string" }, editor: { kind: "text" } },
    { prop: "choice", label: "Choice", schema: { type: "string", enum: ["one"] }, editor: { kind: "select" } },
    { prop: "toggle", label: "Toggle", schema: { type: "boolean" }, editor: { kind: "boolean" } },
    { prop: "quantity", label: "Quantity", schema: { type: "number" }, editor: { kind: "number" } },
    { prop: "swatch", label: "Swatch", schema: { type: "string" }, editor: { kind: "color" } },
  ] as const satisfies readonly ScalarMappingTargetField[];
  const targets = scalarTargetFields.map((field) => field.editor.kind);
  const transforms: MappingTransform[] = [{ kind: "identity" }, { kind: "date-medium" }, { kind: "truncate-160" }, { kind: "prefix", prefix: "P" }];
  function expected(source: ContentFieldKind, target: (typeof targets)[number], transform: MappingTransform): boolean {
    const string = ["text", "long-text", "markdown", "date", "slug", "color", "url"].includes(source);
    if (transform.kind === "date-medium") return source === "date" && target === "text";
    if (transform.kind === "truncate-160" || transform.kind === "prefix") return string && target === "text";
    if (target === "text") return string;
    if (target === "select") return source === "text" || source === "slug" || source === "choice";
    if (target === "color") return source === "color";
    if (target === "number") return source === "number";
    return source === "boolean";
  }
  for (const source of sources) for (const target of targets) for (const transform of transforms) it(`${source} -> ${target} via ${transform.kind}`, () => expect(isMappingCompatible(source, target, transform)).toBe(expected(source, target, transform)));
});

describe("Mapping model and resolver", () => {
  it("requires the clean-break mode field and validates collection query bounds", () => {
    const current = mapping();
    const withoutMode = structuredClone(current.document) as Partial<typeof current.document>;
    delete withoutMode.mode;
    expect(validateMappingRecord({ ...current, document: withoutMode }).ok).toBe(false);
    expect(current.document.bindings[0]?.projection).toEqual({ kind: "value" });
    const legacyBinding = structuredClone(current.document.bindings[0]!) as Partial<typeof current.document.bindings[number]>;
    delete legacyBinding.projection;
    expect(validateMappingRecord({ ...current, document: { ...current.document, bindings: [legacyBinding] } }).ok).toBe(false);
    expect(() => createMappingRecord({ ...current.document, id: "collection", createdAt: stamp, mode: { kind: "collection", query: { publication: "published-only", conditions: [], sort: [], pins: [], limit: 0 } } })).toThrow();
  });

  it("evaluates collection publication, conditions, stable sort, ordered deduplicated pins, and combined limit", () => {
    const entries = [
      { ...entry({ title: "Beta", tone: "quiet" }), id: "b", lifecycle: "published" as const },
      { ...entry({ title: "Alpha", tone: "quiet" }), id: "a", lifecycle: "published" as const },
      { ...entry({ title: "Alpha", tone: "quiet" }), id: "a2", lifecycle: "published" as const },
      { ...entry({ title: "Draft", tone: "quiet" }), id: "draft", lifecycle: "draft" as const },
    ];
    const result = evaluateCollectionQuery({ model, providerId: "content", entries, query: {
      publication: "published-only",
      conditions: [{ fieldId: "tone", operator: "equals", value: "quiet" }],
      sort: [{ fieldId: "title", direction: "asc" }],
      pins: [{ providerId: "content", modelId: "articles", recordId: "b" }, { providerId: "content", modelId: "articles", recordId: "b" }],
      limit: 3,
    } });
    expect(result.status).toBe("ready");
    expect(result.entries.map((item) => item.id)).toEqual(["b", "a", "a2"]);
    expect(result.diagnostics).toEqual([]);
  });

  it.each([
    [{ providerId: "foreign", modelId: "articles", recordId: "wanted" }, "pin-provider-mismatch"],
    [{ providerId: "content", modelId: "foreign", recordId: "wanted" }, "pin-model-mismatch"],
    [{ providerId: "content", modelId: "articles", recordId: "deleted" }, "pin-not-found"],
    [{ providerId: "content", modelId: "articles", recordId: "draft" }, "pin-ineligible"],
  ] as const)("never substitutes a query match for an unavailable explicit pin: %s", (pin, code) => {
    const entries = [{ ...entry({ title: "Replacement" }), id: "replacement", lifecycle: "published" as const }, { ...entry({ title: "Draft" }), id: "draft" }];
    const result = evaluateCollectionQuery({ model, providerId: "content", entries, query: { publication: "published-only", conditions: [], sort: [], pins: [pin], limit: 1 } });
    expect(result).toMatchObject({ status: "blocked", entries: [], diagnostics: [{ code, severity: "blocking" }] });
  });

  it("blocks stale or unsupported query fields and validates list membership values", () => {
    const richModel: ContentModelRecord = { ...model, document: { ...model.document, fields: [...model.document.fields, { id: "meta", key: "meta", label: "Meta", required: false, kind: "object", fields: [] }, { id: "tags", key: "tags", label: "Tags", required: false, kind: "list", item: { kind: "text" } }] } };
    const blocked = evaluateCollectionQuery({ model: richModel, providerId: "content", entries: [], query: { publication: "include-drafts", conditions: [], sort: [{ fieldId: "meta", direction: "asc" }, { fieldId: "gone", direction: "asc" }], pins: [], limit: 5 } });
    expect(blocked.diagnostics.map((item) => item.code)).toEqual(["stale-query-field", "unsupported-query-field"]);
    const contained = evaluateCollectionQuery({ model: richModel, providerId: "content", entries: [{ ...entry({ tags: ["news"] }), id: "tagged" }], query: { publication: "include-drafts", conditions: [{ fieldId: "tags", operator: "contains", value: "news" }], sort: [], pins: [], limit: 5 } });
    expect(contained).toMatchObject({ status: "ready", entries: [{ id: "tagged" }], diagnostics: [] });
  });

  it("uses canonical structural equality and rejects reference sorting", () => {
    const objectFields = [{ id: "left", key: "left", label: "Left", required: true, kind: "text" as const }, { id: "right", key: "right", label: "Right", required: true, kind: "text" as const }];
    const richModel: ContentModelRecord = { ...model, document: { ...model.document, fields: [
      ...model.document.fields,
      { id: "payload", key: "payload", label: "Payload", required: false, kind: "object", fields: objectFields },
      { id: "items", key: "items", label: "Items", required: false, kind: "list", item: { kind: "object", fields: objectFields } },
      { id: "related", key: "related", label: "Related", required: false, kind: "reference", target: { providerId: "content", recordId: "articles" } },
    ] } };
    const candidate = { ...entry({ payload: { left: "a", right: "b" }, items: [{ left: "a", right: "b" }] }), id: "candidate" };
    const canonical = evaluateCollectionQuery({ model: richModel, providerId: "content", entries: [candidate], query: { publication: "include-drafts", conditions: [
      { fieldId: "payload", operator: "equals", value: { right: "b", left: "a" } },
      { fieldId: "items", operator: "contains", value: { right: "b", left: "a" } },
    ], sort: [], pins: [], limit: 5 } });
    expect(canonical.entries.map((item) => item.id)).toEqual(["candidate"]);
    const referenceSort = evaluateCollectionQuery({ model: richModel, providerId: "content", entries: [candidate], query: { publication: "include-drafts", conditions: [], sort: [{ fieldId: "related", direction: "asc" }], pins: [], limit: 5 } });
    expect(referenceSort).toMatchObject({ status: "blocked", diagnostics: [{ code: "unsupported-query-field", fieldId: "related" }] });
  });

  describe("a condition on the Entry around the list", () => {
    const topic = (recordId: string) => ({ providerId: "content", modelId: "topics", recordId });
    const inTopics: ContentModelRecord = { ...model, document: { ...model.document, fields: [
      ...model.document.fields,
      { id: "topic", key: "topic", label: "Topic", required: false, kind: "reference", target: { providerId: "content", recordId: "topics" } },
      { id: "also", key: "also", label: "Also in", required: false, kind: "reference-list", ordered: false, target: { providerId: "content", recordId: "topics" } },
    ] } };
    const entries = [
      { ...entry({ title: "One", topic: topic("art"), also: [topic("music")] }), id: "one" },
      { ...entry({ title: "Two", topic: topic("music") }), id: "two" },
      { ...entry({ title: "Three" }), id: "three" },
    ];
    const ask = (fieldId: string, enclosing?: readonly ReturnType<typeof topic>[]) => evaluateCollectionQuery({ model: inTopics, providerId: "content", entries, ...(enclosing ? { enclosing } : {}),
      query: { publication: "include-drafts", conditions: [{ fieldId, operator: "refers-to-enclosing" }], sort: [], pins: [], limit: 5 } });

    it("takes what refers to the nearest one of the type", () => {
      const event = { providerId: "content", modelId: "events", recordId: "art" };
      expect(ask("topic", [event, topic("art"), topic("music")]).entries.map(({ id }) => id)).toEqual(["one"]);
      expect(ask("topic", [topic("music"), topic("art")]).entries.map(({ id }) => id)).toEqual(["two"]);
      expect(ask("also", [topic("music")]).entries.map(({ id }) => id)).toEqual(["one"]);
      expect(ask("topic", [topic("dance")])).toMatchObject({ status: "ready", entries: [] });
    });

    it("needs one around it, and a field that refers to one", () => {
      expect(ask("topic")).toMatchObject({ status: "blocked", diagnostics: [{ code: "enclosing-entry-missing", fieldId: "topic" }] });
      expect(ask("topic", [{ providerId: "content", modelId: "events", recordId: "art" }])).toMatchObject({ status: "blocked", diagnostics: [{ code: "enclosing-entry-missing" }] });
      expect(ask("title", [topic("art")])).toMatchObject({ status: "blocked", diagnostics: [{ code: "unsupported-query-field", fieldId: "title" }] });
      expect(ask("gone", [topic("art")])).toMatchObject({ status: "blocked", diagnostics: [{ code: "stale-query-field", fieldId: "gone" }] });
    });

    it("is stored without a value", () => {
      const record = (condition: object) => { const next = mapping(); next.document.mode = { kind: "collection", query: { publication: "published-only", conditions: [condition as never], sort: [], pins: [], limit: 5 } }; return validateMappingRecord(next).ok; };
      expect(record({ fieldId: "topic", operator: "refers-to-enclosing" })).toBe(true);
      expect(record({ fieldId: "topic", operator: "refers-to-enclosing", value: topic("art") })).toBe(false);
    });
  });

  it("projects structured, asset, reference, and explicit route-link values without object coercion", () => {
    const richField = { id: "meta", key: "meta", label: "Meta", required: false, kind: "object" as const, fields: [{ id: "label", key: "label", label: "Label", required: false, kind: "text" as const }] };
    const richEntry = { ...entry({}), values: { meta: { label: "Exact" } } };
    expect(projectContentValue({ field: richField, entry: richEntry, projection: { kind: "object-field", fieldIds: ["label"] }, providerId: "content" })).toEqual({ status: "projected", value: "Exact" });
    expect(projectContentValue({ field: richField, entry: richEntry, projection: { kind: "value" }, providerId: "content" })).toEqual({ status: "projected", value: { label: "Exact" } });
    const assetField = { id: "image", key: "image", label: "Image", required: false, kind: "asset-use" as const, use: "image" as const };
    const assetEntry = { ...entry({}), values: { image: { kind: "image", asset: { providerId: "asset-files", assetId: "hero" }, alt: "Hero", decorative: false, caption: "Caption" } } };
    expect(projectContentValue({ field: assetField, entry: assetEntry, projection: { kind: "asset-url" }, providerId: "content" })).toEqual({ status: "projected", value: "/uploaded-assets/asset-hero" });
    expect(projectContentValue({ field: assetField, entry: assetEntry, projection: { kind: "asset-text", field: "alt" }, providerId: "content" })).toEqual({ status: "projected", value: "Hero" });
    const referenceField = { id: "related", key: "related", label: "Related", required: false, kind: "reference" as const, target: { providerId: "content", recordId: "articles" } };
    const referenceEntry = { ...entry({}), values: { related: { providerId: "content", modelId: "articles", recordId: "next" } } };
    expect(projectContentValue({ field: referenceField, entry: referenceEntry, projection: { kind: "route-link" }, providerId: "content" }).status).toBe("route-context-unavailable");
    expect(projectContentValue({ field: referenceField, entry: referenceEntry, projection: { kind: "route-link" }, providerId: "content", routeResolver: { resolve: () => ({ status: "resolved", href: "/next" }) } })).toEqual({ status: "projected", value: "/next" });
    expect(validateMappingSourceProjection({ kind: "object-field", fieldIds: [] })).toBe(false);
    expect(validateMappingSourceProjection({ kind: "asset-url" })).toBe(true);
    expect(validateMappingSourceProjection({ kind: "asset-url", extra: 1 })).toBe(false);
    expect(validateMappingSourceProjection({ kind: "route-link", fallback: "/fake" })).toBe(false);
  });
  it("rejects a stored record carrying either withdrawn asset-ref or reference-list-ids projection with source-projection-invalid", async () => {
    for (const kind of ["asset-ref", "reference-list-ids"] as const) {
      expect(validateMappingSourceProjection({ kind })).toBe(false);
      const base = mapping();
      const record = { ...base, document: { ...base.document, bindings: [{ id: "legacy", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" as const }, projection: { kind } as unknown as MappingSourceProjection }] } };
      const result = await resolveMappingDefinition(record, catalogs(), manifest);
      expect(result.status).toBe("blocked");
      expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "source-projection-invalid", bindingId: "legacy" }));
    }
  });
  it("resolves asset-url as a URL for every asset use and rejects non-asset fields", () => {
    const uses = ["image", "link", "download", "card"] as const;
    for (const use of uses) {
      expect(resolveMappingProjectionDefinition({ id: "asset", key: "asset", label: "Asset", required: true, kind: "asset-use", use }, { kind: "asset-url" })).toEqual({ status: "ready", kind: "url" });
    }
    expect(resolveMappingProjectionDefinition({ id: "title", key: "title", label: "Title", required: true, kind: "text" }, { kind: "asset-url" })).toEqual({ status: "invalid", message: "asset-url requires an asset-use field." });
  });
  it("evaluates an asset-url binding alongside asset text into URL and text props", async () => {
    const assetModel: ContentModelRecord = { ...model, document: { ...model.document, fields: [{ id: "hero", key: "hero", label: "Hero", required: true, kind: "asset-use", use: "image" }] } };
    const assetComposition: CompositionRecord = { ...composition, document: { ...composition.document, root: [{ id: "hero", componentId: "hero", componentVersion: 1, props: { src: "Static source", alt: "Static alt" }, slots: {} }] } };
    const assetManifest = createComponentCatalog({ kind: "zudo-composer/component-pack", contractVersion: 2, packId: "asset-test", packVersion: "1", components: [{ id: "hero", schemaVersion: 1, title: "Hero", category: "Test", description: "", source: { module: "x", exportKind: "named", exportName: "Hero" }, defaults: {}, fields: [{ schema: { type: "string" }, editor: { kind: "text" }, prop: "src", label: "Source" }, { schema: { type: "string" }, editor: { kind: "text" }, prop: "alt", label: "Alt" }], slots: [] }] });
    const assetRecord = { kind: "image" as const, asset: { providerId: "asset-files", assetId: "hero" }, alt: "Hero", decorative: false, caption: "" };
    const assetMapping = mapping([{ id: "url", sourceFieldId: "hero", projection: { kind: "asset-url" }, target: { nodeId: "hero", prop: "src" }, transform: { kind: "identity" } }, { id: "alt", sourceFieldId: "hero", projection: { kind: "asset-text", field: "alt" }, target: { nodeId: "hero", prop: "alt" }, transform: { kind: "identity" } }]);
    const result = await evaluateMapping(assetMapping, entry({ hero: assetRecord }), catalogs(assetModel, assetComposition), assetManifest);
    expect(result.status).toBe("ready");
    expect(result.document?.root[0]?.props).toMatchObject({ src: "/uploaded-assets/asset-hero", alt: "Hero" });
  });
  it("resolves and evaluates persisted structured, asset, reference, and route-link projections", async () => {
    const cases = [
      {
        field: { id: "source", key: "source", label: "Source", required: true, kind: "object" as const, fields: [{ id: "label", key: "label", label: "Label", required: true, kind: "text" as const }] },
        projection: { kind: "object-field" as const, fieldIds: ["label"] }, value: { label: "Structured" }, expected: "Structured",
      },
      {
        field: { id: "source", key: "source", label: "Source", required: true, kind: "asset-use" as const, use: "image" as const },
        projection: { kind: "asset-text" as const, field: "alt" as const }, value: { kind: "image", asset: { providerId: "asset-files", assetId: "hero" }, alt: "Asset", decorative: false, caption: "" }, expected: "Asset",
      },
      {
        field: { id: "source", key: "source", label: "Source", required: true, kind: "reference" as const, target: { providerId: "content", recordId: "articles" } },
        projection: { kind: "reference-id" as const }, value: { providerId: "content", modelId: "articles", recordId: "related" }, expected: "related",
      },
    ];
    for (const item of cases) {
      const projectedModel: ContentModelRecord = { ...model, document: { ...model.document, fields: [item.field] } };
      const record = mapping([{ id: "projected", sourceFieldId: "source", projection: item.projection, target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }]);
      const result = await evaluateMapping(record, entry({ source: item.value as unknown as ContentEntryRecord["values"][string] }), catalogs(projectedModel), manifest);
      expect(result.status).toBe("ready");
      expect(result.document?.root[0]?.props.title).toBe(item.expected);
    }
    const referenceModel: ContentModelRecord = { ...model, document: { ...model.document, fields: [{ id: "source", key: "source", label: "Source", required: true, kind: "reference", target: { providerId: "content", recordId: "articles" } }] } };
    const routeMapping = mapping([{ id: "route", sourceFieldId: "source", projection: { kind: "route-link" }, target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }]);
    const source = entry({ source: { providerId: "content", modelId: "articles", recordId: "related" } });
    expect((await evaluateMapping(routeMapping, source, catalogs(referenceModel), manifest)).entryDiagnostics[0]?.code).toBe("route-context-unavailable");
    const routed = await evaluateMapping(routeMapping, source, catalogs(referenceModel), manifest, { routeResolver: { resolve: () => ({ status: "resolved", href: "/related" }) } });
    expect(routed.document?.root[0]?.props.title).toBe("/related");
  });
  it("preserves broken references structurally and reports them semantically", async () => { const record = mapping([{ id: "stale", sourceFieldId: "gone", target: { nodeId: "missing", prop: "old" }, transform: { kind: "identity" } }]); expect(validateMappingRecord(record).ok).toBe(true); const result = await resolveMappingDefinition(record, catalogs(), manifest); expect(result.status).toBe("blocked"); expect(result.diagnostics.map((item) => item.code)).toEqual(["source-field-missing", "target-node-missing"]); });
  it("discovers only recursively manifest-declared scalar targets", () => { const result = discoverMappingTargets(composition.document, manifest); expect(result.targets.map((item) => `${item.target.nodeId}.${item.target.prop}`)).toEqual(["hero.title", "hero.subtitle", "hero.tone", "nested.text"]); expect(result.targets.some((item) => item.target.prop === "undeclared")).toBe(false); });
  it("rejects a structured component field with an explicit diagnostic", async () => { const result = await resolveMappingDefinition(mapping([{ id: "tags", sourceFieldId: "title", target: { nodeId: "hero", prop: "tags" }, transform: { kind: "identity" } }]), catalogs(), manifest); expect(result.status).toBe("blocked"); expect(result.diagnostics).toMatchObject([{ code: "structured-target-unsupported", target: { nodeId: "hero", prop: "tags" } }]); expect(result.diagnostics[0]?.message).toContain("cannot be used as a scalar mapping target"); expect(result.bindings).toEqual([]); });
  it("allows one source to many targets but blocks a duplicate target", async () => { const result = await resolveMappingDefinition(mapping([{ id: "one", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }, { id: "two", sourceFieldId: "title", target: { nodeId: "nested", prop: "text" }, transform: { kind: "truncate-160" } }]), catalogs(), manifest); expect(result.status).toBe("ready"); const duplicate = await resolveMappingDefinition(mapping([{ id: "one", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }, { id: "two", sourceFieldId: "tone", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }]), catalogs(), manifest); expect(duplicate.diagnostics.map((item) => item.code)).toContain("duplicate-target"); });
  it("reports component version and stale field failures", async () => { const changed = structuredClone(composition); changed.document.root[0]!.componentVersion = 2; const mismatch = await resolveMappingDefinition(mapping(), catalogs(model, changed), manifest); expect(mismatch.diagnostics.map((item) => item.code)).toContain("component-version-mismatch"); const stale = await resolveMappingDefinition(mapping([{ id: "x", sourceFieldId: "title", target: { nodeId: "hero", prop: "gone" }, transform: { kind: "identity" } }]), catalogs(), manifest); expect(stale.diagnostics.map((item) => item.code)).toContain("target-field-missing"); });
  it("evaluates into a detached transient document and keeps static values", async () => { const record = mapping([{ id: "one", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }, { id: "two", sourceFieldId: "date", target: { nodeId: "hero", prop: "subtitle" }, transform: { kind: "date-medium" } }]); const source = entry({ title: "Mapped", date: "2026-08-29" }); const beforeEntry = JSON.stringify(source); const beforeComposition = JSON.stringify(composition); const result = await evaluateMapping(record, source, catalogs(), manifest); expect(result.status).toBe("ready"); expect(result.document?.root[0]?.props).toMatchObject({ title: "Mapped", subtitle: "Aug 29, 2026", tone: "quiet" }); expect(JSON.stringify(source)).toBe(beforeEntry); expect(JSON.stringify(composition)).toBe(beforeComposition); expect(result).toMatchObject({ appliedBindingCount: 2, unchangedStaticCount: 0 }); });
  it("synchronously reevaluates a resolved definition with exact Markdown identity and no mutation", async () => { const markdownModel: ContentModelRecord = { ...model, document: { ...model.document, fields: [{ id: "body", key: "body", label: "Body", required: true, kind: "markdown" }] } }; const record = mapping([{ id: "markdown", sourceFieldId: "body", target: { nodeId: "nested", prop: "text" }, transform: { kind: "identity" } }]); const definition = await resolveMappingDefinition(record, catalogs(markdownModel), manifest); const draft = entry({ body: "## Unsaved\n\n**exact** markdown" }); const beforeDefinition = structuredClone(definition); const beforeDraft = structuredClone(draft); const result = evaluateResolvedMapping(definition, draft); expect(result.document?.root[0]?.slots.body?.[0]?.props.text).toBe("## Unsaved\n\n**exact** markdown"); expect(definition).toEqual(beforeDefinition); expect(draft).toEqual(beforeDraft); expect(result.document).not.toBe(definition.composition?.document); });
  it("reports optional and required missing independently", async () => { const record = mapping([{ id: "required", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } }, { id: "optional", sourceFieldId: "date", target: { nodeId: "hero", prop: "subtitle" }, transform: { kind: "date-medium" } }]); const result = await evaluateMapping(record, entry({}), catalogs(), manifest); expect(result.status).toBe("blocked"); expect(result.entryDiagnostics.map((item) => [item.code, item.severity])).toEqual([["required-value-missing", "blocking"], ["optional-value-missing", "nonblocking"]]); expect(result.document?.root[0]?.props).toMatchObject({ title: "Static", subtitle: "Keep" }); });
  it("uses Content whitespace semantics and treats null as an invalid present value", async () => { const whitespace = await evaluateMapping(mapping(), entry({ title: "  \n" }), catalogs(), manifest); expect(whitespace.entryDiagnostics[0]?.code).toBe("required-value-missing"); const invalid = await evaluateMapping(mapping(), entry({ title: null }), catalogs(), manifest); expect(invalid.entryDiagnostics[0]?.code).toBe("invalid-source-value"); });
  it("leaves out what is missing or does not fit while an Entry is unfinished", async () => {
    const record = mapping([
      { id: "title", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "identity" } },
      { id: "tone", sourceFieldId: "tone", target: { nodeId: "hero", prop: "tone" }, transform: { kind: "identity" } },
    ]);
    const result = await evaluateMapping(record, entry({ title: "", tone: "invalid" }), catalogs(), manifest, { unfinished: true });
    expect(result.status).toBe("ready");
    expect(result.entryDiagnostics.map(({ code, severity }) => [code, severity])).toEqual([["required-value-missing", "nonblocking"], [expect.any(String), "nonblocking"]]);
    expect(result.document?.root[0]?.props).toEqual(composition.document.root[0]!.props);
  });
  it("validates dates, select options, and Unicode transform limits", async () => { const select = await evaluateMapping(mapping([{ id: "select", sourceFieldId: "tone", target: { nodeId: "hero", prop: "tone" }, transform: { kind: "identity" } }]), entry({ tone: "invalid" }), catalogs(), manifest); expect(select.entryDiagnostics[0]?.code).toBe("select-option-invalid"); const date = await evaluateMapping(mapping([{ id: "date", sourceFieldId: "date", target: { nodeId: "hero", prop: "subtitle" }, transform: { kind: "date-medium" } }]), entry({ date: "2026-02-30" }), catalogs(), manifest); expect(date.entryDiagnostics[0]?.code).toBe("invalid-canonical-date"); const long = "😀".repeat(161); const truncated = await evaluateMapping(mapping([{ id: "unicode", sourceFieldId: "title", target: { nodeId: "hero", prop: "title" }, transform: { kind: "truncate-160" } }]), entry({ title: long }), catalogs(), manifest); expect(Array.from(String(truncated.document?.root[0]?.props.title))).toHaveLength(161); expect(String(truncated.document?.root[0]?.props.title).endsWith("…")).toBe(true); expect(validateMappingRecord({ ...mapping(), document: { ...mapping().document, bindings: [{ id: "x", sourceFieldId: "title", projection: { kind: "value" }, target: { nodeId: "hero", prop: "title" }, transform: { kind: "prefix", prefix: "😀".repeat(81) } }] } }).ok).toBe(false); });
  it("distinguishes missing, invalid, and provider errors", async () => { const missing = { resolveModel: async () => ({ status: "not-found" as const }) }; const failed = { resolve: async () => ({ status: "provider-error" as const, reason: "offline" }) }; const result = await resolveMappingDefinition(mapping(), { content: missing, compositions: failed }, manifest); expect(result.diagnostics.map((item) => item.code)).toEqual(["content-model-not-found", "composition-provider-error"]); });
});

describe("following qualified references", () => {
  const ref = { providerId: "content", modelId: "articles", recordId: "target" };
  const target = { providerId: ref.providerId, recordId: ref.modelId };
  const field = { id: "author", key: "author", label: "Author", required: true, kind: "reference" as const, target };
  const owner = entry({ author: ref });
  const record: ContentEntryRecord = { ...entry({ title: "Alex", score: 3, date: "2024-05-31", avatar: { kind: "image", asset: { providerId: "asset-files", assetId: "avatar" }, alt: "Alex", decorative: false, caption: "" } }), id: "target", lifecycle: "published" };
  const source = structuredClone(model);
  source.document.fields.push(field,
    { id: "score", key: "score", label: "Score", kind: "number", required: true },
    { id: "avatar", key: "avatar", label: "Avatar", kind: "asset-use", use: "image", required: true },
  );

  it("projects only ordered slug fields into filter data and rejects invalid targets", () => {
    const list = { ...field, kind: "reference-list" as const, ordered: true as const };
    const other = { ...ref, recordId: "other" };
    const run = (named = [ref, other], fieldId = "tone", draft = false) => projectContentValue({
      field: list, entry: entry({ author: named }), providerId: "content", projection: { kind: "reference-slugs", fieldId },
      referencedField: source.document.fields.find(row => row.id === fieldId),
      references: { resolveEntry: value => value.recordId === "missing" ? undefined : {
        ...record, id: value.recordId, lifecycle: draft ? "draft" : "published", values: { tone: value.recordId === "other" ? "second" : "first" },
      } },
    });
    expect(run()).toEqual({ status: "projected", value: "first second" });
    expect(run([other, ref])).toEqual({ status: "projected", value: "second first" });
    expect(run([])).toEqual({ status: "projected", value: "" });
    expect(run([ref], "title").status).toBe("invalid");
    expect(run([ref], "tone", true).status).toBe("invalid");
    expect(run([{ ...ref, providerId: "foreign" }]).status).toBe("invalid");
    expect(run([{ ...ref, recordId: "missing" }]).status).toBe("invalid");
  });

  it("excludes the nearest same-provider owner before limiting related entries", () => {
    const query = { excludeEnclosing: true as const, publication: "published-only" as const, conditions: [], pins: [], sort: [], limit: 1 };
    const first = { ...record, id: "a" };
    const run = (enclosing: typeof ref[]) => evaluateCollectionQuery({ providerId: ref.providerId, model, entries: [first, record], enclosing, query });
    expect(run([{ ...ref, providerId: "foreign" }, { ...ref, recordId: "a" }, ref]).entries).toEqual([record]);
    expect(run([{ ...ref, providerId: "foreign" }]).status).toBe("blocked");
    const rule = mapping();
    expect(validateMappingRecord({ ...rule, document: { ...rule.document, mode: { kind: "collection", query: { ...query, pins: [ref] } } } }).ok).toBe(false);
  });

  it("keeps number, date and picture types and refuses an incompatible field or image mode", async () => {
    const project = (fieldId: string, image?: "url" | "alt") => projectContentValue({
      field, entry: owner, providerId: "content", projection: { kind: "reference-field", fieldId, ...(image && { image }) },
      referencedField: source.document.fields.find(row => row.id === fieldId),
      references: { resolveEntry: value => { expect(value).toEqual(ref); return record; } },
    });
    expect(project("score")).toEqual({ status: "projected", value: 3 });
    expect(project("avatar", "url")).toEqual({ status: "projected", value: "/uploaded-assets/asset-avatar" });
    expect(project("avatar", "alt")).toEqual({ status: "projected", value: "Alex" });
    expect(project("avatar").status).toBe("invalid");
    expect(project("score", "alt").status).toBe("invalid");
    const date = mapping([{ id: "date", sourceFieldId: field.id, projection: { kind: "reference-field", fieldId: "date" }, target: { nodeId: "hero", prop: "title" }, transform: { kind: "date-medium" } }]);
    const definition = await resolveMappingDefinition(date, catalogs(source), manifest);
    expect(evaluateResolvedMapping(definition, owner, { references: { resolveEntry: () => record } }).document?.root[0]?.props.title).toBe("May 31, 2024");
    for (const fieldId of ["gone", "score", "author"]) {
      const changed = structuredClone(date);
      changed.document.bindings[0]!.projection = { kind: "reference-field", fieldId };
      expect((await resolveMappingDefinition(changed, catalogs(source), manifest)).status).toBe("blocked");
    }
    expect(validateMappingSourceProjection({ kind: "reference-field", fieldId: "avatar", image: "src" })).toBe(false);
    expect(validateMappingSourceProjection({ kind: "reference-field", fieldId: "title", extra: true })).toBe(false);
  });

  it("selects the nearest qualified enclosing owner, preserving order and checking even truncated targets", () => {
    const list = structuredClone(source);
    list.document.fields.push({ ...field, kind: "reference-list", ordered: true });
    list.document.fields = list.document.fields.filter(item => item.kind !== "reference");
    const query = { fromEnclosing: { providerId: ref.providerId, modelId: ref.modelId, fieldId: field.id }, conditions: [], sort: [], pins: [], limit: 2, publication: "published-only" as const };
    const first = { ...record, id: "a" };
    const parent = entry({ author: [ref, { ...ref, recordId: "a" }] });
    const nearest = { ...ref, recordId: parent.id };
    const run = (entries = [first, record], enclosing = [{ ...ref, providerId: "other" }, nearest, ref], limit = 2) => evaluateCollectionQuery({
      providerId: ref.providerId, model, entries, enclosing, query: { ...query, limit },
      owner: value => value === nearest ? { record: parent, model: list } : undefined,
    });
    expect(run().entries).toEqual([record, first]);
    expect(run([record, first]).entries).toEqual([record, first]);
    expect(run([record, first], []).status).toBe("blocked");
    expect(run([record], undefined, 1).status).toBe("blocked");
    expect(run([{ ...record, lifecycle: "draft" }, first]).status).toBe("blocked");
    parent.values.author = [{ ...ref, providerId: "other" }];
    expect(run().status).toBe("blocked");
    parent.values.author = [];
    expect(run()).toMatchObject({ status: "ready", entries: [] });
    const rule = mapping();
    for (const invalid of [{ ...query, sort: [{ fieldId: "title", direction: "asc" }] }, { ...query, pins: [ref] }]) {
      expect(validateMappingRecord({ ...rule, document: { ...rule.document, mode: { kind: "collection", query: invalid } } }).ok).toBe(false);
    }
  });
});
