import { resolvePageMetadata } from "../metadata";
import { describe, expect, it } from "vitest";
import { hostDocumentTargets, renderHostDocument } from "../render";
import type { SiteCompiledRoute } from "../../../src/site-project/compiler/types";
const node = (id: string) => ({ id, componentId: "test.text", componentVersion: 1, props: { text: "Hello" }, slots: {} });
const route = { pathname: "/lessons/", source: { kind: "composition", ref: { providerId: "files", recordId: "lessons" } }, composition: { local: { providerId: "files", recordId: "lessons" }, document: { root: [{ ...node("section"), slots: { main: [node("course-price")] } }] } }, materializationSources: [{ renderedNodeId: "course-price", providerId: "files", recordId: "consultation", nodeId: "price", attachmentId: "course", entries: [{ providerId: "content-filesystem", modelId: "course", recordId: "consultation" }] }] } as unknown as SiteCompiledRoute;
const identity = { workspaceId: "pinsel", revision: "a".repeat(64), pathname: "/lessons/", packId: "pinsel", packVersion: "1", rendererId: "pinsel-zfb", rendererVersion: "1", rendererDigest: "b".repeat(64) };
describe("host document renderer", () => {
  it("retains mapped ownership and slot hierarchy without feeding a component into zudo-react", async () => {
    const result = await renderHostDocument({ renderDocument: ({ route: value, targets }) => { expect(value).toEqual(route); expect(targets[1]).toMatchObject({ recordId: "consultation", nodeId: "price", parentRenderedNodeId: "section", slotId: "main", entries: [{ modelId: "course" }] }); return '<html><body><main data-composer-target="course-price">actual host output</main></body></html>'; } }, route, identity);
    expect(result.html).toBe('<html><body><main data-composer-target="course-price">actual host output</main></body></html>'); expect(result.identity).toEqual(identity);
  });
  it("rejects mismatched routes, incomplete documents and ambiguous rendered identities", async () => {
    await expect(renderHostDocument({ renderDocument: () => "" }, route, { ...identity, pathname: "/" })).rejects.toThrow("route identity");
    await expect(renderHostDocument({ renderDocument: () => "<main>Lessons</main>" }, route, identity)).rejects.toThrow("complete HTML document");
    expect(() => hostDocumentTargets({ ...route, composition: { ...route.composition, document: { ...route.composition.document, root: [node("duplicate"), node("duplicate")] } } })).toThrow("Ambiguous");
  });
  it("qualifies repeated node IDs across a linked template and local composition", async () => {
    const linked = { ...route, composition: { ...route.composition, document: { ...route.composition.document, root: [node("same")] }, linkedSource: { ref: { providerId: "files", recordId: "template" }, document: { ...route.composition.document, root: [node("same")] }, outlet: { id: "main", label: "Main", target: { parentId: "same", slotId: "main" } } } } };
    const targets = hostDocumentTargets(linked);
    expect(targets.find(target => target.renderedNodeId === "host-local-same")).toMatchObject({ parentRenderedNodeId: "host-source-same", slotId: "main", providerId: "files", recordId: "lessons", nodeId: "same" });
    expect(targets.map(value => [value.renderedNodeId, value.recordId, value.nodeId])).toEqual([["host-source-same", "template", "same"], ["host-local-same", "lessons", "same"]]);
    expect(linked.composition.document.root[0]!.id).toBe("same");
  });
});

it("gives the host renderer a copy of the project that it may change", async () => {
  const pages = Object.freeze(["b", "a"]);
  const preview = await renderHostDocument({ renderDocument: ({ project }) =>
    `<body>${(project as unknown as { pages: string[] }).pages.sort().join()}</body>` }, route, identity, Object.freeze({ pages }) as never);
  expect(preview.html).toContain("a,b");
  expect(pages).toEqual(["b", "a"]);
});

it("passes only the selected capture pin to a social-image renderer", async () => {
  const versionId = "b".repeat(64);
  const ref = { providerId: "asset-files", assetId: "cover", versionId };
  const pin = { ...ref, checksum: versionId, byteLength: 42, mimeType: "image/png" as const,
    url: "/uploaded-assets/sha256-" + versionId + ".png" };
  const locked = { ...pin, fileName: "private.png", headVersionId: "c".repeat(64), metadataRevision: 4 };
  const preview = await renderHostDocument({ renderDocument: ({ assetPins }) => {
    expect(assetPins).toEqual([pin]);
    const result = resolvePageMetadata({ title: { fieldId: "title" }, social: { image: "cover" } },
      { values: { title: "Studio", cover: ref } }, { origin: "https://studio.example", images: assetPins! });
    return "<html><head>" + result!.tags.join("") + "</head><body></body></html>";
  } }, route, identity, undefined, [locked]);
  expect(preview.html).toContain('property="og:image" content="https://studio.example' + pin.url + '"');
  expect(preview.html).not.toContain("private.png");
  expect(preview).not.toHaveProperty("assetPins");
  const renderer = { renderDocument: () => "<body></body>" };
  for (const pins of [[pin, pin], [{ ...pin, url: "/different.png" }]]) {
    await expect(renderHostDocument(renderer, route, identity, undefined, pins)).rejects.toThrow("Invalid renderer asset pins");
  }
});
