import type { SiteProject } from "../../src/site-project/model/types";
import type { PageMetadataBinding } from "../../src/site-project/page-head";

/** The most a Mapping can list. */
const MOST = 1_000;

/**
 * How many Entries each collection an author may add to can hold: as many as
 * the longest list that takes them all, so none is saved and then cut off
 * everywhere. An Entry no list takes waits until source code places it.
 *
 * Entries that are one page's own title and description are left out. They come
 * with their page, and only source code adds one.
 */
export function sourceCreationLimits(project: SiteProject, pageMetadata: readonly PageMetadataBinding[] = []): Record<string, number> {
  const limits: Record<string, number> = {};
  const provider = project.providers.content.find(row => row.id === "content-filesystem");
  if (!provider) return limits;
  const mappings = project.providers.mappings.flatMap(row => row.records.map(record => record.document));
  const pageTexts = new Set(pageMetadata.flatMap(row => row.recordId === undefined ? [] : [row.modelId]));
  for (const { id, document } of provider.models) {
    if (document.kind !== "collection" || pageTexts.has(id)) continue;
    const lists = mappings.flatMap(({ contentModel, mode }) => {
      if (contentModel.providerId !== provider.id || contentModel.recordId !== id || mode.kind !== "collection") return [];
      const { conditions, pins, limit } = mode.query;
      return conditions.length === 0 && limit > pins.length ? [limit] : [];
    });
    limits[id] = lists.length ? Math.max(...lists) : MOST;
  }
  return limits;
}
