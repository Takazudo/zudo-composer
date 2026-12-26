// What each page says about itself in search results and shared links. The text
// is Content; this file only names the fields that hold it. The editor's
// configuration and the page renderer both read it.
import type { PageMetadataBinding, SiteHead } from "zudo-composer/config";

export const site: SiteHead = {
  name: "Margin Notes",
  origin: "https://zc-demo-blog.zudolab.dev",
  locale: "en_US",
  tagline: "Essays on craft, attention and tools",
  // cover-notes-survive.webp, which the site already shows.
  image: "/uploaded-assets/sha256-8b051566309256370b0419417cf626f065ab657d456784119bd97af71e364d33.webp",
};

const source = { sitemapProviderId: "sitemap-filesystem", sitemapId: "margin-notes-sitemap", providerId: "content-filesystem" };
const suffix = " — Margin Notes";

const sharing = (modelId: string) => ({
  ...source,
  modelId,
  keywords: `${modelId}-keywords`,
  ogTitle: `${modelId}-social-title`,
  ogDescription: `${modelId}-social-description`,
  ogImage: `${modelId}-social-image`,
});

const page = (pageId: string, recordId: string): PageMetadataBinding => ({
  ...sharing("page-copy"), pageId, recordId, title: "page-copy-title", description: "page-copy-description", templateId: "page", templateName: "Standard page", suffix,
});

export const pageMetadata: PageMetadataBinding[] = [
  { ...page("home", "page-home"), templateId: "homepage", templateName: "Homepage", suffix: undefined },
  page("articles", "page-articles"),
  page("authors", "page-authors"),
  page("about", "page-about"),
  page("newsletter", "page-newsletter"),
  { ...sharing("articles"), pageId: "article", title: "articles-title", description: "articles-intro", templateId: "article", templateName: "Article", suffix },
  { ...sharing("tags"), pageId: "tag", title: "tags-name", description: "tags-description", templateId: "tag", templateName: "Tag", suffix },
  { ...sharing("authors"), pageId: "author", title: "authors-name", description: "authors-bio", templateId: "author", templateName: "Author", suffix },
];
