// What each page says about itself in search results and shared links. The text
// is Content; this file only names the fields that hold it. The editor's
// configuration and the page renderer both read it.
import type { PageMetadataBinding, SiteHead } from "zudo-composer/config";

export const site: SiteHead = {
  name: "Nightjar Supply",
  origin: "https://zc-demo-shop.zudolab.dev",
  locale: "en_US",
  tagline: "Objects for quiet work",
  // shop-hero.webp, which the site already shows.
  image: "/uploaded-assets/sha256-05094b48582f8594ffef2615e80092e8ac4803fadf62d6d8d71e41772c71060d.webp",
};

const source = { sitemapProviderId: "sitemap-filesystem", sitemapId: "nightjar-supply-sitemap", providerId: "content-filesystem" };
const suffix = " — Nightjar Supply";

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
  page("catalog", "page-catalog"),
  page("cart", "page-cart"),
  page("checkout", "page-checkout"),
  page("about", "page-about"),
  page("faq", "page-faq"),
  { ...sharing("categories"), pageId: "shelf", title: "categories-name", description: "categories-intro", templateId: "shelf", templateName: "Shelf", suffix },
  { ...sharing("products"), pageId: "product", title: "products-name", description: "products-subtitle", templateId: "product", templateName: "Product", suffix },
];
