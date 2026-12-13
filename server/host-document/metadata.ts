import type { ContentEntryRecord } from "../../src/content/model";
import { validateAssetVersionRef, validateAssetVersionPin, type AssetVersionPin } from "../../src/assets/model";

export interface PageMetadataPolicy {
  title: { fieldId: string; suffix?: string };
  description?: { fieldId: string; required?: boolean };
  keywords?: string;
  social?: { title?: string; description?: string; image?: string };
}

/** The host supplies only allowed images from the same captured revision. */
export interface MetadataAssets {
  origin: string;
  images: readonly AssetVersionPin[];
  defaultImage?: AssetVersionPin | { sourcePath: string };
}

function text(value: unknown): string {
  if (value == null) return "";
  if (typeof value !== "string") throw new TypeError("Metadata text must be a string.");
  return value.trim();
}
function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function imageUrl(value: unknown, assets: MetadataAssets) {
  const origin = new URL(assets.origin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.href !== origin.origin + "/")
    throw new Error("Metadata requires a trusted HTTPS origin.");
  function absolute(path: string) {
    const url = new URL(path, origin);
    if (!path.startsWith("/") || path.startsWith("//") || url.origin !== origin.origin || url.username || url.password)
      throw new Error("Invalid social image path.");
    return url.href;
  }
  const fallback = value == null || value === "";
  const candidate = fallback ? assets.defaultImage : value;
  if (!candidate) {
    if (fallback) return undefined;
    throw new Error("Invalid social image.");
  }
  if (fallback && assets.defaultImage && "sourcePath" in assets.defaultImage)
    return { source: "default", url: absolute(assets.defaultImage.sourcePath) };
  const ref = fallback && validateAssetVersionPin(candidate)
    ? { providerId: candidate.providerId, assetId: candidate.assetId, versionId: candidate.versionId } : candidate;
  if (!validateAssetVersionRef(ref)) throw new Error("An exact social image version is required.");
  const pin = assets.images.find(image => validateAssetVersionPin(image, ref));
  if (!pin || !pin.mimeType.startsWith("image/")) throw new Error("Social image unavailable.");
  return { source: fallback ? "default" : "override", url: absolute(pin.url), ref };
}

/** Resolve declared inputs only. The host renderer owns placement in its head. */
export function resolvePageMetadata(policy: PageMetadataPolicy | undefined, record: Pick<ContentEntryRecord, "values">, assets: MetadataAssets) {
  if (!policy) return undefined;
  const read = (id?: string) => id && Object.hasOwn(record.values, id) ? record.values[id] : undefined;
  const suffix = policy.title.suffix ?? "";
  let part = text(read(policy.title.fieldId));
  while (suffix && part.endsWith(suffix)) part = part.slice(0, -suffix.length).trimEnd();
  if (!part) throw new Error("A page title is required.");
  const title = part + suffix;
  const description = text(read(policy.description?.fieldId));
  if (policy.description?.required && !description) throw new Error("A description is required.");
  const raw = read(policy.keywords);
  const keywords = [...new Set((Array.isArray(raw) ? raw : [raw]).flatMap(value => text(value).split(/[,、，]/u)).map(word => word.trim()).filter(Boolean))];
  const tags = [`<title>${escape(title)}</title>`];
  function meta(key: string, content?: string) {
    if (content) tags.push(`<meta ${key.startsWith("og:") ? "property" : "name"}="${key}" content="${escape(content)}">`);
  }
  meta("description", description);
  meta("keywords", keywords.join(", "));
  const social = policy.social;
  if (!social) return { part, title, description, keywords, tags };
  const customTitle = text(read(social.title));
  const customDescription = text(read(social.description));
  const image = imageUrl(read(social.image), assets);
  const og = { title: customTitle || title, description: customDescription || description,
    titleInherited: !customTitle, descriptionInherited: !customDescription, image };
  meta("og:title", og.title);
  meta("og:description", og.description);
  meta("og:image", og.image?.url);
  return { part, title, description, keywords, tags, og };
}
