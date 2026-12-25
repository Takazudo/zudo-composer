import type { ContentEntryRecord, ContentEntryRef } from "../../content/model";
import type { SiteProject } from "../../site-project/model/types";

/** One string per provider-qualified Entry, for maps, list keys and storage. */
export function entryKey(ref: ContentEntryRef): string {
  return `${ref.providerId}/${ref.modelId}/${ref.recordId}`;
}

export function parseEntryKey(key: string): ContentEntryRef | null {
  const [providerId, modelId, recordId, ...rest] = key.split("/");
  return providerId && modelId && recordId && rest.length === 0 ? { providerId, modelId, recordId } : null;
}

export function entryRef(providerId: string, record: Pick<ContentEntryRecord, "id" | "modelId">): ContentEntryRef {
  return { providerId, modelId: record.modelId, recordId: record.id };
}

/** The record of one Entry as a project holds it. */
export function projectEntry(project: SiteProject | null, ref: ContentEntryRef): ContentEntryRecord | undefined {
  return project?.providers.content.find((provider) => provider.id === ref.providerId)?.entries
    .find((entry) => entry.modelId === ref.modelId && entry.id === ref.recordId);
}

/** One string per provider-qualified Content type. */
export function typeKey(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`;
}
