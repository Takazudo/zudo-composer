// One read of the whole project for everything the editor shows: the page
// tree, the lists, the map, search and the preview. Unsaved edits are laid
// over the saved records here, once, so every view agrees while someone types.

import { batch, computed, signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { ComponentCatalog } from "../../composer/model/types";
import { diagnoseContentEntryCompleteness } from "../../content/library";
import type { ContentEntryRecord, ContentEntryRef, ContentFieldDefinition, ContentModelRecord } from "../../content/model";
import { compileSiteProject } from "../../site-project/compiler/compiler";
import type { SiteProject } from "../../site-project/model/types";
import type { ProductionProviderIntegration, PublishedContent } from "../provider-integration";
import type { HostPresentation } from "../host-presentation";
import { changedFields, createEntryDrafts, withDrafts, type EntryDrafts, type EntryValues } from "./entry-drafts";
import { entryKey, entryRef } from "./entry-refs";
import { createPauses } from "./pauses";
import { siteIndexSteps, type SiteIndex } from "./site-index";
import { standInText } from "./stand-in";

export interface SiteData {
  readonly phase: ReadonlySignal<"loading" | "ready" | "failed">;
  /** Why the last read or compile failed; the last good data stays up. */
  readonly error: ReadonlySignal<string | null>;
  /** A failed read with the view's own wording when there is no diagnostic. */
  readFailure(fallback: string): string;
  /** Records as the project holds them. */
  readonly saved: ReadonlySignal<SiteProject | null>;
  /** Saved records with unsaved edits in place. */
  readonly working: ReadonlySignal<SiteProject | null>;
  /** What visitors see now; null where the host has no published site to compare with. */
  readonly published: ReadonlySignal<SiteProject | null>;
  readonly index: ReadonlySignal<SiteIndex | null>;
  /** The project the pages of `index` were made from. */
  readonly shown: ReadonlySignal<SiteProject | null>;
  /** The same for the site before any draft: what visitors see, or the saved records where that is unknown. */
  readonly original: ReadonlySignal<SiteIndex | null>;
  readonly drafts: EntryDrafts;
  /** Reads the project and follows later changes. Later calls do nothing. */
  start(): void;
  refresh(): Promise<void>;
  /** Resolves once the lists and pages show the values held now. */
  indexed(): Promise<void>;
  /** Shows a finished save at once, ahead of the next read. */
  applySaved(ref: ContentEntryRef, entry: ContentEntryRecord | null): void;
  /** Reads the published site again, after a publish. */
  refreshPublished(): Promise<void>;
  dispose(): void;
}

type SiteSource = Pick<ProductionProviderIntegration, "getCurrentSiteProject" | "subscribeChanges" | "watchPublishedContent"> & {
  readPublishedContent?: () => Promise<PublishedContent | null>;
};

export interface SiteDataOptions {
  readonly source: SiteSource;
  readonly catalog: ComponentCatalog;
  readonly manifest: ComponentPackManifest;
  readonly presentation: HostPresentation;
  /** Names the browser storage that holds this workspace's unsaved edits. */
  readonly draftScope: (project: SiteProject) => string;
  readonly drafts?: EntryDrafts;
}

const REFRESH_DELAY_MS = 40;

function savedEntry(project: SiteProject, ref: ContentEntryRef): ContentEntryRecord | undefined {
  return project.providers.content.find((provider) => provider.id === ref.providerId)?.entries
    .find((entry) => entry.modelId === ref.modelId && entry.id === ref.recordId);
}

/** The project with one Entry as a save left it, or without that Entry. */
function withSaved(project: SiteProject, ref: ContentEntryRef, entry: ContentEntryRecord | null): SiteProject {
  const isIt = (candidate: ContentEntryRecord) => candidate.modelId === ref.modelId && candidate.id === ref.recordId;
  return { ...project, providers: { ...project.providers, content: project.providers.content.map((provider) => {
    if (provider.id !== ref.providerId) return provider;
    if (!entry) return { ...provider, entries: provider.entries.filter((candidate) => !isIt(candidate)) };
    return { ...provider, entries: provider.entries.some(isIt) ? provider.entries.map((candidate) => (isIt(candidate) ? entry : candidate)) : [...provider.entries, entry] };
  }) } };
}

/** The site as visitors see it: only Entries change after the source is deployed. */
function withPublished(project: SiteProject, content: PublishedContent): SiteProject {
  return { ...project, providers: { ...project.providers, content: project.providers.content.map((provider) => ({ ...provider, entries: content.find(({ id }) => id === provider.id)?.entries ?? [] })) } };
}

/**
 * Empty texts as their field's name: all of a new Entry's, so it shows on the
 * page what goes where, and otherwise the ones it cannot be published without.
 */
function withNames(model: ContentModelRecord, entry: ContentEntryRecord, isNew: boolean, decisive: ReadonlySet<string>): ContentEntryRecord {
  const names = model.document.fields.flatMap((field) => {
    const name = (isNew || field.required) && !decisive.has(field.id) ? standInText(field, entry.values[field.id]) : undefined;
    return name === undefined ? [] : [[field.id, name]];
  });
  return names.length ? { ...entry, values: { ...entry.values, ...Object.fromEntries(names) } } : entry;
}

const neverPublished = (published: SiteProject | null, ref: ContentEntryRef) => published !== null && !savedEntry(published, ref);

/**
 * The project the way it would read once published: an Entry shows where the
 * site's own lists would place it, finished or not. Entries someone took
 * offline stay out.
 */
export function asPublished(project: SiteProject, published: SiteProject | null, unsaved: ReadonlySet<string> = new Set()): SiteProject {
  const isNew = (ref: ContentEntryRef) => unsaved.has(entryKey(ref)) || neverPublished(published, ref);
  const decisive = new Set(project.providers.mappings.flatMap(({ records }) => records.flatMap(({ document: { mode } }) => mode.kind === "collection" ? mode.query.conditions.map(({ fieldId }) => fieldId) : [])));
  return { ...project, providers: { ...project.providers, content: project.providers.content.map((provider) => {
    const models = new Map(provider.models.map((model) => [model.id, model]));
    const entries = provider.entries.map((entry) => {
      const model = models.get(entry.modelId);
      if (!model) return entry;
      if (entry.lifecycle === "published") return withNames(model, entry, false, decisive);
      return isNew(entryRef(provider.id, entry)) ? withNames(model, { ...entry, lifecycle: "published" }, true, decisive) : entry;
    });
    return entries.every((entry, at) => entry === provider.entries[at]) ? provider : { ...provider, entries };
  }) } };
}

/** The Entries that go out with the next publish and lack something, each with the fields to fill in. Those taken offline stay out, so they may lack anything. */
export function unfinishedEntries(project: SiteProject, published: SiteProject | null): ReadonlyMap<string, readonly ContentFieldDefinition[]> {
  const unfinished = new Map<string, readonly ContentFieldDefinition[]>();
  for (const { id, models, entries } of project.providers.content) for (const entry of entries) {
    const model = models.find((candidate) => candidate.id === entry.modelId);
    const ref = entryRef(id, entry);
    if (!model || !(entry.lifecycle === "published" || neverPublished(published, ref))) continue;
    const missing = new Set(diagnoseContentEntryCompleteness(model, entry).map(({ path, fieldId }) => path?.[0] ?? fieldId));
    if (missing.size) unfinished.set(entryKey(ref), model.document.fields.filter(({ id }) => missing.has(id)));
  }
  return unfinished;
}

export function createSiteData({ source, catalog, manifest, presentation, draftScope, drafts = createEntryDrafts() }: SiteDataOptions): SiteData {
  const phase = signal<"loading" | "ready" | "failed">("loading");
  // null means no failure; undefined means indexing failed without a diagnostic.
  const error = signal<string | null | undefined>(null);
  const saved = signal<SiteProject | null>(null);
  const published = signal<SiteProject | null>(null);
  const index = signal<SiteIndex | null>(null);
  const shown = signal<SiteProject | null>(null);
  const original = signal<SiteIndex | null>(null);
  const working = computed(() => saved.value && withDrafts(saved.value, drafts.drafts.value));
  let started = false;
  let disposed = false;
  let reading: Promise<void> | null = null;
  let again = false;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let indexTimer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  let cost = 0;
  let originalOf: SiteProject | null = null;
  let publishedContent: PublishedContent | null = null;
  let publishedUnread = source.readPublishedContent !== undefined;
  let publishedRun = 0;
  let indexing = false;
  const waiting: (() => void)[] = [];
  const stops: (() => void)[] = [];
  /** What saves were answered with since the last read of the project began. That read may show the Entries as they were before. */
  const answered = new Map<string, { readonly ref: ContentEntryRef; readonly entry: ContentEntryRecord | null }>();

  /** `made` is what the pages are made from; the lists always read `project`. Null once `wanted` says that newer values have taken over. */
  const readPages = async (project: SiteProject, made: SiteProject, wanted: () => boolean): Promise<SiteIndex | null> => {
    const breathe = createPauses();
    const superseded = new Error("Newer values are read instead.");
    const pause = async () => { await breathe(); if (!wanted()) throw superseded; };
    try {
      const compiled = await compileSiteProject(made, { componentCatalog: catalog, policy: "authoring-preview", unfinishedEntries: true, withoutSource: true, pause });
      const steps = siteIndexSteps({
        project, published: published.value ?? saved.value, manifest,
        routes: compiled.status === "ready" ? compiled.build.routes : compiled.routes,
        diagnostics: compiled.status === "ready" ? [] : compiled.diagnostics,
        components: presentation.components, entries: presentation.entries, lists: presentation.lists, typeOrder: presentation.types, pageMetadata: presentation.pageMetadata, site: presentation.site,
      });
      for (;;) {
        const step = steps.next();
        if (step.done) return wanted() ? step.value : null;
        await pause();
      }
    } catch (cause) {
      if (wanted()) throw cause;
      return null;
    }
  };
  const indexOriginal = async () => {
    const project = published.value ?? saved.value;
    if (!project || project === originalOf) return;
    originalOf = project;
    const wanted = () => !disposed && originalOf === project;
    try {
      const next = await readPages(project, project, wanted);
      if (next) original.value = next;
    } catch { originalOf = null; }
  };
  const reindex = async () => {
    const ticket = ++run;
    const project = working.value;
    if (!project) return;
    indexing = true;
    const began = performance.now();
    try {
      const unsaved = new Set([...drafts.drafts.value.values()].filter((draft) => draft.base === null).map((draft) => draft.key));
      const made = asPublished(project, published.value, unsaved);
      const next = await readPages(project, made, () => ticket === run && !disposed);
      if (!next) return;
      cost = performance.now() - began;
      batch(() => { index.value = next; shown.value = made; phase.value = "ready"; error.value = null; });
      void indexOriginal();
    } catch (cause) {
      batch(() => {
        error.value = cause instanceof Error ? cause.message : undefined;
        if (!index.value) phase.value = "failed";
      });
    } finally {
      if (ticket === run && indexTimer === undefined) { indexing = false; for (const done of waiting.splice(0)) done(); }
    }
  };
  // A large site waits a little longer, so that it is not read again for every letter.
  const scheduleIndex = (delay: number) => {
    indexing = true;
    clearTimeout(indexTimer);
    indexTimer = setTimeout(() => { indexTimer = undefined; void reindex(); }, delay);
  };
  const followSaved = (project: SiteProject, atStart?: EntryDrafts["drafts"]["value"]) => {
    for (const draft of drafts.drafts.value.values()) {
      // A read can still see the pre-write values, including a blank first
      // record. Only the save result can rebase edits made during that write.
      if (drafts.isSending(draft.key)) continue;
      // An unanswered write replaces the draft even if the text is unchanged.
      // Never reconcile it against a read that predates that transition.
      if (atStart && draft.submitted && atStart.get(draft.key) !== draft) continue;
      const entry = savedEntry(project, draft.ref);
      if (!entry) continue;
      // The old record can match a later clear or reversion while the write
      // is still outstanding. Only the submitted values establish its base.
      if (draft.submitted) {
        // A field write does not claim the rest of the record. Older drafts
        // without a field list still require a complete match.
        const different = changedFields(entry.values, draft.submitted);
        if (!different.some((id) => !draft.submittedFields || draft.submittedFields.includes(id))) {
          drafts.rebase(draft.key, entry.values);
        }
        continue;
      }
      if (draft.base === null) {
        if (changedFields(entry.values, draft.values).length === 0) drafts.discard(draft.key);
        continue;
      }
      const elsewhere = new Set(changedFields(draft.base, entry.values));
      if (elsewhere.size === 0) continue;
      const clash = changedFields(draft.base, draft.values).some((id) => elsewhere.has(id) && changedFields(pick(entry.values, id), pick(draft.values, id)).length > 0);
      if (!clash) drafts.rebase(draft.key, entry.values);
    }
  };
  const read = async () => {
    const scope = saved.value && draftScope(saved.value);
    const atStart = drafts.drafts.value;
    answered.clear();
    const result = await source.getCurrentSiteProject({ flushSessions: false });
    if (disposed) return;
    if (result.status !== "ready") {
      batch(() => { error.value = result.error.message; if (!saved.value) phase.value = "failed"; });
      return;
    }
    const project = [...answered.values()].reduce((held, { ref, entry }) => withSaved(held, ref, entry), result.project);
    batch(() => {
      const next = draftScope(project);
      drafts.open(next);
      followSaved(project, next === scope ? atStart : undefined);
      saved.value = project;
      if (publishedContent && !published.value) published.value = withPublished(project, publishedContent);
    });
    if (publishedUnread) void refreshPublished();
    await reindex();
  };
  const refresh = (): Promise<void> => {
    if (reading) { again = true; return reading; }
    reading = (async () => {
      do { again = false; await read(); } while (again && !disposed);
    })().finally(() => { reading = null; });
    return reading;
  };
  const refreshPublished = async () => {
    if (!source.readPublishedContent) return;
    publishedUnread = false;
    const ticket = ++publishedRun;
    try {
      const content = await source.readPublishedContent();
      if (ticket !== publishedRun || (content && content === publishedContent && published.value)) return;
      publishedContent = content;
    } catch {
      if (ticket === publishedRun) publishedUnread = true;
      return;
    }
    if (disposed || !saved.value) return;
    published.value = publishedContent && withPublished(saved.value, publishedContent);
    scheduleIndex(0);
  };
  return {
    phase, saved, working, published, index, shown, original, drafts,
    error: computed(() => error.value === undefined ? "The pages could not be read." : error.value),
    readFailure: (fallback) => error.value || fallback,
    start() {
      if (started || disposed) return;
      started = true;
      stops.push(drafts.subscribe(() => { if (saved.value) scheduleIndex(Math.min(300, Math.max(30, cost * 3))); }));
      stops.push(source.subscribeChanges((channel) => {
        if (channel === "sessions") return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => void refresh(), REFRESH_DELAY_MS);
      }));
      if (source.watchPublishedContent) stops.push(source.watchPublishedContent(() => void refreshPublished()));
      void refreshPublished();
      void refresh();
    },
    refresh,
    refreshPublished,
    indexed: () => new Promise((resolve) => { if (indexing) waiting.push(resolve); else resolve(); }),
    applySaved(ref, entry) {
      const project = saved.value;
      if (!project) return;
      answered.set(entryKey(ref), { ref, entry });
      batch(() => {
        saved.value = withSaved(project, ref, entry);
        if (entry) drafts.rebase(entryKey(ref), entry.values); else drafts.discard(entryKey(ref));
      });
      scheduleIndex(0);
    },
    dispose() {
      disposed = true;
      for (const done of waiting.splice(0)) done();
      clearTimeout(refreshTimer);
      clearTimeout(indexTimer);
      for (const stop of stops) stop();
      drafts.dispose();
    },
  };
}

function pick(values: EntryValues, id: string): EntryValues {
  return Object.hasOwn(values, id) ? { [id]: values[id]! } : {};
}
