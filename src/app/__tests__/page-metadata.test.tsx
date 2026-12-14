import { signal } from "@takazudo/zfb/zudo-react";
import { expect, it } from "vitest";
import { render } from "../../test/render";
import { createEmptySiteProject } from "../empty-site-project";
import { pageMetadata, PageSections, readMetadataHead, socialImagePath } from "../page-metadata";
import { parseIntent } from "../route-intents";

it("omits the Metadata tab without a declaration", () => {
  const view = render(<PageSections tags={signal("")} inputs={null}><p>Page fields</p></PageSections>);
  expect(view.queryByRole("tab", { name: "Metadata" })).toBeNull();
  expect(view.getByText("Page fields")).toBeVisible();
});

it("requires the exact owner and unique declared fields", () => {
  const project = createEmptySiteProject("Studio");
  const content = project.providers.content[0]!;
  const stamp = { createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  const modelId = "copy";
  const page = { sitemapProviderId: "sitemap-filesystem", sitemapId: "main", pageId: "welcome" };
  const rule = { ...page, providerId: content.id, modelId, recordId: "intro", templateId: "standard", title: "heading", suffix: " | Studio" };
  content.models.push({ ...stamp, id: modelId, document: {
    schemaVersion: 1, id: modelId, name: "Copy", description: "", kind: "single",
    fields: [{ id: "heading", key: "heading", label: "Heading", kind: "text", required: true }],
  } });
  const preview = { providerId: content.id, entry: { ...stamp, id: "intro", modelId, generation: 1, schemaVersion: 1 as const,
    lifecycle: "draft" as const, values: { heading: "Welcome" } } };
  const fields = pageMetadata(project, page, preview, [rule]);
  expect(fields).toMatchObject([{ display: "Welcome", suffix: " | Studio" }]);
  expect(parseIntent(fields![0]!.href)).toMatchObject({ intent: { providerId: content.id, modelId, entryId: "intro", fieldId: "heading" } });
  for (const declarations of [[], [rule, rule], [{ ...rule, description: "heading" }], [{ ...rule, recordId: "other" }],
    [{ ...rule, sitemapId: "other" }], [{ ...rule, title: "missing" }]]) {
    expect(pageMetadata(project, page, preview, declarations)).toBeNull();
  }
});

it("reads saved search and social values independently without loading an image", () => {
  const head = document.createElement("head");
  head.innerHTML = '<title>A &amp; B</title><meta name="description" content="Copy"><meta property="og:title" content="Share"><meta property="og:image" content="/pinned.png">';
  expect(readMetadataHead(head)).toEqual({
    title: "A & B", description: "Copy", socialTitle: "Share", socialDescription: "Copy", image: "/pinned.png",
  });
});

it("projects a recognized immutable image onto the local byte route only", () => {
  const path = "/uploaded-assets/sha256-" + "a".repeat(64) + ".png";
  expect(socialImagePath("https://studio.example" + path)).toBe(path);
  for (const value of ["https://studio.example/default.png", "data:image/png,abc", "https://studio.example" + path + "?token=1",
    "https://studio.example" + path.replace(".png", ".pdf"), "//studio.example" + path]) expect(socialImagePath(value)).toBeNull();
});

it("permits only an exact host-declared public raster in addition to catalog bytes", () => {
  const allowed = "https://studio.example/media/header.png";
  expect(socialImagePath(allowed, allowed)).toBe("/media/header.png");
  expect(socialImagePath(allowed, "https://other.example/media/header.png")).toBeNull();
  for (const value of [allowed + "?token=x", allowed + "#x", allowed + ".svg", allowed.replace("media", ".."),
    allowed.replace("media", "@fs"), allowed.replace("media", "uploaded-assets"), allowed.replace("https:", "http:")]) {
    expect(socialImagePath(value, value)).toBeNull();
  }
});
