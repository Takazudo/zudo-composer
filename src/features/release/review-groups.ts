import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRecord, ContentModelRecord } from "../../content";
import { contentEntryLabel } from "../content/presentation";
import type { ReleaseChange, ReleaseCheck, ReleasePlan } from "../../site-project/api/types";
import { canonicalStringifyJson, compareUnicodeCodePoints } from "../../site-project/model/canonical";
import type { SiteProject } from "../../site-project/model";

/** The resource a check or change belongs to; `domain` uses the plan's change vocabulary. */
export interface ReleaseOwner { readonly domain: string; readonly providerId: string; readonly recordId: string }

/** A source link target: an owner, optionally narrowed to one Content field. */
export type ReleaseSourceTarget = ReleaseChange & { readonly fieldId?: string };

export interface ReleaseFieldDiff {
  readonly key: string;
  readonly label: string;
  readonly before: string | null;
  readonly after: string | null;
  /** Set for Content Entry values, so a diff row can open the exact field. */
  readonly fieldId?: string;
}

export interface ReleaseOwnerGroup {
  readonly key: string;
  readonly owner: ReleaseOwner;
  readonly kindLabel: string;
  readonly label: string;
  readonly change: ReleaseChange["kind"] | null;
  /** Blocking checks first, each in plan order. */
  readonly checks: readonly ReleaseCheck[];
  readonly blocking: number;
  readonly fields: readonly ReleaseFieldDiff[];
  readonly source: ReleaseSourceTarget;
}

const ORDER = ["content-model", "content-entry", "mappings", "sitemaps", "compositions", "assets", "toolchain", "project"];
const KIND_LABELS: Readonly<Record<string, string>> = {
  "content-model": "Content model", "content-entry": "Content entry", mappings: "Mapping", sitemaps: "Sitemap",
  compositions: "Composition", assets: "Asset", toolchain: "Toolchain", project: "Project",
};
const VALUE_LIMIT = 160;
const FIELD_LIMIT = 40;

const json = (value: unknown) => canonicalStringifyJson(value as JsonValue);
const PROJECT_OWNER: ReleaseOwner = { domain: "project", providerId: "project", recordId: "" };
const quoted = String.raw`"(?:[^"\\]|\\.)*"`;
const SELECTOR = new RegExp(String.raw`^\$\["providers"\]\[(${quoted})\]\[\?\(@\.id==(${quoted})\)\]\[(${quoted})\]\[\?\(@\.id==(${quoted})\)\]`, "u");
const INDEXED = /^\$\.providers\.(\w+)\[(\d+)\](?:\.(records|models|entries)\[(\d+)\])?/u;

/**
 * Attribute a release check to the resource that owns it, from the path
 * formats the planner already emits: compiler JSONPath selectors, validator
 * index paths (resolved against the candidate), Content graph tuples and the
 * Asset lock. Anything else belongs to the project itself.
 */
export function releaseCheckOwner(check: ReleaseCheck, candidate: SiteProject): ReleaseOwner {
  const { path } = check;
  const selected = SELECTOR.exec(path);
  if (selected) {
    const [domain, providerId, collection, recordId] = selected.slice(1).map((part) => JSON.parse(part!) as string);
    return { domain: domain === "content" ? (collection === "models" ? "content-model" : "content-entry") : domain!, providerId: providerId!, recordId: recordId! };
  }
  const indexed = INDEXED.exec(path);
  if (indexed) {
    const [, domain, providerIndex, collection, recordIndex] = indexed;
    const providers = (candidate.providers as unknown as Record<string, { id: string; records?: { id: string }[]; models?: { id: string }[]; entries?: { id: string }[] }[]>)[domain!];
    const provider = providers?.[Number(providerIndex)];
    if (!provider) return PROJECT_OWNER;
    const record = collection ? provider[collection as "records"]?.[Number(recordIndex)] : undefined;
    const kind = domain === "content" ? (collection === "models" ? "content-model" : "content-entry") : domain!;
    return { domain: kind, providerId: provider.id, recordId: record?.id ?? "" };
  }
  if (path.startsWith("[")) {
    try {
      const [providerId, recordId] = JSON.parse(path) as [unknown, unknown];
      if (typeof providerId === "string" && typeof recordId === "string") {
        const provider = candidate.providers.content.find(({ id }) => id === providerId);
        const isModel = !provider?.entries.some(({ id }) => id === recordId) && provider?.models.some(({ id }) => id === recordId);
        return { domain: isModel ? "content-model" : "content-entry", providerId, recordId };
      }
    } catch { /* Not a Content graph tuple. */ }
  }
  if (path.startsWith("$.assetLock")) return { domain: "assets", providerId: "assets", recordId: "" };
  return PROJECT_OWNER;
}

/** Group a reviewed plan by owning resource, with before/after values where the baseline has them. */
export function groupReleaseReview(plan: ReleasePlan, baseline: SiteProject | null): ReleaseOwnerGroup[] {
  const groups = new Map<string, { owner: ReleaseOwner; change: ReleaseChange["kind"] | null; checks: ReleaseCheck[] }>();
  const at = (owner: ReleaseOwner) => {
    const key = json([owner.domain, owner.providerId, owner.recordId]);
    let group = groups.get(key);
    if (!group) groups.set(key, group = { owner, change: null, checks: [] });
    return group;
  };
  for (const change of plan.changes) at({ domain: change.domain, providerId: change.providerId, recordId: change.recordId }).change = change.kind;
  for (const check of plan.checks) at(releaseCheckOwner(check, plan.candidate)).checks.push(check);
  return [...groups.entries()].map(([key, { owner, change, checks }]): ReleaseOwnerGroup => {
    const ordered = [...checks.filter(({ severity }) => severity === "blocking"), ...checks.filter(({ severity }) => severity !== "blocking")];
    return {
      key, owner, change, checks: ordered,
      blocking: ordered.filter(({ severity }) => severity === "blocking").length,
      kindLabel: KIND_LABELS[owner.domain] ?? owner.domain,
      label: ownerLabel(owner, plan.candidate, baseline),
      fields: change === null ? [] : fieldDiffs(owner, baseline, plan.candidate),
      source: { domain: owner.domain, providerId: owner.providerId, recordId: owner.recordId, kind: change ?? "changed" },
    };
  }).sort((a, b) => (b.blocking > 0 ? 1 : 0) - (a.blocking > 0 ? 1 : 0)
    || rank(a.owner.domain) - rank(b.owner.domain)
    || compareUnicodeCodePoints(a.label, b.label)
    || compareUnicodeCodePoints(a.key, b.key));
}

