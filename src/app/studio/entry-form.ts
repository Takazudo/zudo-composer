// The Entry open in the editor: its values while they are typed, what is
// unfinished or wrong about them, and what the change does to the site.

import { batch, computed, signal, type ReadonlySignal, type Scope } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { memo } from "../../components/reactive";
import { sameEditorialValue } from "../../content/editorial/differences";
import type { ContentEntryRecord, ContentEntryRef } from "../../content/model";
import { titlePart } from "../../site-project/page-head";
import type { SaveState } from "./entry-actions";
import { changedFields, type EntryValues } from "./entry-drafts";
import { affectedPlaces, placementNote, unshownNote } from "./entry-notes";
import { entryKey, parseEntryKey, projectEntry, typeKey } from "./entry-refs";
import { entryText, entryTextFields } from "./entry-text";
import { fieldProblems, problemSummary, titleSuffix, type FieldProblem } from "./field-problems";
import { entriesNow, nextOrder } from "./new-entry";
import type { EntryInfo, Placement, TypeInfo } from "./site-index";
import type { StudioState } from "./studio-state";

export interface EntryForm {
  readonly key: string;
  readonly ref: ContentEntryRef;
  readonly type: TypeInfo;
  /** What the lists and the preview know about it; a moment behind the typing. */
  readonly info: ReadonlySignal<EntryInfo | undefined>;
  readonly record: ReadonlySignal<ContentEntryRecord | undefined>;
  /** What visitors see now; null for an Entry they do not see. */
  readonly live: ReadonlySignal<EntryValues | null>;
  /** Neither saved nor being written: it was removed elsewhere, or the address names nothing. */
  readonly missing: ReadonlySignal<boolean>;
  /** Started here and never saved. */
  readonly fresh: ReadonlySignal<boolean>;
  readonly values: ReadonlySignal<EntryValues>;
  readonly dirty: ReadonlySignal<boolean>;
  /** Visitors see something else than these values, or nothing yet. */
  readonly edited: ReadonlySignal<boolean>;
  readonly title: ReadonlySignal<string>;
  readonly problems: ReadonlySignal<readonly FieldProblem[]>;
  /** The places these values change. */
  readonly affected: ReadonlySignal<readonly Placement[]>;
  /** What to know before saving, the most important first. */
  readonly notes: ReadonlySignal<readonly string[]>;
  readonly writing: ReadonlySignal<SaveState | undefined>;
  /** How far these values got. "saved": stored, in a project that cannot say what visitors see. */
  readonly stage: ReadonlySignal<"unsaved" | "unconfirmed" | "saving" | "draft" | "saved" | "published" | "offline">;
  value(fieldId: string): ReadonlySignal<JsonValue | undefined>;
  /** What to say under a field. A new Entry is not blamed for being empty. */
  problem(fieldId: string): ReadonlySignal<string | undefined>;
  change(fieldId: string, next: JsonValue | undefined): void;
  /** The control holds text that is no value yet, such as "1e"; saving waits until it is. */
  unreadable(fieldId: string, message: string | null): void;
  /** While the form is on screen: asks the site's own rules about what was typed, once the typing rests. */
  askRules(scope: Scope): void;
  /** Saves, or answers with the first problem in the way. */
  submit(): Promise<FieldProblem | null>;
}

const NOTHING: EntryValues = {};
const TYPING_RESTS_MS = 400;

