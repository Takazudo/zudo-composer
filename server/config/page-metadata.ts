import type { PageMetadataBinding, SiteHead } from "../../src/site-project/page-head";

export type { PageMetadataBinding, SiteHead } from "../../src/site-project/page-head";

const REQUIRED = ["sitemapProviderId", "sitemapId", "pageId", "templateId", "providerId", "modelId", "title"] as const;
const OPTIONAL = ["templateName", "recordId", "suffix", "description", "keywords", "ogTitle", "ogDescription", "ogImage", "publicSocialImage"] as const;
const FIELDS = ["title", "description", "keywords", "ogTitle", "ogDescription", "ogImage"] as const;

function plainRecord(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(`${path} must be a plain object.`);
  return value as Record<string, unknown>;
}

function textRecord(value: unknown, path: string, required: readonly string[], optional: readonly string[]): Record<string, string> {
  const input = plainRecord(value, path);
  for (const key of Object.keys(input)) if (!required.includes(key) && !optional.includes(key)) throw new Error(`${path}.${key} is not supported.`);
  const entries = [...required, ...optional].filter((key) => input[key] !== undefined || required.includes(key)).map((key) => {
    const text = input[key];
    // An ending such as " | Site" is written with the space before it.
    if (typeof text !== "string" || !text.trim() || (key !== "suffix" && text !== text.trim())) throw new Error(`${path}.${key} must be a nonempty${key === "suffix" ? "" : " unpadded"} string.`);
    return [key, text];
  });
  return Object.fromEntries(entries);
}

export function parseSiteHead(value: unknown): SiteHead | undefined {
  if (value === undefined) return undefined;
  const path = "hostDocument.site";
  const { trailingSlash, ...texts } = plainRecord(value, path);
  if (trailingSlash !== undefined && typeof trailingSlash !== "boolean") throw new Error(`${path}.trailingSlash must be a boolean.`);
  const site = { ...textRecord(texts, path, ["name"], ["origin", "locale", "tagline", "image"]), ...(trailingSlash === undefined ? {} : { trailingSlash }) } as unknown as SiteHead;
  if (site.origin !== undefined && (!URL.canParse(site.origin) || new URL(site.origin).protocol !== "https:" || new URL(site.origin).origin !== site.origin)) throw new Error(`${path}.origin must be an HTTPS origin, such as "https://example.com".`);
  if (site.image !== undefined && !/^\/(?!\/)[^\\?#]*$/u.test(site.image)) throw new Error(`${path}.image must be the address of an image on the site itself, starting with "/".`);
  return site;
}

export function parsePageMetadata(value: unknown): readonly PageMetadataBinding[] | undefined {
  if (value === undefined) return undefined;
  const path = "hostDocument.pageMetadata";
  if (!Array.isArray(value)) throw new Error(`${path} must be a list.`);
  const seen = new Set<string>();
  return value.map((raw, index) => {
    const row = textRecord(raw, `${path}[${index}]`, REQUIRED, OPTIONAL) as unknown as PageMetadataBinding;
    const fields = FIELDS.flatMap((key) => row[key] ?? []);
    if (new Set(fields).size !== fields.length) throw new Error(`${path}[${index}] names one Content field twice.`);
    const page = JSON.stringify([row.sitemapProviderId, row.sitemapId, row.pageId, row.providerId, row.modelId, row.recordId ?? null]);
    if (seen.has(page)) throw new Error(`${path}[${index}] declares page "${row.pageId}" again.`);
    seen.add(page);
    return row;
  });
}
