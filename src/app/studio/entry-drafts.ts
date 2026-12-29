// Edits that are typed but not saved. They live in this browser only: typing
// never writes to the project, and closing the editor, moving to another page
// or reloading keeps them until "Save draft" or a deliberate discard.

import { signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { sameEditorialValue } from "../../content/editorial/differences";
import { createContentEntryRecord } from "../../content/library";
import type { ContentEntryRecord, ContentEntryRef } from "../../content/model";
import type { SiteProject } from "../../site-project/model/types";
import { entryKey, entryRef, parseEntryKey } from "./entry-refs";

export type EntryValues = ContentEntryRecord["values"];

export interface EntryDraft {
  readonly key: string;
  readonly ref: ContentEntryRef;
  /** Saved values when editing began; null while the Entry has never been saved. */
  readonly base: EntryValues | null;
  readonly values: EntryValues;
  /** An unanswered write. A later edit can equal the old base and still be intentional. */
  readonly submitted?: EntryValues;
  /** Only these fields were written or cleared. The rest can change elsewhere. */
  readonly submittedFields?: readonly string[];
  readonly updatedAt: string;
}

export interface EntryDrafts {
  readonly drafts: ReadonlySignal<ReadonlyMap<string, EntryDraft>>;
  /** False once the browser refused to keep drafts; they then last as long as this tab. */
  readonly stored: ReadonlySignal<boolean>;
  /** Loads the drafts kept for one workspace. Later calls with the same scope do nothing. */
  open(scope: string): void;
  get(key: string): EntryDraft | undefined;
  /** Replaces the values being edited. Values equal to the saved ones are no draft at all. */
  edit(ref: ContentEntryRef, saved: EntryValues | null, values: EntryValues): void;
  /** Starts an Entry that exists only here until it is saved. */
  create(providerId: string, modelId: string, values: EntryValues): ContentEntryRef;
  discard(key: string): void;
  discardAll(): void;
  /** The values on their way to the project, until `null` ends it. An edit back to the text before them still counts then. */
  sending(key: string, values: EntryValues | null): void;
  /** Persist the outgoing snapshot before the write can outlive this tab. */
  dispatch(key: string, values: EntryValues, fields: readonly string[]): void;
  isSending(key: string): boolean;
  unconfirmed(key: string): void;
  /** The saved values changed underneath: keep the typed fields, take the rest. */
  rebase(key: string, saved: EntryValues): void;
  /** Calls back after every change, including one made in another tab. */
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

const PREFIX = "zudo-composer:entry-draft:";

export function changedFields(base: EntryValues | null, values: EntryValues): string[] {
  const before = base ?? {};
  return [...new Set([...Object.keys(before), ...Object.keys(values)])].filter((id) => !sameEditorialValue(before[id], values[id]));
}

/** A reversion after submission must still take part in conflict detection. */
export function editedFields(draft: EntryDraft): string[] {
  const mine = changedFields(draft.base, draft.values);
  return draft.submitted ? [...new Set([...mine, ...changedFields(draft.submitted, draft.values)])] : mine;
}

/** `values` with the named fields as `from` has them. */
export function withFields(values: EntryValues, from: EntryValues, ids: readonly string[]): EntryValues {
  const next = { ...values };
  for (const id of ids) { if (Object.hasOwn(from, id)) next[id] = from[id]!; else delete next[id]; }
  return next;
}

function record(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDraft(key: string, text: string | null): EntryDraft | null {
  const ref = parseEntryKey(key);
  if (!ref || !text) return null;
  try {
    const value = JSON.parse(text) as { version?: unknown; base?: unknown; values?: unknown; submitted?: unknown; submittedFields?: unknown; updatedAt?: unknown };
    if (value.version !== 1 || !record(value.values) || !(value.base === null || record(value.base))) return null;
    const fields = value.submittedFields;
    const submittedFields = Array.isArray(fields) && fields.length && fields.every((id) => typeof id === "string") ? fields : undefined;
    return { key, ref, base: value.base, values: value.values, submittedFields, submitted: record(value.submitted) ? value.submitted : undefined, updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "" };
  } catch {
    return null;
  }
}

export function createEntryDrafts(storage: () => Storage | null = () => window.localStorage): EntryDrafts {
  const drafts = signal<ReadonlyMap<string, EntryDraft>>(new Map());
  const stored = signal(true);
  const listeners = new Set<() => void>();
  const sent = new Map<string, { values: EntryValues; fields?: readonly string[] }>();
  let scope: string | null = null;
  const publish = (next: ReadonlyMap<string, EntryDraft>) => { drafts.value = next; for (const listener of listeners) listener(); };
  const area = (): Storage | null => { try { return storage(); } catch { return null; } };
  const prefix = () => `${PREFIX}${scope}:`;
  const write = (key: string, draft: EntryDraft | null) => {
    if (scope === null) return;
    const target = area();
    try {
      if (!target) throw new Error("No browser storage.");
      // One storage key per Entry, so two tabs editing different Entries never overwrite each other.
      // A reload can end the tab before a write returns. Include the pending
      // values with edits so a reversion to the old base survives that reload.
      const outgoing = sent.get(key);
      if (draft) target.setItem(prefix() + key, JSON.stringify({
        version: 1, base: draft.base, values: draft.values, updatedAt: draft.updatedAt,
        submitted: outgoing?.values ?? draft.submitted, submittedFields: outgoing?.fields ?? draft.submittedFields,
      }));
      else target.removeItem(prefix() + key);
      stored.value = true;
    } catch { stored.value = false; }
  };
  const set = (key: string, draft: EntryDraft | null) => {
    if (!draft && !drafts.value.has(key)) return;
    const next = new Map(drafts.value);
    if (draft) next.set(key, draft); else next.delete(key);
    write(key, draft);
    publish(next);
  };
  const external = (event: StorageEvent) => {
    if (scope === null || !event.key?.startsWith(prefix())) return;
    const key = event.key.slice(prefix().length);
    const next = new Map(drafts.value);
    const draft = parseDraft(key, event.newValue);
    if (draft) next.set(key, draft); else next.delete(key);
    publish(next);
  };
  if (typeof window !== "undefined") window.addEventListener("storage", external);
  return {
    drafts,
    stored,
    open(next) {
      if (scope === next) return;
      scope = next;
      const loaded = new Map<string, EntryDraft>();
      const target = area();
      try {
        for (let at = 0; target && at < target.length; at += 1) {
          const name = target.key(at);
          if (!name?.startsWith(prefix())) continue;
          const draft = parseDraft(name.slice(prefix().length), target.getItem(name));
          if (draft) loaded.set(draft.key, draft);
        }
      } catch { stored.value = false; }
      publish(loaded);
    },
    get: (key) => drafts.value.get(key),
    edit(ref, saved, values) {
      const key = entryKey(ref);
      const previous = drafts.value.get(key);
      const base = previous ? previous.base : saved;
      const submitted = previous?.submitted;
      const same = base !== null && !submitted && !sent.has(key) && changedFields(base, values).length === 0;
      set(key, same ? null : { key, ref, base, values, submitted, submittedFields: previous?.submittedFields, updatedAt: new Date().toISOString() });
    },
    create(providerId, modelId, values) {
      const ref = entryRef(providerId, createContentEntryRecord(modelId, {}, {}));
      const key = entryKey(ref);
      set(key, { key, ref, base: null, values, updatedAt: new Date().toISOString() });
      return ref;
    },
    discard: (key) => set(key, null),
    discardAll() { for (const key of [...drafts.value.keys()]) set(key, null); },
    sending(key, values) {
      if (values) { sent.set(key, { values }); return; }
      const draft = drafts.value.get(key);
      sent.delete(key);
      if (draft?.base && editedFields(draft).length === 0) set(key, null);
      else if (draft) write(key, draft);
    },
    dispatch(key, values, fields) {
      sent.set(key, { values, fields });
      const draft = drafts.value.get(key);
      if (draft) write(key, draft);
    },
    isSending: (key) => sent.has(key),
    unconfirmed(key) {
      const outgoing = sent.get(key), draft = drafts.value.get(key);
      sent.delete(key);
      if (draft && outgoing) set(key, { ...draft, submitted: outgoing.values, submittedFields: outgoing.fields });
    },
    rebase(key, saved) {
      const draft = drafts.value.get(key);
      if (!draft) return;
      const sending = sent.get(key)?.values;
      const snapshot = sending ?? draft.submitted ?? draft.base;
      const values = withFields(saved, draft.values, changedFields(snapshot, draft.values));
      const later = changedFields(saved, values);
      // A recovered write can include remote edits the author never saw.
      // Keep the original comparison point for fields edited since submission.
      const base = !sending && draft.submitted ? withFields(saved, draft.submitted, later) : saved;
      set(key, later.length ? { key, ref: draft.ref, base, values, updatedAt: draft.updatedAt } : null);
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispose() { listeners.clear(); if (typeof window !== "undefined") window.removeEventListener("storage", external); },
  };
}

/** The project as it reads with unsaved edits in place. Entries that were never saved join as drafts. */
export function withDrafts(project: SiteProject, drafts: ReadonlyMap<string, EntryDraft>): SiteProject {
  if (drafts.size === 0) return project;
  const byProvider = new Map<string, EntryDraft[]>();
  for (const draft of drafts.values()) byProvider.set(draft.ref.providerId, [...byProvider.get(draft.ref.providerId) ?? [], draft]);
  return { ...project, providers: { ...project.providers, content: project.providers.content.map((provider) => {
    const own = byProvider.get(provider.id);
    if (!own) return provider;
    const values = new Map(own.map((draft) => [`${draft.ref.modelId}/${draft.ref.recordId}`, draft]));
    const entries = provider.entries.map((entry) => {
      const draft = values.get(`${entry.modelId}/${entry.id}`);
      if (!draft) return entry;
      values.delete(`${entry.modelId}/${entry.id}`);
      return { ...entry, values: draft.values };
    });
    for (const draft of values.values()) {
      if (draft.base !== null || !provider.models.some((model) => model.id === draft.ref.modelId)) continue;
      entries.push({ ...createContentEntryRecord(draft.ref.modelId, draft.values, { id: draft.ref.recordId, timestamp: draft.updatedAt }) });
    }
    return { ...provider, entries };
  }) } };
}
