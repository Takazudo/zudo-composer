import type { ContentEntryRecord, ContentEntryRef } from "../../content/model";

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

/** One string per provider-qualified Content type. */
export function typeKey(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`;
}
