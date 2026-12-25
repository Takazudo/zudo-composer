import { describe, expect, it } from "vitest";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { SiteProject } from "../types";
import {
  canonicalizeSiteProject,
  canonicalStringifyJson,
  compareUnicodeCodePoints,
  createInMemorySiteProjectAdapters,
  parseSiteProjectJson,
  serializeSiteProject,
  SITE_PROJECT_SCHEMA_VERSION,
  validateSiteProject,
  writeCanonicalJson,
} from "../index";

const timestamp = "2026-08-30T00:00:00.000Z";
const manifest: ComponentPackManifest = {
  kind: "zudo-composer/component-pack",
  contractVersion: 2,
  packId: "test-pack",
  packVersion: "1.0.0",
  components: [{
    id: "hero",
    schemaVersion: 1,
    title: "Hero",
    category: "Test",
    description: "",
    source: { module: "test-ui", exportKind: "named", exportName: "Hero" },
    defaults: {},
    fields: [{ prop: "title", label: "Title", schema: { type: "string" }, editor: { kind: "text" } }],
    slots: [{ id: "body", prop: "body", label: "Body", cardinality: "many", accepts: ["hero"] }],
  }],
};
const context = { componentPack: manifest };
type MutableProject = SiteProject & { extra?: unknown };

function project(): SiteProject {
  const composition = {
    id: "landing",
    createdAt: timestamp,
    updatedAt: timestamp,
    document: {
      schemaVersion: 2 as const,
      id: "landing",
      name: "Landing",
      root: [{ id: "hero-node", componentId: "hero", componentVersion: 1, props: { title: "Hello" }, slots: { body: [] } }],
    },
  };
  const model = {
    id: "articles",
    createdAt: timestamp,
    updatedAt: timestamp,
    document: {
      id: "articles",
      name: "Articles",
      description: "",
      schemaVersion: 1 as const,
      kind: "collection" as const,
      fields: [{ id: "title", key: "title", label: "Title", required: true, kind: "text" as const }],
    },
  };
  const entry = { schemaVersion: 1 as const, lifecycle: "published" as const, generation: 0, id: "welcome", modelId: "articles", createdAt: timestamp, updatedAt: timestamp, values: { title: "Welcome" } };
  const mapping = {
    id: "article-page",
    createdAt: timestamp,
    updatedAt: timestamp,
    document: {
      schemaVersion: 2 as const,
      id: "article-page",
      name: "Article page",
      contentModel: { providerId: "content-filesystem", recordId: "articles" },
      composition: { providerId: "files" as const, recordId: "landing" },
      mode: { kind: "single" as const },
      bindings: [{ id: "title-binding", sourceFieldId: "title", projection: { kind: "value" as const }, target: { nodeId: "hero-node", prop: "title" }, transform: { kind: "identity" as const } }],
    },
  };
  const sitemap = {
    id: "main",
    createdAt: timestamp,
    updatedAt: timestamp,
    document: {
      schemaVersion: 3 as const,
      navigation: { primary: [], footer: [] },
      id: "main",
      name: "Main",
      root: [{ id: "home", title: "Home", source: { kind: "mapping" as const, ref: { providerId: "mapping-filesystem", recordId: "article-page" }, route: { kind: "single" as const } }, children: [] }],
    },
  };
  return {
    schemaVersion: SITE_PROJECT_SCHEMA_VERSION,
    id: "example-site",
    name: "Example site",
    componentPack: { contractVersion: manifest.contractVersion, packId: manifest.packId, packVersion: manifest.packVersion },
    providers: {
      compositions: [
        { id: "files", records: [composition] },
      ],
      content: [{ id: "content-filesystem", models: [model], entries: [entry] }],
      mappings: [{ id: "mapping-filesystem", records: [mapping] }],
      sitemaps: [{ id: "sitemap-filesystem", records: [sitemap] }],
    },
    activeSitemap: { providerId: "sitemap-filesystem", recordId: "main" },
    collectionAttachments: [],
  };
}

