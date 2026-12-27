import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import type { ContentAssetCatalogItem } from "../../../../features/content/field-services";
import type { SiteProject } from "../../../../site-project/model/types";
import { brochurePack, brochureSite } from "../../../../test/brochure-site";
import { openStudio } from "../../../../test/open-studio";
import { cleanup, fireEvent, settle } from "../../../../test/render";
import { entryKey } from "../../entry-refs";
import { MetadataCards } from "../metadata-cards";
import { MetadataForm } from "../metadata-form";

const COPY = { providerId: "content-filesystem", modelId: "home-copy", recordId: "home-copy" };

/** The home page's own Entry also holds what search results show, with keywords as a list. */
function described(): { project: SiteProject; ids: Record<"title" | "closing" | "keywords", string> } {
  const project = structuredClone(brochureSite());
  const provider = project.providers.content[0]!;
  const { fields } = provider.models.find((model) => model.id === COPY.modelId)!.document;
  const idOf = (key: string) => fields.find((field) => field.key === key)!.id;
  (fields as unknown[]).push({ id: "home-keywords", key: "keywords", label: "Keywords", required: false, kind: "list", item: { kind: "text" } });
  const entry = provider.entries.find((candidate) => candidate.id === COPY.recordId)!;
  entry.values = { ...entry.values, "home-keywords": ["art", "school"] };
  return { project, ids: { title: idOf("title"), closing: idOf("closing"), keywords: "home-keywords" } };
}

