import { assetDownloadMarkdown } from "../../assets/integration/download";
import { assetAuthoringUrl } from "../../assets/model";
import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRecord, ContentEntryRef, ContentFieldDefinition, ContentFieldKind, ContentAssetUse } from "../../content/model";
import { isValueValidForField } from "../../content/model";
import type { MappingSourceProjection } from "../model";
import { validateMappingSourceProjection } from "../model";

export interface MappingRouteProjectionResolver {
  resolve(ref: { providerId: string; modelId: string; recordId: string }):
    | { status: "resolved"; href: string }
    | { status: "unavailable" }
    | { status: "ambiguous" };
}

export type MappingProjectionOutcome =
  | { status: "projected"; value: JsonValue }
  | { status: "invalid"; message: string }
  | { status: "route-context-unavailable" | "route-context-ambiguous"; message: string };

export type MappingProjectionDefinition =
  | { status: "ready"; kind: ContentFieldKind }
  | { status: "invalid"; message: string };

export function resolveMappingProjectionDefinition(field: ContentFieldDefinition, projection: MappingSourceProjection, referencedField?: ContentFieldDefinition): MappingProjectionDefinition {
  if (!validateMappingSourceProjection(projection)) return { status: "invalid", message: "Source projection is malformed." };
  if (projection.kind === "reference-field") {
    if (field.kind !== "reference" || referencedField?.id !== projection.fieldId) return { status: "invalid", message: `Reference "${field.id}" cannot resolve field "${projection.fieldId}".` };
    if (projection.image && (referencedField.kind !== "asset-use" || referencedField.use !== "image")) return { status: "invalid", message: `Field "${projection.fieldId}" is not an image.` };
    if (!projection.image && !["text", "long-text", "slug", "markdown", "url", "date", "number"].includes(referencedField.kind)) return { status: "invalid", message: `Field "${projection.fieldId}" requires a scalar or image projection.` };
    return resolveMappingProjectionDefinition(referencedField, leafProjection(projection));
  }
  if (projection.kind === "reference-slugs") return field.kind === "reference-list" && referencedField?.id === projection.fieldId && referencedField.kind === "slug"
    ? { status: "ready", kind: "text" }
    : { status: "invalid", message: `Reference list "${field.id}" must target a slug field "${projection.fieldId}".` };
  if (projection.kind === "join-text") return field.kind === "list" && field.item.kind === "text" ? { status: "ready", kind: "text" } : { status: "invalid", message: "join-text requires a list of text." };
  if (projection.kind === "value") return { status: "ready", kind: field.kind };
  if (projection.kind === "object-field") {
    let current: ContentFieldDefinition | undefined = field;
    for (const fieldId of projection.fieldIds) current = current?.kind === "object" ? current.fields.find((candidate) => candidate.id === fieldId) : undefined;
    return current ? { status: "ready", kind: current.kind } : { status: "invalid", message: `Structured source projection ${JSON.stringify(projection.fieldIds)} is stale.` };
  }
  if (projection.kind === "asset-download") return field.kind === "asset-use" && field.use === "download" ? { status: "ready", kind: "markdown" } : { status: "invalid", message: "asset-download requires a download use." };
  if (projection.kind === "asset-url") return field.kind === "asset-use" ? { status: "ready", kind: "url" } : { status: "invalid", message: "asset-url requires an asset-use field." };
  if (projection.kind === "asset-text") {
    const supported = field.kind === "asset-use" && ({ image: ["alt", "caption"], link: ["label"], download: ["label"], card: ["title", "description"] } as const)[field.use].includes(projection.field as never);
    return supported ? { status: "ready", kind: "text" } : { status: "invalid", message: `asset-text ${projection.field} is unavailable for this field.` };
  }
  return field.kind === "reference" ? { status: "ready", kind: "text" } : { status: "invalid", message: `${projection.kind} requires a reference field.` };
}

function leafProjection({ image }: Extract<MappingSourceProjection, { kind: "reference-field" }>): MappingSourceProjection {
  if (image === "url") return { kind: "asset-url" };
  if (image === "alt") return { kind: "asset-text", field: "alt" };
  return { kind: "value" };
}

export interface MappingReferences {
  resolveEntry(ref: ContentEntryRef): ContentEntryRecord | undefined;
  includeDrafts?: boolean;
}