describe("SiteProject contract", () => {
  it("validates a provider-scoped graph", () => {
    expect(validateSiteProject(project(), context)).toEqual({ ok: true, project: project(), diagnostics: [] });
  });

  it("validates nested Content relationships against every entry and schema in the aggregate", () => {
    const value = project(), provider = value.providers.content[0]!, model = provider.models[0]!;
    model.document.fields.push({ id: "related", key: "related", label: "Related", required: false, kind: "list", item: { kind: "reference", target: { providerId: provider.id, recordId: model.id } } });
    provider.entries[0]!.values.related = [{ providerId: provider.id, modelId: model.id, recordId: "welcome" }];
    expect(validateSiteProject(value, context).ok).toBe(true);
    provider.entries[0]!.values.related = [{ providerId: provider.id, modelId: model.id, recordId: "missing" }];
    expect(validateSiteProject(value, context)).toMatchObject({ ok: false, diagnostics: expect.arrayContaining([expect.objectContaining({ code: "invalid-entry-value", message: expect.stringContaining("target entry") })]) });
  });

  it("validates an explicit Entry route title field against its mapped Content model", () => {
    const value = project();
    const model = value.providers.content[0]!.models[0]!;
    model.document.fields.push(
      { id: "slug", key: "slug", label: "Slug", required: true, kind: "slug" },
      { id: "count", key: "count", label: "Count", required: false, kind: "number" },
    );
    value.providers.content[0]!.entries[0]!.values.slug = "welcome";
    const source = value.providers.sitemaps[0]!.records[0]!.document.root[0]!.source;
    if (source.kind !== "mapping") throw new Error("expected Mapping source");
    source.route = { kind: "entry-field", fieldId: "slug", titleFieldId: "title" };
    expect(validateSiteProject(value, context).ok).toBe(true);

    source.route.titleFieldId = "missing";
    expect(validateSiteProject(value, context)).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code: "dangling-sitemap-title-field", path: "$.providers.sitemaps[0].records[0].document.root[0].source.route.titleFieldId" })] });
    source.route.titleFieldId = "count";
    expect(validateSiteProject(value, context)).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code: "invalid-sitemap-title-field", path: "$.providers.sitemaps[0].records[0].document.root[0].source.route.titleFieldId" })] });
  });

  it("validates provider-qualified collection attachment ownership and exclusive named slots", () => {
    const value = project();
    value.providers.mappings[0]!.records[0]!.document.mode = { kind: "collection", query: { publication: "published-only", conditions: [], sort: [], pins: [], limit: 10 } };
    value.collectionAttachments = [{ id: "feed", order: 0, composition: { providerId: "files", recordId: "landing" }, target: { nodeId: "hero-node", slotId: "body" }, mapping: { providerId: "mapping-filesystem", recordId: "article-page" } }];
    expect(validateSiteProject(value, context).ok).toBe(true);
    value.collectionAttachments.push({ ...structuredClone(value.collectionAttachments[0]!), id: "feed-two", order: 1 });
    expect(validateSiteProject(value, context)).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code: "attachment-slot-conflict", path: "$.collectionAttachments[1].target" })] });
  });

  it("round-trips canonical JSON byte-stably independent of provider and record order", () => {
    const original = project();
    const permuted = structuredClone(original);
    permuted.providers.compositions.reverse();
    for (const provider of permuted.providers.compositions) provider.records.reverse();
    expect(serializeSiteProject(permuted)).toBe(serializeSiteProject(original));
    const parsed = parseSiteProjectJson(serializeSiteProject(original), context);
    expect(parsed).toEqual({ ok: true, project: canonicalizeSiteProject(original), diagnostics: [] });
    if (parsed.ok) expect(serializeSiteProject(parsed.project)).toBe(serializeSiteProject(original));
  });

  it("uses Unicode code-point order rather than locale or UTF-16 order", () => {
    expect(["\u{10000}", "\uE000"].sort(compareUnicodeCodePoints)).toEqual(["\uE000", "\u{10000}"]);
    expect(canonicalStringifyJson(JSON.parse('{"__proto__":{"safe":true},"a":1}'))).toBe('{"__proto__":{"safe":true},"a":1}\n');
    expect(canonicalStringifyJson({ "2": "two", "10": "ten", "\u{10000}": "astral", "\uE000": "private" })).toBe('{"10":"ten","2":"two","":"private","𐀀":"astral"}\n');
  });

  it("compares every pair of short strings as their code points compare, lone surrogates included", () => {
    const units = ["a", "\uE000", "\uFFFF", "\uD83D", "\uD83E", "\uDE00"];
    const strings = [""];
    for (let start = 0, length = 0; length < 3; length += 1) {
      const end = strings.length;
      for (; start < end; start += 1) strings.push(...units.map((unit) => strings[start]! + unit));
    }
    const points = strings.map((text) => Array.from(text, (character) => character.codePointAt(0)!));
    const expected = (left: number[], right: number[]) => {
      const at = left.findIndex((point, index) => point !== right[index]);
      return at === -1 || at >= right.length ? Math.sign(left.length - right.length) : Math.sign(left[at]! - right[at]!);
    };
    const wrong = strings.flatMap((left, a) => strings.filter((right, b) => compareUnicodeCodePoints(left, right) !== expected(points[a]!, points[b]!)).map((right) => [left, right]));
    expect(strings).toHaveLength(1 + 6 + 36 + 216);
    expect(wrong).toEqual([]);
  });

  it("hands out the canonical text in pieces that join to the whole of it", () => {
    const value = JSON.parse('{"b":[1,[],{"z":null,"9":"\\u2028\\"","10":[true,false,-0.5e-7]}],"a":{},"":"日本語"}');
    const pieces: string[] = [];
    writeCanonicalJson(value, (piece) => { pieces.push(piece); });
    expect(pieces.length).toBeGreaterThan(10);
    expect(pieces.join("")).toBe(canonicalStringifyJson(value));
    expect(pieces.join("")).toBe(`{"":"日本語","a":{},"b":[1,[],{"10":[true,false,-5e-8],"9":"\u2028\\"","z":null}]}\n`);
    expect(["text", 1, true, null, []].map((scalar) => canonicalStringifyJson(scalar as never))).toEqual(['"text"\n', "1\n", "true\n", "null\n", "[]\n"]);
  });

  it.each([
    ["unknown top-level key", (value: MutableProject) => { value.extra = true; }, "invalid-keys", "$"],
    ["future aggregate", (value: MutableProject) => { (value as { schemaVersion: number }).schemaVersion = 3; }, "future-schema", "$.schemaVersion"],
    ["pack mismatch", (value: MutableProject) => { value.componentPack.packVersion = "2"; }, "component-pack-mismatch", "$.componentPack"],
    ["future domain record", (value: MutableProject) => { (value.providers.mappings[0]!.records[0]!.document as { schemaVersion: number }).schemaVersion = 3; }, "malformed-record", "$.providers.mappings[0].records[0].document.schemaVersion"],
    ["component schema mismatch", (value: MutableProject) => { value.providers.compositions[0]!.records[0]!.document.root[0]!.componentVersion = 2; }, "component-pack-incompatible", "$.providers.compositions[0].records[0].document.root[0]"],
    ["unknown provider", (value: MutableProject) => { (value.providers.compositions[0] as { id: string }).id = "arbitrary"; }, "unknown-provider", "$.providers.compositions[0].id"],
    ["duplicate provider", (value: MutableProject) => { value.providers.compositions.push(structuredClone(value.providers.compositions[0]!)); }, "duplicate-provider", "$.providers.compositions[1].id"],
    ["duplicate record", (value: MutableProject) => { value.providers.compositions[0]!.records.push(structuredClone(value.providers.compositions[0]!.records[0]!)); }, "duplicate-record", "$.providers.compositions[0].records[1].id"],
    ["unsafe project id", (value: MutableProject) => { value.id = "../bad"; }, "unsafe-id", "$.id"],
    ["missing active Sitemap", (value: MutableProject) => { value.activeSitemap.recordId = "missing"; }, "invalid-active-sitemap", "$.activeSitemap"],
    ["Entry/model mismatch", (value: MutableProject) => { value.providers.content[0]!.entries[0]!.modelId = "missing"; }, "dangling-content-model", "$.providers.content[0].entries[0].modelId"],
    ["dangling Mapping ref", (value: MutableProject) => { value.providers.mappings[0]!.records[0]!.document.composition.recordId = "missing"; }, "dangling-mapping-reference", "$.providers.mappings[0].records[0].document.composition"],
    ["unknown nested provider", (value: MutableProject) => { (value.providers.mappings[0]!.records[0]!.document.contentModel as { providerId: string }).providerId = "arbitrary"; }, "unknown-provider", "$.providers.mappings[0].records[0].document.contentModel.providerId"],
    ["dangling Mapping target field", (value: MutableProject) => { value.providers.mappings[0]!.records[0]!.document.bindings[0]!.target.prop = "missing"; }, "dangling-mapping-target", "$.providers.mappings[0].records[0].document.bindings[0].target.prop"],
    ["dangling Sitemap ref", (value: MutableProject) => { const source = value.providers.sitemaps[0]!.records[0]!.document.root[0]!.source; if (source.kind === "mapping") source.ref.recordId = "missing"; }, "dangling-sitemap-reference", "$.providers.sitemaps[0].records[0].document.root[0].source.ref"],
    ["dangling Entry field", (value: MutableProject) => { value.providers.content[0]!.entries[0]!.values.missing = "value"; }, "dangling-entry-field", "$.providers.content[0].entries[0].values[\"missing\"]"],
    ["invalid Entry value", (value: MutableProject) => { value.providers.content[0]!.entries[0]!.values.title = false; }, "invalid-entry-value", "$.providers.content[0].entries[0].values[\"title\"]"],
    ["malformed domain record", (value: MutableProject) => { (value.providers.content[0]!.models[0] as unknown as Record<string, unknown>).extra = true; }, "malformed-record", "$.providers.content[0].models[0]"],
  ])("rejects %s with a golden diagnostic path", (_label, mutate, code, path) => {
    const value = project() as MutableProject;
    mutate(value);
    const result = validateSiteProject(value, context);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics).toContainEqual(expect.objectContaining({ severity: "error", code, path }));
  });

  it("reports malformed JSON without throwing", () => {
    expect(parseSiteProjectJson("{", context)).toEqual({ ok: false, diagnostics: [{ severity: "error", code: "invalid-project", path: "$", message: "SiteProject JSON could not be parsed." }] });
  });

  it("keeps graph diagnostic paths aligned after an earlier malformed record", () => {
    const value = project();
    const malformed = { ...structuredClone(value.providers.mappings[0]!.records[0]!), extra: true };
    value.providers.mappings[0]!.records.unshift(malformed as unknown as typeof value.providers.mappings[0]["records"][number]);
    value.providers.mappings[0]!.records[1]!.document.composition.recordId = "missing";
    const result = validateSiteProject(value, context);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "dangling-mapping-reference",
      path: "$.providers.mappings[0].records[1].document.composition",
    }));
  });

  it("validates Composition binding ownership against a same-provider Global-template outlet", () => {
    const value = project();
    const consumer = structuredClone(value.providers.compositions[0]!.records[0]!);
    consumer.id = "consumer";
    consumer.document.id = "consumer";
    consumer.document.binding = { sourceRecordId: "landing", outletId: "main" };
    value.providers.compositions[0]!.records.push(consumer);
    const result = validateSiteProject(value, context);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "invalid-composition-binding",
      path: "$.providers.compositions[0].records[1].document.binding",
    }));
  });

  it("enforces provider-scoped max-one cardinality for every Single Content model", () => {
    const value = project();
    const provider = value.providers.content[0]!;
    provider.models[0]!.document.kind = "single";
    provider.entries.push({ ...structuredClone(provider.entries[0]!), id: "second" });
    const result = validateSiteProject(value, context);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "single-content-cardinality",
      path: "$.providers.content[0].entries[1].modelId",
    }));
  });
});

describe("in-memory SiteProject adapters", () => {
  it("exposes immutable provider-qualified stores, catalogs, and the active Sitemap", () => {
    const source = project();
    const adapters = createInMemorySiteProjectAdapters(source);
    source.providers.compositions[0]!.records[0]!.document.name = "mutated outside";
    expect(adapters.compositions.catalog.resolve({ providerId: "files", recordId: "landing" })?.document.name).toBe("Landing");
    expect(adapters.compositions.catalog.resolve({ providerId: "files", recordId: "landing" })).toBeDefined();
    expect(adapters.content.catalog.resolveModel({ providerId: "content-filesystem", recordId: "articles" })?.id).toBe("articles");
    expect(adapters.content.catalog.listEntries({ providerId: "content-filesystem", recordId: "articles" })).toHaveLength(1);
    expect(adapters.mappings.catalog.resolve({ providerId: "mapping-filesystem", recordId: "article-page" })?.id).toBe("article-page");
    expect(adapters.activeSitemap.id).toBe("main");
    expect(Object.isFrozen(adapters.project)).toBe(true);
    expect("set" in adapters.compositions.stores).toBe(false);
  });
});
