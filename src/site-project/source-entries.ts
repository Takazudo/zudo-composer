// The rules for taking an Entry offline, into the trash and back, on a project
// whose pages are written in code. Local authoring and the demos share them.

import { EditorialError } from "../content/editorial/types";
import { createContentEntryRecord } from "../content/library";
import type { ContentEntryRecord, ContentEntryRef } from "../content/model";
import type { SiteProject } from "./model";

export interface SourceEntryUse {
  domain: "compositions" | "content" | "mappings" | "sitemaps" | "collectionAttachments";
  recordId: string;
  label: string;
  /** Set when another Entry's values name it, not the site's source code. */
  entry?: ContentEntryRef;
}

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
  for (const provider of project.providers.compositions) for (const record of provider.records) if (mentions(record, entry)) add("compositions", record.id, `Page design "${recordLabel(record)}"`);
  for (const provider of project.providers.mappings) for (const record of provider.records) {
    if (mentions(record, entry) || showsSoleEntry(record.document, entry)) add("mappings", record.id, `Content rule "${recordLabel(record)}"`);
  }
  for (const provider of project.providers.sitemaps) for (const record of provider.records) if (mentions(record, entry)) add("sitemaps", record.id, `Sitemap "${recordLabel(record)}"`);
  for (const provider of project.providers.content) {
    for (const model of provider.models) if (mentions(model, entry)) add("content", model.id, `Content type "${recordLabel(model)}"`);
    for (const record of provider.entries) {
      if (provider.id === entry.providerId && record.modelId === entry.modelId && record.id === entry.recordId) continue;
      if (!mentions(record.values, entry)) continue;
      uses.push({
        domain: "content", recordId: record.id, entry: { providerId: provider.id, modelId: record.modelId, recordId: record.id },
        label: `Entry "${record.id}" in ${recordLabel(provider.models.find(model => model.id === record.modelId) ?? { id: record.modelId })}`,
      });
    }
  }
  project.collectionAttachments.forEach((attachment, index) => { if (mentions(attachment, entry)) add("collectionAttachments", String(index), `Attached list ${index + 1}`); });
  return uses;
}

export interface EntryStep { readonly entry: ContentEntryRef; readonly expectedGeneration: number }

export function checkedEntryRef(input: { entry?: Partial<ContentEntryRef> } | undefined): ContentEntryRef {
  const { providerId, modelId, recordId } = input?.entry ?? {};
  if (![providerId, modelId, recordId].every((value) => typeof value === "string" && value)) throw new EditorialError("invalid-request", "Choose a saved entry.");
  return { providerId, modelId, recordId } as ContentEntryRef;
}

function entryInState(project: SiteProject, input: EntryStep, action: string, state: ContentEntryRecord["lifecycle"], wrongState: string): ContentEntryRecord {
  const entry = checkedEntryRef(input);
  if (!Number.isSafeInteger(input.expectedGeneration)) throw new EditorialError("invalid-request", "Choose a saved entry.");
  const record = project.providers.content.find((row) => row.id === entry.providerId)
    ?.entries.find((row) => row.modelId === entry.modelId && row.id === entry.recordId);
  if (!record) throw new EditorialError("not-found", "Entry is unavailable.");
  if (record.generation !== input.expectedGeneration) throw new EditorialError("revision-conflict", `Entry changed. Reopen it before ${action}.`);
  if (record.lifecycle !== state) throw new EditorialError("invalid-request", wrongState);
  return record;
}

function unusedEntry(project: SiteProject, input: EntryStep, action: string, state: ContentEntryRecord["lifecycle"], wrongState: string): ContentEntryRecord {
  const record = entryInState(project, input, action, state, wrongState);
  const uses = sourceEntryUses(project, checkedEntryRef(input));
  if (uses.length) throw new EditorialError("forbidden", `Still used by ${uses.map((use) => use.label).join(", ")}. Remove those references in the site source first.`);
  return record;
}

/** The published Entry, once nothing names it: a release never ships a dangling reference. */
export function unpublishableEntry(project: SiteProject, input: EntryStep): ContentEntryRecord {
  return unusedEntry(project, input, "unpublishing", "published", "Entry is not published.");
}

/** The Entry that was taken offline, on its way back to the site. */
export function republishableEntry(project: SiteProject, input: EntryStep): ContentEntryRecord {
  return entryInState(project, input, "publishing it again", "draft", "Entry is published already.");
}

/** The unpublished, unused Entry. Its newest revision keeps the values for restore. */
export function trashableEntry(project: SiteProject, input: EntryStep): ContentEntryRecord {
  return unusedEntry(project, input, "moving it to trash", "draft", "Unpublish the entry before moving it to trash.");
}

export interface RemovedEntry { readonly id: string; readonly entry: ContentEntryRef; readonly values: unknown }

/** The trashed Entry as a draft again, with the values it was trashed with. */
export function restoredEntry(project: SiteProject, input: { entry: ContentEntryRef; revisionId: string }, removed: readonly RemovedEntry[], createLimits: Readonly<Record<string, number>> | undefined): ContentEntryRecord {
  const entry = checkedEntryRef(input);
  if (typeof input.revisionId !== "string" || !input.revisionId) throw new EditorialError("invalid-request", "Choose a trashed entry.");
  const provider = project.providers.content.find((row) => row.id === entry.providerId);
  const model = provider?.models.find((row) => row.id === entry.modelId);
  if (!provider || !model) throw new EditorialError("not-found", "The entry's content type no longer exists.");
  if (provider.entries.some((row) => row.id === entry.recordId)) throw new EditorialError("invalid-request", "The entry is not in trash.");
  const latest = removed.find((revision) => revision.entry.recordId === entry.recordId);
  if (!latest || latest.id !== input.revisionId || latest.entry.providerId !== entry.providerId) throw new EditorialError("revision-conflict", "Trash changed. Reopen it before restoring.");
  const count = provider.entries.filter((row) => row.modelId === model.id).length;
  const limit = createLimits && Object.hasOwn(createLimits, model.id) ? createLimits[model.id] : undefined;
  if ((model.document.kind === "single" && count > 0) || (limit !== undefined && count >= limit)) throw new EditorialError("forbidden", `${model.document.name} has no room for another entry.`);
  return createContentEntryRecord(model.id, latest.values as ContentEntryRecord["values"], { id: entry.recordId });
}
