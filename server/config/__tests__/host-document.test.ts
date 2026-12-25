import { checkRenderCapability } from "../define.mjs";
import { describe, expect, it } from "vitest";
import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { composer } from "../config";
import { validateHostComponentPresentation } from "../host-document";

describe("host document and authority configuration", () => {
  it("keeps the Content-AI provider on source hosts and out of browser settings", () => {
    const host = { pack: "host/pack", assistant: { provider: "fake", name: "Content AI", permission: "propose" } } as const;
    const source = composer({ ...host, authoringAuthority: "source" });
    expect(source.assistant).toMatchObject(host.assistant);
    expect(source.settings).not.toHaveProperty("assistant");
    expect(() => composer({ ...host, authoringAuthority: "source", assistant: { provider: "unknown" } } as never)).toThrow();
  });
  it("preserves explicit host declarations outside browser settings", () => {
    const hostDocument = { module: "host/document", rendererId: "host", rendererVersion: "1", jsxImportSource: "@host/framework/jsx" };
    const config = composer({ pack: "host/pack", hostDocument, authoringAuthority: "source" });
    expect(config.hostDocument).toEqual(hostDocument);
    expect(config).not.toHaveProperty("authoringAuthority");
    expect(config.settings).not.toHaveProperty("hostDocument");
    expect(config.settings).not.toHaveProperty("authoringAuthority");
  });
  it.each(["./renderer", "/renderer", "host/src/renderer", "https://example.org/renderer"])("rejects nonpublic renderer specifier %s", (module) => {
    expect(() => composer({ pack: "host/pack", hostDocument: { module, rendererId: "host", rendererVersion: "1" } })).toThrow();
  });
  it.each(["./runtime", "/runtime", "https://example.org/runtime", "runtime "])("rejects unsafe JSX runtime %s", jsxImportSource => {
    expect(() => composer({ pack: "host/pack", hostDocument: { module: "host/document", rendererId: "host", rendererVersion: "1", jsxImportSource } })).toThrow();
  });
  it("names the fix for a stale workspace authority key", () => {
    expect(() => composer({ pack: "host/pack", authoringAuthority: "workspace" } as never)).toThrow(/`authoringAuthority: "workspace"` was removed.*Delete the key/);
  });
  it("rejects unknown authority and renderer fields", () => {
    expect(() => composer({ pack: "host/pack", authoringAuthority: "generated" } as never)).toThrow();
    expect(() => composer({ pack: "host/pack", hostDocument: { module: "host/document", rendererId: "host", rendererVersion: "1", command: "run" } } as never)).toThrow();
  });
  it.each([".", "..", "../private", "/public", "public/../private", "public\\assets"])("rejects unsafe public directory %s", (publicDir) => {
    expect(() => composer({ pack: "host/pack", hostDocument: { module: "host/document", rendererId: "host", rendererVersion: "1", publicDir } })).toThrow();
  });
});

it("accepts explicit presentation hints and rejects executable or mistyped hints", () => {
  const hostDocument = { module: "host/document", rendererId: "host", rendererVersion: "1", componentPresentation: { section: { name: "Section title", labelProp: "title", heading: true }, group: { transparent: true }, prices: { place: "Prices", propPlaces: { note: "Under the prices" } } } };
  expect(composer({ pack: "host/pack", hostDocument }).hostDocument).toEqual(hostDocument);
  for (const componentPresentation of [[], { section: { labelProp: "" } }, { section: { transparent: "yes" } }, { section: { name: "" } }, { section: { labelProp: "title", heading: "yes" } }, { section: { label: () => "Title" } }, { prices: { place: " " } }, { prices: { propPlaces: "note" } }, { prices: { propPlaces: { note: "" } } }]) expect(() => composer({ pack: "host/pack", hostDocument: { ...hostDocument, componentPresentation } } as never)).toThrow();
});

it("names components and fields the pack declares, and nothing else", () => {
  interface Prices { note: string; count: number }
  const { manifest } = defineComponentPack({ packId: "studio", packVersion: "1.0.0", components: [defineComponent<Prices>()((props: Prices): null => { void props; return null; }, {
    schemaVersion: 1, id: "prices", title: "Prices", category: "Studio", description: "", source: { module: "studio/components", exportKind: "named", exportName: "Prices" }, defaults: { note: "", count: 0 },
    fields: [{ prop: "note", label: "Note", schema: { type: "string" }, editor: { kind: "text" } }, { prop: "count", label: "Count", schema: { type: "number" }, editor: { kind: "number" } }],
  })] });
  const check = (presentation: Parameters<typeof validateHostComponentPresentation>[0]) => () => validateHostComponentPresentation(presentation, manifest);
  expect(check({ prices: { place: "{section} prices", labelProp: "note", heading: true, propPlaces: { note: "Small print", count: "Places left" } } })).not.toThrow();
  expect(check({ price: { name: "Price" } })).toThrow(/Unknown host authoring component: price/);
  expect(check({ prices: { labelProp: "count" } })).toThrow(/prices\.count must name a declared textual field/);
  expect(check({ prices: { propPlaces: { notes: "Small print" } } })).toThrow(/prices\.notes must name a declared field/);
  expect(check({ prices: { heading: true } })).toThrow(/prices needs a labelProp/);
});

