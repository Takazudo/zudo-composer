import type { ContentEntryRef } from "../../src/content/model";
import type { SiteProject } from "../../src/site-project/model";

export interface SourceEntryUse { domain: "compositions" | "content" | "mappings" | "sitemaps" | "collectionAttachments"; recordId: string; label: string }

function sameRef(value: unknown, entry: ContentEntryRef): boolean {
  if (!value || typeof value !== "object") return false;
  const ref = value as Record<string, unknown>;
  return ref.providerId === entry.providerId && ref.modelId === entry.modelId && ref.recordId === entry.recordId;
}

function mentions(value: unknown, entry: ContentEntryRef): boolean {
  if (Array.isArray(value)) return value.some(item => mentions(item, entry));
  if (!value || typeof value !== "object") return false;
  return sameRef(value, entry) || Object.values(value).some(item => mentions(item, entry));
}

/** A single-mode Mapping renders its model's one Entry without naming it. */
function showsSoleEntry(document: unknown, entry: ContentEntryRef): boolean {
  const mapping = document as { mode?: { kind?: unknown }; contentModel?: { providerId?: unknown; recordId?: unknown } } | undefined;
  return mapping?.mode?.kind === "single" && mapping.contentModel?.providerId === entry.providerId && mapping.contentModel.recordId === entry.modelId;
}

function recordLabel(record: { id: string; document?: unknown }): string {
  const name = (record.document as { name?: unknown } | undefined)?.name;
  return typeof name === "string" && name ? name : record.id;
}

/**
 * Every saved record in the project that names this Entry by its exact
 * provider/model/record identity, the shape shared by Content references,
 * Mapping pins and Sitemap selections, plus single-mode Mappings of its
 * model. The Entry's own record is skipped.
 */
export function sourceEntryUses(project: SiteProject, entry: ContentEntryRef): SourceEntryUse[] {
  const uses: SourceEntryUse[] = [];
  const add = (domain: SourceEntryUse["domain"], recordId: string, label: string) => uses.push({ domain, recordId, label });
  for (const provider of project.providers.compositions) for (const record of provider.records) if (mentions(record, entry)) add("compositions", record.id, `Composition "${recordLabel(record)}"`);
  for (const provider of project.providers.mappings) for (const record of provider.records) {
    if (mentions(record, entry) || showsSoleEntry(record.document, entry)) add("mappings", record.id, `Mapping "${recordLabel(record)}"`);
  }
  for (const provider of project.providers.sitemaps) for (const record of provider.records) if (mentions(record, entry)) add("sitemaps", record.id, `Sitemap "${recordLabel(record)}"`);
  for (const provider of project.providers.content) {
    for (const model of provider.models) if (mentions(model, entry)) add("content", model.id, `Content model "${recordLabel(model)}"`);
    for (const record of provider.entries) {
      if (provider.id === entry.providerId && record.modelId === entry.modelId && record.id === entry.recordId) continue;
      if (mentions(record.values, entry)) add("content", record.id, `Entry "${record.id}" in ${recordLabel(provider.models.find(model => model.id === record.modelId) ?? { id: record.modelId })}`);
    }
  }
  project.collectionAttachments.forEach((attachment, index) => { if (mentions(attachment, entry)) add("collectionAttachments", String(index), `Collection attachment ${index + 1}`); });
  return uses;
}