/** Projects typed Content values without stringifying structured data. */
export function projectContentValue(options: {
  field: ContentFieldDefinition;
  entry: ContentEntryRecord;
  projection: MappingSourceProjection;
  routeResolver?: MappingRouteProjectionResolver;
  references?: MappingReferences;
  referencedField?: ContentFieldDefinition;
  providerId: string;
}): MappingProjectionOutcome {
  const value = options.entry.values[options.field.id];
  const projection = options.projection;
  if (!validateMappingSourceProjection(projection)) return { status: "invalid", message: "Source projection is malformed." };
  if (value === undefined) return { status: "invalid", message: `Source field "${options.field.id}" has no value.` };
  if (!isValueValidForField(options.field, value)) return { status: "invalid", message: `Source field "${options.field.id}" has an invalid value.` };
  if (projection.kind === "join-text") return options.field.kind === "list" && options.field.item.kind === "text" && Array.isArray(value)
    ? { status: "projected", value: value.join(", ") } : { status: "invalid", message: "join-text requires a list of text." };
  if (projection.kind === "value") return { status: "projected", value };
  if (projection.kind === "asset-download") {
    const use = value as unknown as ContentAssetUse;
    return options.field.kind === "asset-use" && use.kind === "download" ? { status: "projected", value: assetDownloadMarkdown(use) } : { status: "invalid", message: "asset-download requires a download use." };
  }
  if (projection.kind === "object-field") {
    let current: JsonValue = value;
    let fields = options.field.kind === "object" ? options.field.fields : undefined;
    for (const fieldId of projection.fieldIds) {
      const field = fields?.find((candidate) => candidate.id === fieldId);
      if (!field || current === null || Array.isArray(current) || typeof current !== "object") return { status: "invalid", message: `Structured field projection "${fieldId}" is stale.` };
      current = (current as Record<string, JsonValue>)[field.id]!;
      fields = field.kind === "object" ? field.fields : undefined;
    }
    return current === undefined ? { status: "invalid", message: "Structured field projection has no value." } : { status: "projected", value: current };
  }
  if (projection.kind === "asset-url" || projection.kind === "asset-text") {
    if (options.field.kind !== "asset-use" || value === null || Array.isArray(value) || typeof value !== "object") return { status: "invalid", message: "Asset projection requires an asset-use value." };
    const asset = value as unknown as ContentAssetUse;
    if (projection.kind === "asset-url") return { status: "projected", value: assetAuthoringUrl(asset.asset.assetId, asset.asset.versionId) };
    const text = projection.field in asset ? (asset as unknown as Record<string, JsonValue>)[projection.field] : undefined;
    return typeof text === "string" ? { status: "projected", value: text } : { status: "invalid", message: `Asset ${projection.field} is unavailable for this use.` };
  }
  if (options.field.kind !== "reference" && !(options.field.kind === "reference-list" && projection.kind === "reference-slugs")) return { status: "invalid", message: `${projection.kind} requires a reference field.` };
  const refs = Array.isArray(value) ? value : [value];
  const parsed = refs.filter((item): item is { providerId: string; modelId: string; recordId: string } => item !== null && !Array.isArray(item) && typeof item === "object" && typeof item.providerId === "string" && typeof item.modelId === "string" && typeof item.recordId === "string");
  if (parsed.length !== refs.length) return { status: "invalid", message: "Reference projection requires provider-qualified reference values." };
  if (projection.kind === "reference-slugs") {
    const field = options.referencedField;
    const definition = resolveMappingProjectionDefinition(options.field, projection, field);
    if (definition.status === "invalid") return definition;
    const slugs: string[] = [];
    for (const ref of parsed) {
      const entry = options.references?.resolveEntry(ref);
      const slug = entry?.values[projection.fieldId];
      if (!entry || entry.id !== ref.recordId || entry.modelId !== ref.modelId || (!options.references?.includeDrafts && entry.lifecycle !== "published")
        || !field || typeof slug !== "string" || !isValueValidForField(field, slug) || /\s/.test(slug)) {
        return { status: "invalid", message: `Reference "${options.field.id}" to "${ref.recordId}" is missing, unpublished or has no valid slug "${projection.fieldId}".` };
      }
      slugs.push(slug);
    }
    return { status: "projected", value: slugs.join(" ") };
  }
  if (projection.kind === "reference-field") {
    const field = options.referencedField;
    const definition = resolveMappingProjectionDefinition(options.field, projection, field);
    if (definition.status === "invalid") return definition;
    const ref = parsed[0];
    const entry = ref && options.references?.resolveEntry(ref);
    if (!ref || !entry || entry.id !== ref.recordId || entry.modelId !== ref.modelId || !field || (!options.references?.includeDrafts && entry.lifecycle !== "published")) {
      return { status: "invalid", message: `Reference "${options.field.id}" to "${ref?.recordId}" is missing, unpublished or of the wrong type for "${projection.fieldId}".` };
    }
    return projectContentValue({ field, entry, providerId: ref.providerId, projection: leafProjection(projection) });
  }
  if (projection.kind === "reference-id") return parsed.length === 1 ? { status: "projected", value: parsed[0]!.recordId } : { status: "invalid", message: "reference-id requires one reference." };
  if (!options.routeResolver) return { status: "route-context-unavailable", message: "Route-link projection requires a route resolver." };
  if (parsed.length !== 1) return { status: "route-context-ambiguous", message: "Route-link projection requires exactly one reference." };
  const resolved = options.routeResolver.resolve(parsed[0]!);
  return resolved.status === "resolved" ? { status: "projected", value: resolved.href } : { status: resolved.status === "ambiguous" ? "route-context-ambiguous" : "route-context-unavailable", message: `Route context is ${resolved.status}.` };
}