/** Null while the address names no Content type of this project. */
export function createEntryForm(studio: StudioState, key: string): EntryForm | null {
  const { site } = studio;
  const ref = parseEntryKey(key);
  const found = ref && site.index.value?.type(typeKey(ref.providerId, ref.modelId));
  if (!ref || !found) return null;
  const type = found;
  const { orderField, scopeField } = type;
  const textFields = entryTextFields(type.model, type.single, studio.presentation.entries);
  const current = computed(() => site.index.value?.type(type.key) ?? type);
  const draft = memo(() => site.drafts.drafts.value.get(key), Object.is);
  const record = memo(() => projectEntry(site.saved.value, ref), Object.is);
  const saved = computed(() => record.value?.values ?? null);
  const values = memo(() => draft.value?.values ?? saved.value ?? NOTHING, Object.is);
  const info = memo(() => site.index.value?.entry(key), Object.is);
  const live = memo(() => {
    const seen = projectEntry(site.published.value ?? site.saved.value, ref);
    return seen?.lifecycle === "published" ? seen.values : null;
  }, Object.is);
  const fresh = computed(() => record.value === undefined && draft.value?.base === null);
  const writing = computed(() => {
    const state = studio.actions.saving.value.get(key);
    if (state?.status === "saving") return state;
    const local = draft.value;
    if (state?.status === "unconfirmed" && local?.submitted && changedFields(state.draft.values, local.values).length === 0) return state;
    // Reload loses the in-memory status, but the original request can still
    // commit. Do not submit those same values again under another key.
    // A failed preliminary read for another edit did not resolve this write.
    if (local?.submitted && changedFields(local.submitted, local.values).length === 0) {
      return { status: "unconfirmed" as const, draft: local, message: "The last save is unconfirmed. Keep a copy of your edits and reload to check." };
    }
    return state?.status === "failed" && local ? state : undefined;
  });
  const changed = memo(() => (live.value === null ? [] : changedFields(live.value, values.value)));
  const unread = signal<ReadonlyMap<string, string>>(new Map());
  const inOrder = (found: ReadonlyMap<string, FieldProblem>) => current.value.model.document.fields.flatMap(({ id }) => found.get(id) ?? []);
  /** What the editor knows by itself, before anyone asks the site's rules. */
  const known = computed(() => {
    const index = site.index.value;
    const found = new Map(index ? fieldProblems(index, current.value, key, values.value).map((problem) => [problem.fieldId, problem]) : []);
    for (const [fieldId, message] of unread.value) found.set(fieldId, { fieldId, message, missing: false });
    return found;
  });
  const problems = computed(() => {
    const found = new Map(known.value);
    const refusal = studio.actions.refusals.value.get(key);
    for (const { fieldId, message } of refusal?.fields ?? []) {
      // It holds for the value the rules were asked about, not for what was typed since.
      if (found.get(fieldId)?.missing !== false && sameEditorialValue(values.value[fieldId], refusal!.values[fieldId])) found.set(fieldId, { fieldId, message, missing: false });
    }
    return inOrder(found);
  });
  const notes = memo((): readonly string[] => {
    const index = site.index.value, entry = info.value;
    const edit = index && entry && {
      index, entry, type: current.value, original: site.original.value, live: live.value,
      changed: live.value === null ? [] : changedFields(live.value, entry.record.values),
    };
    return [
      edit && placementNote(edit, problems.value.some((problem) => problem.missing), studio.publishing ? "publish" : "release"),
      problemSummary(problems.value),
      edit && edit.live !== null && unshownNote(edit),
      draft.value && !site.drafts.stored.value && "This browser does not keep unsaved text. Save before you leave.",
    ].filter((note): note is string => typeof note === "string");
  });

  /** Another group has its own order: the Entry goes to its end, or back to where it was. */
  const rankIn = (next: Record<string, JsonValue>) => {
    if (orderField === undefined || scopeField === undefined) return;
    const home = saved.value;
    if (home !== null && sameEditorialValue(home[scopeField], next[scopeField])) {
      if (home[orderField] === undefined) delete next[orderField]; else next[orderField] = home[orderField]!;
      return;
    }
    const others = entriesNow(site.working.value, current.value).filter(({ id }) => id !== ref.recordId);
    next[orderField] = nextOrder(type, others, next[scopeField]);
  };
  const unreadable = (fieldId: string, message: string | null) => {
    if ((unread.value.get(fieldId) ?? null) === message) return;
    const next = new Map(unread.value);
    if (message === null) next.delete(fieldId); else next.set(fieldId, message);
    unread.value = next;
  };

  const change: EntryForm["change"] = (fieldId, value) => {
    const next: Record<string, JsonValue> = { ...values.value };
    if (value === undefined || (value === "" && saved.value?.[fieldId] !== "")) delete next[fieldId]; else next[fieldId] = value;
    if (fieldId === scopeField) rankIn(next);
    batch(() => {
      unreadable(fieldId, null);
      site.drafts.edit(ref, saved.value, next);
      // What is being typed is what the preview shows, with its places marked.
      studio.version.value = "draft";
      studio.inspect.value = true;
    });
  };
  /** A title never holds the ending its page template adds. */
  const dropEndings = () => {
    const index = site.index.value;
    for (const { id } of type.model.document.fields) {
      const suffix = index && titleSuffix(index, key, id), value = values.value[id];
      if (suffix && typeof value === "string" && titlePart(value, suffix) !== value) change(id, titlePart(value, suffix));
    }
  };

  const dirty = computed(() => draft.value !== undefined || unread.value.size > 0);

  return {
    key, ref, type, info, record, live, fresh, values, problems, notes, writing, dirty, unreadable, change,
    missing: computed(() => record.value === undefined && draft.value === undefined),
    stage: memo(() => {
      if (writing.value?.status === "saving") return "saving";
      if (writing.value?.status === "unconfirmed") return "unconfirmed";
      if (dirty.value) return "unsaved";
      if (info.value?.offline && !info.value.drafted) return "offline";
      if (info.value?.drafted || record.value?.lifecycle === "draft") return "draft";
      return site.published.value ? "published" : "saved";
    }),
    edited: computed(() => live.value === null || changed.value.length > 0),
    title: computed(() => {
      if (fresh.value) return "New entry";
      const entry = { id: ref.recordId, modelId: ref.modelId, values: values.value } as ContentEntryRecord;
      return entryText(type.model, entry, textFields, (value) => site.index.value?.entry(entryKey(value as unknown as ContentEntryRef))?.title ?? "").title;
    }),
    affected: memo(() => affectedPlaces(current.value, info.value?.placements ?? [], changed.value)),
    value: (fieldId) => computed(() => values.value[fieldId]),
    problem: (fieldId) => computed(() => {
      const own = problems.value.find((problem) => problem.fieldId === fieldId);
      return own === undefined || (own.missing && fresh.value) ? undefined : own.message;
    }),
    askRules(scope) {
      scope.effect(() => {
        const typed = values.value;
        if (draft.value === undefined) return;
        const timer = setTimeout(() => void studio.actions.askRules(key, typed), TYPING_RESTS_MS);
        return () => clearTimeout(timer);
      });
    },
    async submit() {
      if (writing.value?.status === "unconfirmed") return null;
      dropEndings();
      const first = (found: readonly FieldProblem[]) => found.find((problem) => !problem.missing) ?? null;
      const wrong = first(inOrder(known.value));
      if (wrong || draft.value === undefined) return wrong;
      // What the site's rules said before stops nothing here: the save asks them again.
      return await studio.actions.save(key) === "refused" ? first(problems.value) : null;
    },
  };
}
