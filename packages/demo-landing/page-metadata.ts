// What each page says about itself in search results and shared links. The text
// is Content; this file only names the fields that hold it. The editor's
// configuration and the page renderer both read it.
import type { PageMetadataBinding, SiteHead } from "zudo-composer/config";

export const site: SiteHead = {
  name: "Orrery",
  origin: "https://zc-demo-landing.zudolab.dev",
  locale: "en_US",
  tagline: "One calendar for the whole team",
  // land-hero-app.webp, which the site already shows.
  image: "/uploaded-assets/sha256-c768e0e2a3fdac6b0cf4b4e748001788267ae5274268090e8857f7fe4ebae8e5.webp",
};

const source = { sitemapProviderId: "sitemap-filesystem", sitemapId: "demo-landing-sitemap", providerId: "content-filesystem" };
const suffix = " — Orrery";

const page = (pageId: string, recordId: string): PageMetadataBinding => ({
  ...source,
  pageId,
  modelId: "page-copy",
  recordId,
  title: "page-copy-title",
  description: "page-copy-description",
  keywords: "page-copy-keywords",
  ogTitle: "page-copy-social-title",
  ogDescription: "page-copy-social-description",
  ogImage: "page-copy-social-image",
  templateId: "page",
  templateName: "Standard page",
  suffix,
});

export const pageMetadata: PageMetadataBinding[] = [
  { ...page("home-node", "page-home"), templateId: "homepage", templateName: "Homepage", suffix: undefined },
  page("features-node", "page-features"),
  page("pricing-node", "page-pricing"),
  page("about-node", "page-about"),
  { ...page("privacy-node", "page-privacy"), templateId: "legal", templateName: "Legal page" },
  { ...page("terms-node", "page-terms"), templateId: "legal", templateName: "Legal page" },
];
