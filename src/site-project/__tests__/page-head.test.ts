import { beforeAll, describe, expect, it } from "vitest";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { loadSampleSiteProjectWithAssetLock } from "../../test/sample-asset-lock";
import type { SiteCompiledRoute } from "../compiler";
import type { SiteProject } from "../model/types";
import { compiledPageHeads, findPageMetadata, headMarkup, keywordList, pageMetadataProblems, pinnedImageUrl, resolvePageHead, titlePart, visitorPath, type PageMetadataBinding, type SiteHead } from "../page-head";

const site: SiteHead = { name: "Sample", origin: "https://example.com", locale: "en_US", image: "/uploaded-assets/card.webp" };
const fields = { suffix: " - Sample", title: "title", description: "text", keywords: "words", ogTitle: "social-title", ogDescription: "social-text", ogImage: "social-image" };

describe("titlePart", () => {
  it("drops the ending of the template however often it was typed", () => {
    expect(titlePart("About - Sample", " - Sample")).toBe("About");
    expect(titlePart("About - Sample - Sample ", " - Sample")).toBe("About");
    expect(titlePart(" - Sample", " - Sample")).toBe("");
    expect(titlePart("About", "")).toBe("About");
  });
});

describe("keywordList", () => {
  it("splits on the separators authors type in either language and counts a word once", () => {
    expect(keywordList("web, design、web，日本語, ,")).toEqual(["web", "design", "日本語"]);
    expect(keywordList(["web", "design, print"])).toEqual(["web", "design", "print"]);
    expect(keywordList(undefined)).toEqual([]);
  });
});

describe("visitorPath", () => {
  it("ends the address of a page with a slash where the site does, never that of a file", () => {
    const paths = ["/", "/about", "/notes/paper/", "/404.html", "/feed.xml", "/notes/release-2.0", "/notes/node.js"];
    expect(paths.map((path) => visitorPath(path, { trailingSlash: true }))).toEqual(["/", "/about/", "/notes/paper/", "/404.html", "/feed.xml", "/notes/release-2.0/", "/notes/node.js/"]);
    expect(paths.map((path) => visitorPath(path, {}))).toEqual(paths);
    expect(paths.map((path) => visitorPath(path))).toEqual(paths);
  });
});

describe("findPageMetadata", () => {
  const page = { sitemapProviderId: "maps", sitemapId: "main", pageId: "about" };
  const row: PageMetadataBinding = { ...page, templateId: "page", providerId: "content", modelId: "copy", recordId: "about-copy", title: "title" };
  const article = { providerId: "content", modelId: "article", recordId: "first" };

  it("finds the declaration of a page", () => {
    expect(findPageMetadata([row, { ...row, pageId: "home" }], page)).toEqual(row);
    expect(findPageMetadata([row], { ...page, sitemapId: "other" })).toBeUndefined();
  });

  it("describes each generated page by its own Entry", () => {
    const every: PageMetadataBinding = { ...page, templateId: "article", providerId: "content", modelId: "article", title: "title" };
    expect(findPageMetadata([every], page, article)?.recordId).toBe("first");
    expect(findPageMetadata([{ ...every, recordId: "second" }], page, article)).toBeUndefined();
    expect(findPageMetadata([every], page)).toBeUndefined();
  });

  it("does not choose between two declarations of one page", () => {
    expect(findPageMetadata([row, { ...row, recordId: "other" }], page)).toBeUndefined();
  });
});

describe("resolvePageHead", () => {
  const resolve = (values: Record<string, string>, image?: string) => resolvePageHead({ fields, values, site, pathname: "/about", ...(image ? { image } : {}) });

  it("follows the page wherever no social text is written", () => {
    const head = resolve({ title: "About", text: "Who we are" });
    expect(head).toMatchObject({ title: "About - Sample", description: "Who we are", socialTitle: "About - Sample", socialDescription: "Who we are", url: "https://example.com/about" });
    expect(headMarkup(head.tags)).toEqual([
      "<title>About - Sample</title>",
      '<meta name="description" content="Who we are">',
      '<meta property="og:site_name" content="Sample">',
      '<meta property="og:type" content="website">',
      '<meta property="og:locale" content="en_US">',
      '<meta property="og:title" content="About - Sample">',
      '<meta property="og:description" content="Who we are">',
      '<meta property="og:image" content="https://example.com/uploaded-assets/card.webp">',
      '<meta property="og:url" content="https://example.com/about">',
      '<link rel="canonical" href="https://example.com/about">',
    ]);
  });

  it("prefers what the page says about itself", () => {
    const head = resolve({ title: "About", text: "Who we are", words: "web、design", "social-title": "Meet us", "social-text": " " }, "/uploaded-assets/own.webp");
    expect(head).toMatchObject({ keywords: ["web", "design"], socialTitle: "Meet us", socialDescription: "Who we are" });
    expect(headMarkup(head.tags)).toEqual(expect.arrayContaining(['<meta name="keywords" content="web, design">', '<meta property="og:image" content="https://example.com/uploaded-assets/own.webp">']));
  });

  it("has no title to show until one is written", () => {
    expect(resolve({ title: " - Sample" }).title).toBe("");
  });

  it("names no address while the site has none", () => {
    const head = resolvePageHead({ fields, values: { title: "About" }, site: { name: "Sample", image: "/card.webp" }, pathname: "/about" });
    expect(head.url).toBeUndefined();
    expect(headMarkup(head.tags).join("")).not.toMatch(/canonical|og:image|og:url/);
  });

  it("points search engines and shared links at the address visitors get", () => {
    const head = resolvePageHead({ fields, values: { title: "About" }, site: { ...site, trailingSlash: true }, pathname: "/about" });
    expect(head.url).toBe("https://example.com/about/");
    expect(headMarkup(head.tags)).toEqual(expect.arrayContaining(['<meta property="og:url" content="https://example.com/about/">', '<link rel="canonical" href="https://example.com/about/">']));
  });

  it("leaves the social tags out where the template has no social fields", () => {
    const head = resolvePageHead({ fields: { title: "title" }, values: { title: "Terms" }, site, pathname: "/terms" });
    expect(headMarkup(head.tags)).toEqual(["<title>Terms</title>", '<link rel="canonical" href="https://example.com/terms">']);
  });

  it("writes text as text", () => {
    expect(headMarkup(resolve({ title: 'A & "B" <c>' }).tags)[0]).toBe("<title>A &amp; &quot;B&quot; &lt;c&gt; - Sample</title>");
  });
});

