import type { SiteProject } from "../site-project/model/types";
import type { SitemapNode } from "../sitemapper/model/types";
import { formatIntent } from "./route-intents";

export function pageContent(project: SiteProject, page: SitemapNode) {
  const source = page.source;
  if (source.kind !== "mapping") return { note: "No direct content mapping." };
  const mapping = project.providers.mappings.find(provider => provider.id === source.ref.providerId)
    ?.records.find(record => record.id === source.ref.recordId)?.document;
  if (!mapping) return { note: "The mapping is unavailable." };
  const { providerId, recordId: modelId } = mapping.contentModel;
  const provider = project.providers.content.find(item => item.id === providerId);
  const model = provider?.models.find(record => record.id === modelId)?.document;
  if (!provider || !model) return { note: "The content model is unavailable." };
  const entries = provider.entries.filter(entry => entry.modelId === modelId);
  const target = { route: "content", providerId, modelId } as const;
  const selection = source.route.kind === "selected-entry" ? source.route.entry : undefined;
  if (selection && (selection.providerId !== providerId || selection.modelId !== modelId ||
      !entries.some(entry => entry.id === selection.recordId))) return { note: "The selected entry is unavailable." };
  if (model.kind === "single" && entries.length !== 1) return { note: "A single entry is required." };
  const entryId = selection?.recordId ?? (model.kind === "single" ? entries[0]?.id : undefined);
  const mode = mapping.mode;
  return {
    href: formatIntent(entryId ? { ...target, entryId } : target),
    label: model.name,
    note: selection ? "Fixed entry" : model.kind === "single" ? "Single entry" : mode.kind === "collection"
      ? "Filtered list · limit " + mode.query.limit + " · " + mode.query.pins.length + " pinned. Content shows the full list."
      : "Open the list to choose an entry.",
  };
}