function rank(domain: string): number { const index = ORDER.indexOf(domain); return index < 0 ? ORDER.length : index; }

function findContent(project: SiteProject | null, owner: ReleaseOwner) {
  const provider = project?.providers.content.find(({ id }) => id === owner.providerId);
  const entry = owner.domain === "content-entry" ? provider?.entries.find(({ id }) => id === owner.recordId) : undefined;
  const model = owner.domain === "content-model" ? provider?.models.find(({ id }) => id === owner.recordId) : provider?.models.find(({ id }) => id === entry?.modelId);
  return { entry, model };
}

function findRecord(project: SiteProject | null, owner: ReleaseOwner): { document: { name?: string } & Record<string, unknown> } | undefined {
  if (!project || !["compositions", "mappings", "sitemaps"].includes(owner.domain)) return undefined;
  const providers = project.providers[owner.domain as "compositions" | "mappings" | "sitemaps"] as readonly { id: string; records: readonly { id: string; document: unknown }[] }[];
  return providers.find(({ id }) => id === owner.providerId)?.records.find(({ id }) => id === owner.recordId) as { document: { name?: string } & Record<string, unknown> } | undefined;
}

function ownerLabel(owner: ReleaseOwner, candidate: SiteProject, baseline: SiteProject | null): string {
  if (owner.domain === "project") return candidate.name;
  if (owner.domain === "toolchain") return owner.recordId;
  if (owner.domain === "assets") return owner.recordId ? `${owner.providerId} / ${owner.recordId}` : "Asset lock";
  if (!owner.recordId) return owner.providerId;
  if (owner.domain === "content-entry" || owner.domain === "content-model") {
    const current = findContent(candidate, owner);
    const { entry, model } = current.entry || current.model ? current : findContent(baseline, owner);
    if (entry) return `${model?.document.name ?? entry.modelId} / ${contentEntryLabel(entry, model?.document.fields ?? [])}`;
    if (model) return model.document.name;
  }
  const record = findRecord(candidate, owner) ?? findRecord(baseline, owner);
  return typeof record?.document.name === "string" ? record.document.name : owner.recordId;
}

function fieldDiffs(owner: ReleaseOwner, baseline: SiteProject | null, candidate: SiteProject): ReleaseFieldDiff[] {
  let diffs: ReleaseFieldDiff[] = [];
  if (owner.domain === "content-entry") {
    const before = findContent(baseline, owner), after = findContent(candidate, owner);
    const fields = (after.model ?? before.model)?.document.fields ?? [];
    diffs = compareMaps(entryValues(before.entry), entryValues(after.entry), (key) => key === "lifecycle" ? "Lifecycle" : fields.find(({ id }) => id === key)?.label ?? key)
      .map((diff) => diff.key === "lifecycle" ? diff : { ...diff, fieldId: diff.key });
  } else if (owner.domain === "content-model") {
    diffs = compareMaps(modelParts(findContent(baseline, owner).model), modelParts(findContent(candidate, owner).model), (key) => key);
  } else if (owner.domain === "project") {
    diffs = compareMaps(projectParts(baseline), projectParts(candidate), (key) => key);
  } else if (["compositions", "mappings", "sitemaps"].includes(owner.domain)) {
    diffs = compareMaps(findRecord(baseline, owner)?.document, findRecord(candidate, owner)?.document, (key) => key);
  }
  return diffs.slice(0, FIELD_LIMIT);
}

function entryValues(entry: ContentEntryRecord | undefined): Record<string, unknown> | undefined {
  return entry ? { lifecycle: entry.lifecycle, ...entry.values } : undefined;
}

function modelParts(model: ContentModelRecord | undefined): Record<string, unknown> | undefined {
  if (!model) return undefined;
  const { fields, ...rest } = model.document;
  return { ...rest, ...Object.fromEntries(fields.map((field) => [`field “${field.label}”`, field])) };
}

function projectParts(project: SiteProject | null): Record<string, unknown> | undefined {
  return project ? { name: project.name, activeSitemap: project.activeSitemap, collectionAttachments: project.collectionAttachments, componentPack: project.componentPack } : undefined;
}

function compareMaps(before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined, label: (key: string) => string): ReleaseFieldDiff[] {
  if (!before && !after) return [];
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  return keys.flatMap((key) => {
    const a = before && key in before ? before[key] : undefined, b = after && key in after ? after[key] : undefined;
    if (a !== undefined && b !== undefined && json(a) === json(b)) return [];
    return [{ key, label: label(key), before: present(a), after: present(b) }];
  });
}

function present(value: unknown): string | null {
  if (value === undefined) return null;
  const text = typeof value === "string" ? value : json(value).trimEnd();
  return text.length > VALUE_LIMIT ? `${text.slice(0, VALUE_LIMIT - 1)}…` : text;
}
