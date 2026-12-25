import { beforeEach, describe, expect, it } from "vitest";
import { applyPageHead, findPageMetadata, headMarkup, keywordList, resolvePageHead, titlePart, type PageMetadataBinding, type SiteHead } from "../page-head";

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

  it("leaves the social tags out where the template has no social fields", () => {
    const head = resolvePageHead({ fields: { title: "title" }, values: { title: "Terms" }, site, pathname: "/terms" });
    expect(headMarkup(head.tags)).toEqual(["<title>Terms</title>", '<link rel="canonical" href="https://example.com/terms">']);
  });

  it("writes text as text", () => {
    expect(headMarkup(resolve({ title: 'A & "B" <c>' }).tags)[0]).toBe("<title>A &amp; &quot;B&quot; &lt;c&gt; - Sample</title>");
  });
});

describe("applyPageHead", () => {
  beforeEach(() => { document.head.innerHTML = '<link rel="stylesheet" href="/a.css">'; });

  it("replaces what the previous page put in the head and nothing else", () => {
    applyPageHead(document, resolvePageHead({ fields, values: { title: "One", words: "a" }, site, pathname: "/one" }).tags);
    applyPageHead(document, resolvePageHead({ fields, values: { title: "Two" }, site, pathname: "/two" }).tags);
    expect(document.title).toBe("Two - Sample");
    expect(document.head.querySelector('meta[name="keywords"]')).toBeNull();
    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://example.com/two");
    expect(document.head.querySelector('link[rel="stylesheet"]')).not.toBeNull();
  });
});