async function open() {
  const { project, ids } = described();
  const sitemap = project.providers.sitemaps[0]!;
  const source = { sitemapProviderId: sitemap.id, sitemapId: sitemap.records[0]!.id, templateId: "page" };
  const courseName = project.providers.content[0]!.models.find((model) => model.id === "course")!.document.fields.find((field) => field.key === "name")!.id;
  const opened = await openStudio(project, {
    pack: createComposerComponentProvider(brochurePack),
    pageMetadata: [
      { ...source, pageId: "home", ...COPY, title: ids.title, keywords: ids.keywords },
      { ...source, pageId: "courses", providerId: COPY.providerId, modelId: "course", title: courseName },
    ],
    children: (studio) => <MetadataForm studio={studio} context={{ services: { references: () => [], assetAssets: async () => [] }, notify: studio.frame.notify }} />,
  });
  const { studio, view } = opened;
  const { drafts } = studio.site;
  const saved = project.providers.content[0]!.entries.find((entry) => entry.id === COPY.recordId)!.values;
  const type = (box: HTMLElement, text: string) => fireEvent.input(box, { target: { value: text } });
  return { studio, view, project, ids, saved, type, draft: () => drafts.get(entryKey(COPY)), box: (name: string) => view.getByRole("textbox", { name: new RegExp(`^${name}`) }) as HTMLInputElement };
}

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the metadata form", () => {
  it.each([undefined, "/site.jpg"])("matches the social preview and generated tags with site image %s", async (image) => {
    const { project, ids } = described();
    const provider = project.providers.content[0]!;
    const { fields } = provider.models.find((model) => model.id === COPY.modelId)!.document;
    (fields as unknown[]).push({ id: "photo", key: "photo", label: "Photo", kind: "asset-use", use: "image", required: false });
    const sitemap = project.providers.sitemaps[0]!;
    const site = { name: "Example", origin: "https://example.org", ...(image ? { image } : {}) };
    const file: ContentAssetCatalogItem = {
      providerId: "files", assetId: "page", label: "page.jpg", fileName: "page.jpg", mimeType: "image/jpeg", byteLength: 42,
      url: "/page.jpg", authoringUrl: "/page.jpg", createdAt: "2026-01-01T00:00:00.000Z", state: "active",
    };
    const { studio, view } = await openStudio(project, {
      pack: createComposerComponentProvider(brochurePack), site,
      pageMetadata: [{ ...COPY, sitemapProviderId: sitemap.id, sitemapId: sitemap.records[0]!.id, templateId: "page", pageId: "home", title: ids.title, description: ids.closing, ogImage: "photo" }],
      children: (studio) => {
        const context = { services: { references: () => [], assetAssets: async () => [file] }, notify: studio.frame.notify };
        return <div><MetadataForm studio={studio} context={context} /><MetadataCards studio={studio} context={context} /></div>;
      },
    });
    const html = view.getByLabelText("Generated HTML");
    const inherited = () => {
      expect(view.getByText(image ? "Default image" : "No image", { selector: ".cms-image-source" })).toBeInTheDocument();
      if (image) expect(html).toHaveTextContent("https://example.org/site.jpg");
      else expect(html).not.toHaveTextContent("og:image");
      expect(view.getByText(image ? "Uses the page title, description and site image." : "Uses the page title and description. No image.")).toBeVisible();
    };
    inherited();
    fireEvent.click(view.getByRole("button", { name: "Customize" }));
    await settle();
    const group = view.getByRole("group", { name: "Social image" });
    expect(group).toHaveTextContent(image ? "Site default" : "No image");
    const saved = provider.entries.find((entry) => entry.id === COPY.recordId)!.values;
    for (const assetId of ["page", "missing"]) {
      const photo = { kind: "image", asset: { providerId: "files", assetId }, alt: "", decorative: true, caption: "" };
      studio.site.drafts.edit(COPY, saved, { ...saved, photo });
      await settle();
      await vi.waitFor(() => expect(group).toHaveTextContent(assetId === "page" ? "page.jpg" : "This image is missing"));
      expect(view.getByText(assetId === "page" ? "Page image" : "Page image missing")).toBeVisible();
      if (assetId === "page") expect(html).toHaveTextContent("https://example.org/page.jpg");
      else if (image) expect(html).toHaveTextContent("https://example.org/site.jpg");
      else expect(html).not.toHaveTextContent("og:image");
    }
    fireEvent.click(view.getByRole("button", { name: "Use all defaults" }));
    await settle();
    inherited();
  });

  it("takes only the metadata back on Cancel, not what was typed into the entry itself", async () => {
    const { studio, view, ids, saved, type, draft, box } = await open();
    studio.site.drafts.edit(COPY, saved, { ...saved, [ids.closing]: "Typed in the entry" });
    await settle();
    const leave = vi.spyOn(studio, "setView");
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect([studio.dialog.value, leave.mock.calls]).toEqual([null, [["content"]]]);

    type(box("Title"), "Another title");
    await settle();
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    const question = studio.dialog.value;
    if (question?.kind !== "confirm") throw new Error("Expected a question.");
    expect(question.message).toBe("Your saved draft will not be affected. Other text you typed into this entry stays.");
    await question.run();
    expect(draft()!.values).toEqual({ ...saved, [ids.closing]: "Typed in the entry" });
  });

  it("puts the metadata of an entry nobody saved back to what it was when the form opened", async () => {
    const { studio, view, project, type, box } = await open();
    const { drafts } = studio.site;
    const course = project.providers.content[0]!.models.find((model) => model.id === "course")!;
    const field = (key: string) => course.document.fields.find((candidate) => candidate.key === key)!.id;
    const values = { [field("name")]: "Etching", [field("slug")]: "etching", [field("order")]: 4 };
    const ref = drafts.create(COPY.providerId, course.id, values);
    await studio.site.indexed();
    studio.openPage("/courses/etching", { view: "metadata" });
    await settle();
    type(box("Title"), "Etching for all");
    await settle();
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    const question = studio.dialog.value;
    if (question?.kind !== "confirm") throw new Error("Expected a question.");
    expect(question.message).toBe("The metadata goes back to what it was when you opened it.");
    await question.run();
    expect(drafts.get(entryKey(ref))).toMatchObject({ base: null, values });
  });

  it("never rewrites the keywords while they are typed", async () => {
    const { studio, ids, saved, type, draft, box } = await open();
    const keywords = box("Keywords");
    expect(keywords.value).toBe("art, school");
    const steps = ["art, schoo", "art, ", "art, p", "art, paint、", "art, paint、ink"];
    for (const text of steps) {
      type(keywords, text);
      await settle();
      expect(keywords.value).toBe(text);
    }
    expect(draft()!.values[ids.keywords]).toEqual(["art", "paint", "ink"]);
    fireEvent.blur(keywords);
    await settle();
    expect(keywords.value).toBe("art, paint, ink");
    studio.site.drafts.edit(COPY, saved, { ...saved, [ids.keywords]: ["from", "elsewhere"] });
    await settle();
    expect(keywords.value).toBe("from, elsewhere");
  });
});
