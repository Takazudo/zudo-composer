import type { SiteProject } from "../../src/site-project/model/types";

/**
 * Blank-draft capacity per collection model: only collections every Mapping
 * lists without conditions or pins, sorted and limited, can grow, up to the
 * smallest such limit. Source code owns every other page.
 */
export function sourceCreationLimits(project: SiteProject): Record<string, number> {
  const limits: Record<string, number> = {};
  const provider = project.providers.content.find(row => row.id === "content-filesystem");
  if (!provider) return limits;
  const mappings = project.providers.mappings.flatMap(row => row.records.map(record => record.document));
  for (const { id, document } of provider.models) {
    if (document.kind !== "collection") continue;
    const uses = mappings.filter(mapping => mapping.contentModel.providerId === provider.id && mapping.contentModel.recordId === id);
    if (!uses.length) continue;
    const limit = Math.min(...uses.map(({ mode }) => {
      if (mode.kind !== "collection") return 0;
      const { conditions, pins, limit, sort } = mode.query;
      return conditions.length || pins.length || !sort.length || !Number.isSafeInteger(limit) ? 0 : limit;
    }));
    if (limit > 1) limits[id] = limit;
  }
  return limits;
}
