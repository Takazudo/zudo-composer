// What each page says about itself in search results and shared links. The text
// is Content; this file only names the fields that hold it. The editor's
// configuration and the page renderer both read it.
import type { PageMetadataBinding, SiteHead } from "zudo-composer/config";

export const site: SiteHead = {
  name: "Sample Studio",
  origin: "https://zc-demo-sample.zudolab.dev",
  locale: "en_US",
  tagline: "Websites, tools and content for small teams",
  // studio-workbench.webp, which the homepage shows.
  image: "/uploaded-assets/sha256-af74def4ba9314c9c8c8e71dd8a46a68b3efe38d5a2ad50dd6f9fa336427a0be.webp",
};

const source = { sitemapProviderId: "sitemap-filesystem", sitemapId: "sample-studio-sitemap", providerId: "content-filesystem" };
const suffix = " — Sample Studio";

const pageCopy = {
  ...source,
  modelId: "page-copy",
  title: "page-title-field",
  description: "page-description-field",
  keywords: "page-keywords-field",
  ogTitle: "page-social-title-field",
  ogDescription: "page-social-description-field",
  ogImage: "page-social-image-field",
};

export const pageMetadata: PageMetadataBinding[] = [
  { ...pageCopy, pageId: "home-node", recordId: "page-home", templateId: "homepage", templateName: "Homepage" },
  { ...pageCopy, pageId: "about-node", recordId: "page-about", templateId: "page", templateName: "Standard page", suffix },
  { ...pageCopy, pageId: "services-node", recordId: "page-services", templateId: "page", templateName: "Standard page", suffix },
  { ...pageCopy, pageId: "journal-node", recordId: "page-journal", templateId: "page", templateName: "Standard page", suffix },
  {
    ...source,
    pageId: "journal-entry-node",
    templateId: "journal-article",
    templateName: "Journal article",
    suffix,
    modelId: "journal-articles",
    title: "article-heading-field",
    description: "article-intro-field",
    keywords: "article-keywords-field",
    ogTitle: "article-social-title-field",
    ogDescription: "article-social-description-field",
    ogImage: "article-social-image-field",
  },
];
