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

export interface MetadataEdit {
  input: "title" | "description" | "keywords" | "ogTitle" | "ogDescription" | "ogImage";
  value: ContentEntryRecord["values"][string];
}

/** Prepare one entry's field delta. The caller still owns authorization, generation and validation. */
export function prepareMetadataEdit(policy: PageMetadataPolicy, record: Pick<ContentEntryRecord, "values">, assets: MetadataAssets,
  edits: readonly MetadataEdit[], contentFields: readonly string[] = []) {
  const bindings = { title: policy.title.fieldId, description: policy.description?.fieldId, keywords: policy.keywords,
    ogTitle: policy.social?.title, ogDescription: policy.social?.description, ogImage: policy.social?.image };
  const occupied = new Set(contentFields);
  const changes = new Map<string, MetadataEdit["value"]>();
  for (const edit of edits) {
    const field = Object.hasOwn(bindings, edit.input) ? bindings[edit.input] : undefined;
    if (!field) throw new Error("Undeclared metadata input.");
    if (occupied.has(field)) throw new Error("Duplicate edit to the same content field.");
    occupied.add(field);
    changes.set(field, edit.value);
  }
  const resolved = resolvePageMetadata(policy, { values: { ...record.values, ...Object.fromEntries(changes) } }, assets)!;
  for (const { input, value } of edits) {
    const field = bindings[input]!;
    if (input === "title") changes.set(field, resolved.part);
    if (input === "keywords") changes.set(field, Array.isArray(record.values[field]) ? resolved.keywords : resolved.keywords.join(", "));
    if (input === "description" || input === "ogDescription" || input === "ogTitle") changes.set(field, text(value));
  }
  return { values: Object.fromEntries(changes), resolved };
}

/** A migration candidate is never approval to rewrite source data. */
export function inspectLegacyTitle(policy: PageMetadataPolicy, original: string, previousSuffix?: string) {
  const old = original.trim();
  if (!old || (previousSuffix && !old.endsWith(previousSuffix))) return { status: "review" as const, original };
  const stored = previousSuffix ? old.slice(0, -previousSuffix.length).trimEnd() : old;
  if (!stored || (previousSuffix && stored.endsWith(previousSuffix)) ||
    (policy.title.suffix && stored.endsWith(policy.title.suffix))) return { status: "review" as const, original };
  return { status: "candidate" as const, original, stored, resolved: stored + (policy.title.suffix ?? "") };
}
