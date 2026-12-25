// What a page tells search engines and the sites that link to it. The editor's
// cards, the page it draws and a site's own documents all read it here, so they
// cannot disagree.

import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRef } from "../content/model";

/** Which Content fields hold each part of a page's metadata. */
export interface PageMetadataFields {
  /** What the page template puts behind every title it draws. */
  readonly suffix?: string;
  readonly title: string;
  readonly description?: string;
  readonly keywords?: string;
  readonly ogTitle?: string;
  readonly ogDescription?: string;
  readonly ogImage?: string;
}

/** One page of the site and the Entry that describes it, as declared in source code. */
export interface PageMetadataBinding extends PageMetadataFields {
  readonly sitemapProviderId: string;
  readonly sitemapId: string;
  readonly pageId: string;
  readonly templateId: string;
  /** How authors know the template. */
  readonly templateName?: string;
  readonly providerId: string;
  readonly modelId: string;
  /** Left out for pages generated from Entries: each one is described by its own. */
  readonly recordId?: string;
  /** Exact HTTPS URL of a site-owned raster served at the same public path. */
  readonly publicSocialImage?: string;
}

/** A binding whose Entry is known. */
export type PageMetadata = PageMetadataBinding & { readonly recordId: string };

/** What the site puts around the metadata of each of its pages. */
export interface SiteHead {
  readonly name: string;
  /** Where visitors find the site, such as `https://example.com`. */
  readonly origin?: string;
  readonly locale?: string;
  /** One line about the site, for places that show it without a page. */
  readonly tagline?: string;
  /** Root-relative address of the image a shared page shows unless it has its own. */
  readonly image?: string;
}

export type HeadTag =
  | { readonly tag: "title"; readonly text: string }
  | { readonly tag: "meta"; readonly attribute: "name" | "property"; readonly key: string; readonly content: string }
  | { readonly tag: "link"; readonly rel: "canonical"; readonly href: string };

export interface PageHead {
  /** Empty until somebody writes one. */
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly socialTitle: string;
  readonly socialDescription: string;
  /** The page as visitors reach it; undefined while the site has no origin. */
  readonly url?: string;
  readonly tags: readonly HeadTag[];
}

/** The part of a title an author writes: without the ending its template adds. */
export function titlePart(value: string, suffix = ""): string {
  let text = value.trimEnd();
  while (suffix && text.endsWith(suffix.trimEnd())) text = text.slice(0, -suffix.trimEnd().length).trimEnd();
  return text;
}

/** Keywords as authors separate them, in Japanese text too; each counts once. */
export function keywordList(value: JsonValue | undefined): readonly string[] {
  const words = (Array.isArray(value) ? value : [value]).flatMap((part) => (typeof part === "string" ? part.split(/[,，、\n]/u) : []));
  return [...new Set(words.map((word) => word.trim()).filter(Boolean))];
}

export function metadataFieldIds(fields: PageMetadataFields): readonly string[] {
  return [fields.title, fields.description, fields.keywords, ...socialFieldIds(fields)].filter((id) => id !== undefined);
}

export function socialFieldIds({ ogTitle, ogDescription, ogImage }: PageMetadataFields): readonly string[] {
  return [ogTitle, ogDescription, ogImage].filter((id) => id !== undefined);
}

/**
 * The one declaration for a page. Two of them for the same page and Entry are a
 * mistake in source code and count as none.
 */
export function findPageMetadata(
  declared: readonly PageMetadataBinding[],
  page: Pick<PageMetadataBinding, "sitemapProviderId" | "sitemapId" | "pageId">,
  generatedFrom?: ContentEntryRef,
): PageMetadata | undefined {
  const found = declared.filter((row) => row.pageId === page.pageId && row.sitemapId === page.sitemapId && row.sitemapProviderId === page.sitemapProviderId
    && (generatedFrom === undefined ? row.recordId !== undefined
      : row.providerId === generatedFrom.providerId && row.modelId === generatedFrom.modelId && (row.recordId ?? generatedFrom.recordId) === generatedFrom.recordId));
  const [row] = found;
  return row && found.length === 1 ? { ...row, recordId: row.recordId ?? generatedFrom!.recordId } : undefined;
}

export interface PageHeadInput {
  readonly fields: PageMetadataFields;
  readonly values: Readonly<Record<string, JsonValue | undefined>>;
  readonly site: SiteHead;
  readonly pathname: string;
  /** Root-relative address of the page's own social image, while it has one that can be shown. */
  readonly image?: string;
}

export function resolvePageHead({ fields, values, site, pathname, image }: PageHeadInput): PageHead {
  const text = (id: string | undefined) => {
    const value = id === undefined ? undefined : values[id];
    return typeof value === "string" ? value.trim() : "";
  };
  const suffix = fields.suffix ?? "";
  const written = values[fields.title];
  const part = typeof written === "string" ? titlePart(written, suffix).trim() : "";
  const title = part ? part + suffix : "";
  const description = text(fields.description);
  const keywords = fields.keywords === undefined ? [] : keywordList(values[fields.keywords]);
  const socialTitle = text(fields.ogTitle) || title;
  const socialDescription = text(fields.ogDescription) || description;
  const absolute = (path: string) => (site.origin === undefined ? undefined : new URL(path, site.origin).href);
  const url = absolute(pathname);
  const shared = image ?? site.image;
  const tags: HeadTag[] = [{ tag: "title", text: title }];
  const meta = (attribute: "name" | "property", key: string, content: string | undefined) => { if (content) tags.push({ tag: "meta", attribute, key, content }); };
  meta("name", "description", description);
  meta("name", "keywords", keywords.join(", "));
  if (socialFieldIds(fields).length > 0) {
    meta("property", "og:site_name", site.name);
    meta("property", "og:type", "website");
    meta("property", "og:locale", site.locale);
    meta("property", "og:title", socialTitle);
    meta("property", "og:description", socialDescription);
    meta("property", "og:image", shared === undefined ? undefined : absolute(shared));
    meta("property", "og:url", url);
  }
  if (url !== undefined) tags.push({ tag: "link", rel: "canonical", href: url });
  return { title, description, keywords, socialTitle, socialDescription, ...(url === undefined ? {} : { url }), tags };
}

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");

export function headMarkup(tags: readonly HeadTag[]): readonly string[] {
  return tags.map((tag) => (tag.tag === "title" ? `<title>${escapeHtml(tag.text)}</title>`
    : tag.tag === "link" ? `<link rel="${tag.rel}" href="${escapeHtml(tag.href)}">`
      : `<meta ${tag.attribute}="${tag.key}" content="${escapeHtml(tag.content)}">`));
}

const MANAGED = "data-page-head";

/** Makes a page's metadata the head of the document that shows it, replacing what the previous page put there. */
export function applyPageHead(document: Document, tags: readonly HeadTag[]): void {
  for (const element of document.head.querySelectorAll(`[${MANAGED}]`)) element.remove();
  for (const tag of tags) {
    if (tag.tag === "title") { document.title = tag.text; continue; }
    const element = document.createElement(tag.tag);
    element.setAttribute(MANAGED, "");
    if (tag.tag === "link") { element.setAttribute("rel", tag.rel); element.setAttribute("href", tag.href); }
    else { element.setAttribute(tag.attribute, tag.key); element.setAttribute("content", tag.content); }
    document.head.append(element);
  }
}