describe("declarations of a site", () => {
  let project: SiteProject;
  beforeAll(async () => { ({ project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog)); });

  const source = { sitemapProviderId: "sitemap-filesystem", sitemapId: "sample-studio-sitemap", templateId: "page", providerId: "content-filesystem" };
  const about: PageMetadataBinding = { ...source, pageId: "about-node", modelId: "page-copy", recordId: "page-about", title: "page-title-field", ogImage: "page-social-image-field" };
  const article: PageMetadataBinding = { ...source, pageId: "journal-entry-node", modelId: "journal-articles", title: "article-heading-field", description: "article-intro-field", suffix: " — Sample" };

  it("accepts declarations the site can use", () => {
    expect(pageMetadataProblems(project, [about, article])).toEqual([]);
    expect(pageMetadataProblems(project)).toEqual([]);
  });

  it.each([
    [{ ...about, sitemapId: "other" }, /names the sitemap "other"/],
    [{ ...about, pageId: "contact-node" }, /names a page the sitemap does not have/],
    [{ ...about, modelId: "copy" }, /names the content type "copy", which does not exist/],
    [{ ...about, recordId: "page-contact" }, /names the entry "page-contact", which does not exist/],
    [{ ...about, recordId: undefined }, /names no entry/],
    [{ ...about, description: "page-summary-field" }, /fields that "Page copy" does not have: page-summary-field/],
  ])("explains why a page cannot use its declaration", (row, message) => {
    expect(pageMetadataProblems(project, [row]).join()).toMatch(message);
  });

  it("gives every compiled page the head its declaration describes", () => {
    const route = (pathname: string, id: string, recordId?: string) => ({
      pathname, sitemapNode: { id }, ...(recordId ? { selectedEntry: { providerId: "content-filesystem", modelId: "journal-articles", recordId } } : {}),
    }) as unknown as SiteCompiledRoute;
    const wall = "assets-23e178e6-6e99-4985-ace6-66b31fc5a2f6";
    const heads = compiledPageHeads(project, [route("/about", "about-node"), route("/services", "services-node"), route("/journal/first", "journal-entry-node", "article-first-question"), route("/journal/second", "journal-entry-node", "article-moving-parts")],
      { site, pageMetadata: [about, article] }, [{ providerId: "asset-files", assetId: wall, versionId: "1", url: "/uploaded-assets/wall.webp" }] as never);
    expect(Object.keys(heads)).toEqual(["/about", "/journal/first", "/journal/second"]);
    expect(heads["/about"]).toContainEqual({ tag: "meta", attribute: "property", key: "og:image", content: "https://example.com/uploaded-assets/wall.webp" });
    expect(heads["/journal/first"]![0]).toEqual({ tag: "title", text: "Start with the question — Sample" });
    expect(heads["/journal/second"]![0]).toEqual({ tag: "title", text: "Map the moving parts — Sample" });
  });
});

describe("pinnedImageUrl", () => {
  const pin = { providerId: "files", assetId: "one", versionId: "a", url: "/one-a.webp" };
  const use = (asset: object) => ({ kind: "image", asset, alt: "", decorative: true, caption: "" }) as never;

  it("finds the one version a value can mean", () => {
    const url = pinnedImageUrl([pin, { ...pin, assetId: "two", url: "/two-a.webp" }, { ...pin, assetId: "two", versionId: "b", url: "/two-b.webp" }]);
    expect(url(use({ providerId: "files", assetId: "one" }))).toBe("/one-a.webp");
    expect(url(use({ providerId: "files", assetId: "two", versionId: "b" }))).toBe("/two-b.webp");
    expect(url(use({ providerId: "files", assetId: "two" }))).toBeUndefined();
    expect(url(use({ providerId: "files", assetId: "three" }))).toBeUndefined();
    expect(url("one")).toBeUndefined();
    expect(url(undefined)).toBeUndefined();
    const head = pinnedImageUrl([{ ...pin, headVersionId: "b" }, { ...pin, versionId: "b", url: "/one-b.webp", headVersionId: "b" }]);
    expect(head(use({ providerId: "files", assetId: "one" }))).toBe("/one-b.webp");
    expect(head(use({ providerId: "files", assetId: "one", versionId: "a" }))).toBe("/one-a.webp");
  });
});
