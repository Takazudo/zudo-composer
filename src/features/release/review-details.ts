import type { ContentPublicationChange } from "../../content";
import type { SiteProject } from "../../site-project/model";
import type { ReleaseCheck } from "../../site-project/api/types";
import { canonicalStringifyJson } from "../../site-project/model/canonical";
import { formatIntent } from "../../app/route-intents";

interface FieldComparison {
  id: string;
  label: string;
  before: string;
  after: string;
  href: string | null;
}
export interface ReviewChoice extends ContentPublicationChange {
  fields?: FieldComparison[];
  source?: string;
}

function indexEntries(project: SiteProject | null, publishedOnly: boolean) {
  return new Map((project?.providers.content ?? []).flatMap(provider => provider.entries
    .filter(entry => !publishedOnly || entry.lifecycle === "published")
    .map(entry => [JSON.stringify([provider.id, entry.modelId, entry.id]), entry.values] as const)));
}

export function compareWorkingEntries(choices: ContentPublicationChange[], baseline: SiteProject | null, working: SiteProject): ReviewChoice[] {
  const active = indexEntries(baseline, true);
  const drafts = indexEntries(working, false);
  return choices.map(choice => {
    const { providerId, modelId, recordId } = choice.ref;
    const key = JSON.stringify([providerId, modelId, recordId]);
    const old = active.get(key);
    const next = drafts.get(key);
    const model = working.providers.content.find(provider => provider.id === providerId)?.models.find(model => model.id === modelId);
    const target = { route: "content", providerId, modelId, entryId: recordId } as const;
    const ids = new Set([...Object.keys(next ?? {}), ...Object.keys(old ?? {})]);
    const fields = [...ids].flatMap(id => {
      const before = old && Object.hasOwn(old, id) ? canonicalStringifyJson(old[id]!).trimEnd() : undefined;
      const after = next && Object.hasOwn(next, id) ? canonicalStringifyJson(next[id]!).trimEnd() : undefined;
      if (before === after) return [];
      const field = model?.document.fields.find(item => item.id === id);
      return [{
        id, label: field?.label || id,
        before: before ?? "No value", after: after ?? "No value",
        href: next && field ? formatIntent({ ...target, fieldId: id }) : null,
      }];
    });
    return { ...choice, fields, ...(next && model ? { source: formatIntent(target) } : {}) };
  });
}

function owner(check: ReleaseCheck): string {
  if (check.code.startsWith("content-")) return "Content";
  if (check.code.startsWith("asset-") || check.path === "$.assetLock") return "Assets";
  const domain = /^\$\.providers\.(content|compositions|sitemaps|mappings)\b/u.exec(check.path)?.[1];
  return domain ? domain.charAt(0).toUpperCase() + domain.slice(1) : "Project";
}

export function groupChecks(checks: ReleaseCheck[]) {
  return (["blocking", "info"] as const).flatMap(severity => {
    const groups = new Map<string, ReleaseCheck[]>();
    for (const check of checks) {
      if (check.severity !== severity) continue;
      const name = owner(check);
      const group = groups.get(name) ?? [];
      group.push(check);
      groups.set(name, group);
    }
    return [...groups].map(([name, items]) => ({ severity, name, items }));
  });
}
