// What a page tells search engines and the sites that link to it. The editor's
// cards, the page it draws and a site's own documents all read it here, so they
// cannot disagree.

import type { JsonValue } from "@zudo-composer/component-contract";
import type { AssetVersionPin } from "../assets/model";
import type { ContentAssetUse, ContentEntryRef } from "../content/model";
import type { SitemapNode } from "../sitemapper/model/types";
import type { SiteCompiledRoute } from "./compiler/types";
import type { SiteProject } from "./model/types";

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
  /** The site serves each page as a folder, so its addresses end with a slash: `/about/`. */
  readonly trailingSlash?: boolean;
}

/** The last part of an address is a file the host serves as it is, such as `/404.html`. A slug may hold a dot too: `/notes/release-2.0`. */
export function isFilePath(pathname: string): boolean {
  return /\.(?:html?|xml|json|txt|rss|atom|ics|csv|webmanifest)$/i.test(pathname);
}

/** A page's address the way the site itself links to it. */
export function visitorPath(pathname: string, site?: Pick<SiteHead, "trailingSlash">): string {
  return site?.trailingSlash && !pathname.endsWith("/") && !isFilePath(pathname) ? `${pathname}/` : pathname;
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

/** What a host declares about the heads of its pages. */
export interface DeclaredPageHeads {
  readonly site?: SiteHead;
  readonly pageMetadata?: readonly PageMetadataBinding[];
}

const activeSitemap = (project: SiteProject) => project.providers.sitemaps.find(({ id }) => id === project.activeSitemap.providerId)?.records.find(({ id }) => id === project.activeSitemap.recordId)?.document;

function findNode(nodes: readonly SitemapNode[], id: string): SitemapNode | undefined {
  for (const node of nodes) {
    const found = node.id === id ? node : findNode(node.children, id);
    if (found) return found;
  }
  return undefined;
}

const generatesPages = ({ source }: SitemapNode) => source.kind === "mapping" && source.route.kind === "entry-field";

/** Declarations that no page can use, each with its reason. A misspelled one would otherwise only make the metadata disappear. */
export function pageMetadataProblems(project: SiteProject, declared: readonly PageMetadataBinding[] = []): readonly string[] {
  return declared.flatMap((row) => {
    const problem = (reason: string) => [`The metadata of page "${row.pageId}" ${reason}.`];
    if (row.sitemapProviderId !== project.activeSitemap.providerId || row.sitemapId !== project.activeSitemap.recordId) return problem(`names the sitemap "${row.sitemapId}", which this site does not use`);
    const node = findNode(activeSitemap(project)?.root ?? [], row.pageId);
    if (!node) return problem("names a page the sitemap does not have");
    const content = project.providers.content.find(({ id }) => id === row.providerId);
    const model = content?.models.find(({ id }) => id === row.modelId);
    if (!model) return problem(`names the content type "${row.modelId}", which does not exist`);
    if (row.recordId === undefined ? !generatesPages(node) : !content!.entries.some(({ id, modelId }) => id === row.recordId && modelId === row.modelId)) return problem(row.recordId === undefined ? "names no entry" : `names the entry "${row.recordId}", which does not exist`);
    const missing = metadataFieldIds(row).filter((id) => !model.document.fields.some((field) => field.id === id));
    return missing.length ? problem(`names fields that "${model.document.name}" does not have: ${missing.join(", ")}`) : [];
  });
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
  const url = absolute(visitorPath(pathname, site));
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

/** The head of a compiled page, with the values it was compiled from. Undefined for a page whose metadata nobody declared. */
export function compiledPageHead(project: SiteProject, route: SiteCompiledRoute, { site, pageMetadata = [] }: DeclaredPageHeads, imageUrl: (value: JsonValue | undefined) => string | undefined): PageHead | undefined {
  const node = findNode(activeSitemap(project)?.root ?? [], route.sitemapNode.id);
  const fields = findPageMetadata(pageMetadata, { sitemapProviderId: project.activeSitemap.providerId, sitemapId: project.activeSitemap.recordId, pageId: route.sitemapNode.id }, node && generatesPages(node) ? route.selectedEntry : undefined);
  const values = fields && project.providers.content.find(({ id }) => id === fields.providerId)?.entries.find(({ id, modelId }) => id === fields.recordId && modelId === fields.modelId)?.values;
  if (!values) return undefined;
  const image = fields.ogImage === undefined ? undefined : imageUrl(values[fields.ogImage]);
  return resolvePageHead({ fields, values, site: site ?? { name: project.name }, pathname: route.pathname, ...(image === undefined ? {} : { image }) });
}

/** What the head of each page holds, by pathname, for the pages whose metadata the host declares. */
export function compiledPageHeads(project: SiteProject, routes: readonly SiteCompiledRoute[], declared: DeclaredPageHeads, pins: readonly ImagePin[]): Readonly<Record<string, readonly HeadTag[]>> {
  const imageUrl = pinnedImageUrl(pins);
  return Object.fromEntries(routes.flatMap((route) => {
    const head = compiledPageHead(project, route, declared, imageUrl);
    return head ? [[route.pathname, head.tags]] : [];
  }));
}

export type ImageUse = Extract<ContentAssetUse, { kind: "image" }>;

/** The image a Content value chooses. */
export function imageUse(value: JsonValue | undefined): ImageUse | undefined {
  const use = value !== null && typeof value === "object" && !Array.isArray(value) ? value as unknown as Partial<ContentAssetUse> : undefined;
  return use?.kind === "image" && use.asset ? use as ImageUse : undefined;
}

/** `headVersionId` is the asset's current version, where the source of the pins knows it. */
type ImagePin = Pick<AssetVersionPin, "providerId" | "assetId" | "versionId" | "url"> & { readonly headVersionId?: string };

/** Finds an image value's file among the versions a build or a saved page was made with. A value without a version means the current one. */
export function pinnedImageUrl(pins: readonly ImagePin[]): (value: JsonValue | undefined) => string | undefined {
  return (value) => {
    const asset = imageUse(value)?.asset;
    const found = asset ? pins.filter((pin) => pin.providerId === asset.providerId && pin.assetId === asset.assetId && (!asset.versionId || pin.versionId === asset.versionId)) : [];
    return (found.length === 1 ? found[0] : found.find((pin) => pin.versionId === pin.headVersionId))?.url;
  };
}

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");

export function headMarkup(tags: readonly HeadTag[]): readonly string[] {
  return tags.map((tag) => (tag.tag === "title" ? `<title>${escapeHtml(tag.text)}</title>`
    : tag.tag === "link" ? `<link rel="${tag.rel}" href="${escapeHtml(tag.href)}">`
      : `<meta ${tag.attribute}="${tag.key}" content="${escapeHtml(tag.content)}">`));
}
