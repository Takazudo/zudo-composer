import type { SiteProject } from "../../site-project/model/types";

/** Older attachment schemas represent some single documents as pinned lists.
 * Never classify a collection by its size alone. Keep storage semantics intact. */
export function fixedEntries(project: SiteProject, providerId: string, limits?: Readonly<Record<string, number>>) {
  const result = new Map<string, string>();
  const provider = project.providers.content.find(row => row.id === providerId);
  if (!provider) return result;
  const mappings = project.providers.mappings.flatMap(row => row.records.map(record => record.document));
  for (const { id, document } of provider.models) {
    if (document.kind !== "collection" || (limits && Object.hasOwn(limits, id))) continue;
    const records = provider.entries.filter(row => row.modelId === id);
    const record = records[0];
    if (!record || records.length !== 1 || record.lifecycle !== "published") continue;
    const uses = mappings.filter(mapping => mapping.contentModel.providerId === providerId && mapping.contentModel.recordId === id);
    if (uses.length && uses.every(({ mode }) => {
      if (mode.kind !== "collection") return false;
      const { pins, limit, conditions, publication } = mode.query;
      const pin = pins[0];
      return publication === "published-only" && limit === 1 && conditions.length === 0 && pins.length === 1 &&
        pin?.providerId === providerId && pin.modelId === id && pin.recordId === record.id;
    })) result.set(id, record.id);
  }
  return result;
}
