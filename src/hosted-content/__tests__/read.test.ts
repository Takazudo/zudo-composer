// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createPublishedContentClient, createPublishedContentReader, managedAssets, respondPublishedContent, PUBLISHED_CONTENT_PREFIX } from "../read";
import { createHostedContentConformanceSeed, hostedConformanceDigest } from "../testing";
import type { HostedAsset, HostedHead, HostedProvider, JsonValue } from "../types";

const timestamp = "2026-01-01T00:00:00.000Z";
const image: HostedAsset = { providerId: "asset-files", assetId: "hero", versionId: "v2", checksum: "sha256:aa", url: "https://cdn.example/hero-v2.webp", label: "Hero" };
const unused: HostedAsset = { providerId: "asset-files", assetId: "spare", versionId: "v1", checksum: "sha256:bb", url: "https://cdn.example/spare.webp", label: "Spare" };

function headWithAssets(): HostedHead {
  const seed = createHostedContentConformanceSeed();
  const providers = structuredClone(seed.baselineProviders);
  const content = providers[0]!;
  content.models.push({ id: "page", createdAt: timestamp, updatedAt: timestamp, document: { schemaVersion: 1, id: "page", name: "Page", description: "", kind: "collection",
    fields: [{ id: "title", key: "title", label: "Title", required: true, kind: "text" }, { id: "og", key: "og", label: "Share image", required: false, kind: "asset-use", use: "image" }] } });
  const og = { kind: "image", asset: { providerId: "asset-files", assetId: "hero" }, alt: "", decorative: true, caption: "" } as unknown as JsonValue;
  content.entries.push(
    { schemaVersion: 1, id: "home", modelId: "page", createdAt: timestamp, updatedAt: timestamp, generation: 1, lifecycle: "published", values: { title: "Home", og } },
    { schemaVersion: 1, id: "draft-page", modelId: "page", createdAt: timestamp, updatedAt: timestamp, generation: 1, lifecycle: "draft", values: { title: "Hidden", og: { ...(og as object), asset: { providerId: "asset-files", assetId: "unapproved" } } as unknown as JsonValue } },
  );
  return { version: "1", state: { ...seed.state, providers: structuredClone(providers) }, baselineProviders: providers, activePublicationId: null };
}

function reader(head = headWithAssets(), assets: HostedAsset[] = [image, unused]) {
  let current = head;
  const api = createPublishedContentReader({
    siteId: "site", head: async () => current, assets, digest: hostedConformanceDigest,
    project: (providers: HostedProvider[], used) => ({ titles: providers[0]!.entries.map(entry => entry.values.title ?? entry.values.question ?? null), images: used.map(asset => asset.url) }) as JsonValue,
    routes: () => [{ routeId: "home", path: "/", entries: ["home"] }],
  });
  return { api, set(next: HostedHead) { current = next; } };
}
const get = (path: string, ifNoneMatch?: string) => { const url = new URL(`http://x${PUBLISHED_CONTENT_PREFIX}${path}`); return { method: "GET", path: url.pathname, searchParams: url.searchParams, ifNoneMatch }; };

describe("published Content read API", () => {
  it("serves published Entries only, with managed assets limited to approved versions in use", async () => {
    const { api } = reader();
    const site = await api.handle(get("/site"));
    expect(site.status).toBe(200);
    expect(site.body).toMatchObject({ siteId: "site", baseline: { gitSha: "0".repeat(40) }, renderData: { titles: ["日本語の講座", "初回の質問", "Home"], images: [image.url] } });
    const assets = await api.handle(get("/assets"));
    expect(assets.body).toMatchObject({ items: [{ ...image, uses: [{ entry: { providerId: "content", modelId: "page", recordId: "home" }, fieldId: "og", path: ["og"], use: "image" }] }] });
    expect((await api.handle(get("/entries?providerId=content&modelId=page"))).body).toMatchObject({ items: [{ entry: { recordId: "home" } }] });
    expect((await api.handle(get("/entries/content/page/draft-page"))).status).toBe(404);
    expect((await api.handle(get("/entries?providerId=&modelId=page"))).status).toBe(400);
    expect((await api.handle({ ...get("/site"), method: "POST" })).status).toBe(405);
  });

  it("answers 304 for a matching ETag, and the ETag follows approved asset versions", async () => {
    const first = await reader().api.handle(get("/site"));
    expect((await reader().api.handle(get("/site", first.etag))).status).toBe(304);
    const reapproved = await reader(headWithAssets(), [{ ...image, versionId: "v3", checksum: "sha256:cc" }]).api.handle(get("/site"));
    expect(reapproved.etag).not.toBe(first.etag);
  });

  it("refuses published Content that uses an asset without one approved version", async () => {
    const result = await reader(headWithAssets(), [unused]).api.handle(get("/assets"));
    expect(result).toMatchObject({ status: 503, body: { code: "configuration-required" } });
    expect(() => managedAssets([], [image, { ...image, versionId: "v9" }])).toThrow(/more than one approved version/);
    const exact = { ...image, versionId: "a".repeat(64) }, pinned = headWithAssets();
    const og = pinned.baselineProviders[0]!.entries.find(entry => entry.id === "home")!.values.og as { asset: { versionId?: string } };
    og.asset.versionId = "b".repeat(64);
    expect(await reader(pinned, [exact]).api.handle(get("/assets"))).toMatchObject({ status: 503, body: { message: expect.stringMatching(/not the approved a{64}/) } });
    og.asset.versionId = exact.versionId;
    expect((await reader(pinned, [exact]).api.handle(get("/assets"))).body).toMatchObject({ items: [{ versionId: exact.versionId }] });
  });

  it("pins one baseline per build through the client", async () => {
    const host = reader();
    const fetcher = async (input: RequestInfo | URL) => respondPublishedContent(host.api, new Request(String(input)));
    const client = createPublishedContentClient({ baseUrl: "https://content.example/", fetch: fetcher as typeof fetch });
    expect((await client.assets()).items.map(asset => asset.versionId)).toEqual(["v2"]);
    expect((await client.entry({ providerId: "content", modelId: "page", recordId: "home" })).values.title).toBe("Home");
    const moved = headWithAssets();
    moved.state.baseline = { gitSha: "1".repeat(40), contentDigest: "content-1" };
    host.set(moved);
    await expect(client.site()).rejects.toMatchObject({ code: "baseline-conflict" });
    const pinned = createPublishedContentClient({ baseUrl: "https://content.example", fetch: fetcher as typeof fetch, expect: { baseline: { gitSha: "0".repeat(40), contentDigest: "content-0" } } });
    await expect(pinned.models()).rejects.toMatchObject({ code: "baseline-conflict" });
    expect(() => client.entries("bad/segment", "page")).toThrow(/Malformed segment/);
  });
});