describe("declared page metadata", () => {
  const renderer = { module: "studio/document", rendererId: "studio", rendererVersion: "1" };
  const row = { sitemapProviderId: "maps", sitemapId: "main", pageId: "about", templateId: "page", providerId: "content", modelId: "copy", recordId: "about-copy", title: "title" };
  const parse = (declared: object) => composer({ pack: "studio/pack", hostDocument: { ...renderer, ...declared } } as never).hostDocument;

  it("keeps the lists an author should see first on a page, and the order of all types", () => {
    const declared = { listOrder: { about: ["people", "dates"] }, typeOrder: ["copy", "people"] };
    expect(parse(declared)).toEqual({ ...renderer, ...declared });
  });

  it("keeps the site, the pages and the fields that name an Entry", () => {
    const declared = {
      site: { name: "Studio", origin: "https://example.com", locale: "en_US", tagline: "Clear ideas", image: "/uploaded-assets/share.webp", trailingSlash: true },
      pageMetadata: [{ ...row, templateName: "Standard page", suffix: " | Studio", description: "text", ogImage: "image" }, { ...row, pageId: "article", recordId: undefined }],
      entryPresentation: { copy: { title: "title", subtitle: "text" } },
    };
    const parsed = parse(declared);
    expect(parsed).toEqual({ ...renderer, ...declared });
    expect(parsed!.pageMetadata![1]).not.toHaveProperty("recordId");
  });

  it.each([
    [{ site: { origin: "https://example.com" } }, /site\.name/],
    [{ site: { name: "Studio", origin: "http://example.com" } }, /site\.origin must be an HTTPS origin/],
    [{ site: { name: "Studio", origin: "https://example.com/" } }, /site\.origin must be an HTTPS origin/],
    [{ site: { name: "Studio", image: "https://example.com/share.png" } }, /site\.image/],
    [{ site: { name: "Studio", image: "//example.com/share.png" } }, /site\.image/],
    [{ site: { name: "Studio", theme: "dark" } }, /site\.theme is not supported/],
    [{ site: { name: "Studio", trailingSlash: "yes" } }, /site\.trailingSlash must be a boolean/],
    [{ pageMetadata: row }, /must be a list/],
    [{ pageMetadata: [{ ...row, title: undefined }] }, /pageMetadata\[0\]\.title/],
    [{ pageMetadata: [{ ...row, description: " text" }] }, /pageMetadata\[0\]\.description must be a nonempty unpadded string/],
    [{ pageMetadata: [{ ...row, robots: "noindex" }] }, /pageMetadata\[0\]\.robots is not supported/],
    [{ pageMetadata: [{ ...row, description: "title" }] }, /names one Content field twice/],
    [{ pageMetadata: [row, { ...row, templateId: "other" }] }, /pageMetadata\[1\] declares page "about" again/],
    [{ entryPresentation: { copy: { label: "title" } } }, /entryPresentation\.copy\.label is not supported/],
    [{ listOrder: ["people"] }, /listOrder must be a plain record/],
    [{ listOrder: { about: [] } }, /listOrder\.about must list each Content type id once/],
    [{ listOrder: { about: ["people", "people"] } }, /listOrder\.about must list each Content type id once/],
    [{ typeOrder: "people" }, /typeOrder must list each Content type id once/],
    [{ typeOrder: ["people", "people"] }, /typeOrder must list each Content type id once/],
  ])("rejects %j", (declared, message) => {
    expect(() => parse(declared)).toThrow(message);
  });
});

describe("declared renderer capabilities", () => {
  const renderer = { module: "studio/document", rendererId: "studio", rendererVersion: "1" };
  const capabilities = { version: 1, preview: "overlay", occurrences: true, metadata: false } as const;
  it("retains a detached declaration outside browser settings", () => {
    const hostDocument = { ...renderer, capabilities: { ...capabilities } };
    const resolved = composer({ pack: "studio/pack", hostDocument });
    expect(resolved.hostDocument?.capabilities).toEqual(capabilities);
    expect(resolved.hostDocument?.capabilities).not.toBe(hostDocument.capabilities);
    expect(resolved.settings).not.toHaveProperty("capabilities");
    expect(composer({ pack: "studio/pack", hostDocument: renderer }).hostDocument).toEqual(renderer);
  });
  it.each([null, [], false, {}, { version: 1 }, { ...capabilities, version: 2 },
    { ...capabilities, preview: "mock" }, { ...capabilities, occurrences: "false" },
    { ...capabilities, metadata: 1 }, { ...capabilities, publish: true },
  ])("rejects malformed or unsupported declarations (%j)", value => {
    expect(() => composer({ pack: "studio/pack", hostDocument: { ...renderer, capabilities: value } } as never)).toThrow(/capabilities/);
  });
});

it("distinguishes absent renderers, legacy adapters and unsupported operations", () => {
  const renderer = { module: "studio/document", rendererId: "studio", rendererVersion: "1" };
  const host = { ...renderer, capabilities: { version: 1, preview: "saved", occurrences: true, metadata: false } } as const;
  expect(checkRenderCapability(undefined, "metadata")).toEqual({ status: "unavailable", reason: "missing-renderer" });
  expect(checkRenderCapability(renderer, "overlay")).toEqual({ status: "unavailable", reason: "undeclared" });
  expect(checkRenderCapability(host, "overlay")).toEqual({ status: "unavailable", reason: "unsupported-capability" });
  expect(checkRenderCapability(host, "occurrences")).toEqual({ status: "declared" });
  expect(checkRenderCapability(host, "metadata").status).toBe("unavailable");
  expect(checkRenderCapability({ ...renderer, capabilities: { version: 9 } } as never, "metadata"))
    .toEqual({ status: "unavailable", reason: "unsupported-version" });
});
