// What the editor can do to an Entry beyond typing: save it, put it back, take
// it offline or away. Every action that loses something asks first, and says
// why when the project refuses.

import { batch, signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { EditorialError, type EditorialFieldDiagnostic, type RemoteContentAi } from "../../content/editorial";
import { createContentEntryRecord } from "../../content/library";
import type { ContentEntryRecord, ContentEntryRef } from "../../content/model";
import { groupBy } from "../../shared/group-by";
import { sourceEntryUses } from "../../site-project/source-entries";
import { changedFields, withFields, type EntryDraft, type EntryValues } from "./entry-drafts";
import { entryReferrers } from "./entry-links";
import { entryInState, entryMatches } from "./entry-match";
import { entryKey, parseEntryKey, projectEntry, typeKey } from "./entry-refs";
import { saveEntryDraft, type EditableContentStore } from "./entry-save";
import { contentRules } from "./rules/content-rules";
import type { TypeInfo } from "./site-index";
import type { StudioState } from "./studio-state";

export interface TrashedEntry {
  readonly recordId: string;
  readonly revisionId: string;
  readonly values: EntryValues;
  readonly editedAt: string;
}

/** Taking Entries offline or away, on projects whose pages are written in code. */
export interface EntryLifecycle {
  unpublishSourceEntry(request: { entry: ContentEntryRef; expectedGeneration: number }): Promise<unknown>;
  republishSourceEntry(request: { entry: ContentEntryRef; expectedGeneration: number }): Promise<unknown>;
  trashSourceEntry(request: { entry: ContentEntryRef; expectedGeneration: number }): Promise<unknown>;
  listSourceTrash(modelId: string): Promise<readonly TrashedEntry[]>;
  restoreSourceEntry(request: { entry: ContentEntryRef; revisionId: string }): Promise<unknown>;
}

export type EntryStore = EditableContentStore & Partial<EntryLifecycle> & { readonly contentAi?: RemoteContentAi };

/** Fields the site's own rules refuse, and the values they were asked about. */
export interface Refusal {
  readonly values: EntryValues;
  readonly fields: readonly EditorialFieldDiagnostic[];
}

export type SaveState =
  | { readonly status: "saving" }
  | { readonly status: "unconfirmed"; readonly draft: EntryDraft; readonly message: string }
  | { readonly status: "failed"; readonly message: string };
/** "refused": the site's rules say why, field by field. "stopped": the save bar or a dialog says why. */
export type SaveResult = "saved" | "refused" | "stopped";

/** Null once done, else the reason it was not. */
export type ActionResult = Promise<string | null>;

export interface EntryActions {
  /** Entries being written, and why the last write of one failed. */
  readonly saving: ReadonlySignal<ReadonlyMap<string, SaveState>>;
  /** What the site's own rules last refused about an Entry. It holds for the values it names. */
  readonly refusals: ReadonlySignal<ReadonlyMap<string, Refusal>>;
  store(providerId: string): EntryStore | undefined;
  /** Whether Entries can be unpublished, moved to the trash and restored here. */
  removable(providerId: string): boolean;
  /** Whether this project has an assistant that may propose text for Entries of this type. */
  assisted(entry: ContentEntryRef): Promise<boolean>;
  /** What "back to the original" means for an Entry, or null when nothing differs. */
  discardable(key: string): "revert" | "remove" | null;
  save(key: string, keepMine?: ReadonlySet<string>): Promise<SaveResult>;
  /** Asks the site's own rules what a save of these values would be refused for; `refusals` holds the answer. */
  askRules(key: string, values: EntryValues): Promise<void>;
  /** Saves one field right away. Whatever else is typed into the Entry stays unsaved. */
  saveField(key: string, fieldId: string, value: JsonValue | undefined): ActionResult;
  /** The same for several fields of one Entry, in one revision. */
  saveFields(key: string, values: EntryValues): ActionResult;
  /** Puts fields back to what visitors see; all of them unless `only` names some. */
  revert(key: string, only?: readonly string[]): ActionResult;
  remove(key: string): ActionResult;
  resetAll(): ActionResult;
  unpublish(key: string): ActionResult;
  /** Whether the Entry was taken offline, or is on its way there, and can come back. */
  offline(key: string): boolean;
  /** Takes the unpublishing back and says so. Nothing is lost, so it asks nothing. */
  republish(key: string): ActionResult;
  trash(key: string): ActionResult;
  trashed(type: TypeInfo): Promise<readonly TrashedEntry[]>;
  restore(type: TypeInfo, entry: TrashedEntry): ActionResult;
  /** The same actions behind the question each one asks first. */
  askDiscard(key: string): void;
  askResetAll(): void;
  askUnpublish(key: string): void;
  askTrash(key: string): void;
}

type Studio = Partial<Pick<StudioState, "publishing">> & Pick<StudioState, "site" | "frame" | "version" | "inspect" | "query" | "status" | "dialog" | "entryKey" | "closeEntry">;

const reason = (cause: unknown) => (cause instanceof Error ? cause.message : "It did not work. Try again.");
const NAMED = 3;
const listed = (names: readonly string[]) => (names.length > NAMED ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names).map((name, at, all) => (at === 0 ? name : `${at === all.length - 1 ? " and " : ", "}${name}`)).join("");

export function createEntryActions(studio: Studio, store: (providerId: string) => EntryStore | undefined): EntryActions {
  const { site, frame } = studio;
  const saving = signal<ReadonlyMap<string, SaveState>>(new Map());
  const setState = (key: string, state: SaveState | null) => {
    const next = new Map(saving.value);
    if (state) next.set(key, state); else next.delete(key);
    saving.value = next;
  };
  const refusals = signal<ReadonlyMap<string, Refusal>>(new Map());
  /** The last question about each Entry. The answer to an earlier one is out of date, as is any once a save was answered. */
  const asked = new Map<string, symbol>();
  const setRefusal = (key: string, refusal: Refusal | null) => {
    asked.delete(key);
    const next = new Map(refusals.value);
    if (refusal) next.set(key, refusal); else next.delete(key);
    refusals.value = next;
  };
  const refOf = (key: string): ContentEntryRef => {
    const ref = parseEntryKey(key);
    if (!ref) throw new Error("This entry does not exist.");
    return ref;
  };
  const recordOf = (key: string) => projectEntry(site.saved.value, refOf(key));
  const fieldsOf = ({ providerId, modelId }: ContentEntryRef) => new Map(site.index.value?.type(typeKey(providerId, modelId))?.model.document.fields.map((field) => [field.id, field]));
  /** Refused fields in one text, for places that do not show the fields themselves. */
  const told = (key: string, fields: Refusal["fields"]) => {
    const known = fieldsOf(refOf(key));
    return fields.map(({ fieldId, message }) => `${known.get(fieldId)?.label ?? fieldId}: ${message}`).join(". ");
  };
  const reasonFor = (key: string, cause: unknown) => (cause instanceof EditorialError && cause.diagnostics.length ? told(key, cause.diagnostics) : reason(cause));
  // A CMS keeps drafts for the whole team, and what is published leaves it with the next publish, not with a release.
  const local = studio.publishing ? "" : "local ";
  const next = studio.publishing ? "publish" : "release";
  const gone = `The next ${next} leaves it out.`;
  const everyKey = () => [...new Set([...(site.index.value?.types ?? []).flatMap((type) => type.entries), ...site.drafts.drafts.value.keys()])];
  /** The Entry as it was published last, also where it was taken offline then. */
  const originalOf = (key: string) => projectEntry(site.published.value, refOf(key));
  /** Whether visitors see the Entry until the next release, where that release changes it. */
  const turned = (key: string) => {
    const before = originalOf(key)?.lifecycle, now = recordOf(key)?.lifecycle;
    return before && now && before !== now ? before : null;
  };

  const write = async (draft: EntryDraft, keepMine?: ReadonlySet<string>): Promise<SaveResult> => {
    const { key, ref } = draft;
    const target = store(ref.providerId);
    if (saving.value.get(key)?.status === "saving") return "stopped";
    setState(key, { status: "saving" });
    // Validation or a no-op read must not replace an earlier unanswered write.
    site.drafts.sending(key, draft.submitted ?? draft.values);
    // What was typed into a field that the type has lost since can be neither shown nor saved.
    const known = fieldsOf(ref);
    const kept = (values: EntryValues): EntryValues => (known.size ? Object.fromEntries(Object.entries(values).filter(([id]) => known.has(id))) : values);
    const outcome = target ? await saveEntryDraft({
      store: target, keepMine,
      draft: { ...draft, base: draft.base && kept(draft.base), submitted: draft.submitted && kept(draft.submitted), values: kept(draft.values) },
      onDispatch: (fields) => site.drafts.dispatch(key, draft.values, fields),
    })
      : { status: "failed" as const, message: "This project can only be read here." };
    if (outcome.status === "saved") {
      const before = recordOf(key);
      const now = new Date().toISOString();
      batch(() => {
        setState(key, null);
        setRefusal(key, null);
        site.applySaved(ref, before
          ? { ...before, values: outcome.values, generation: before.generation + 1, updatedAt: now }
          : createContentEntryRecord(ref.modelId, outcome.values, { id: ref.recordId, timestamp: now }));
        site.drafts.sending(key, null);
      });
      return "saved";
    }
    if (outcome.status === "unconfirmed") {
      if (outcome.prior) site.drafts.sending(key, null);
      else site.drafts.unconfirmed(key);
      setState(key, { status: "unconfirmed", draft, message: outcome.message });
      return "stopped";
    }
    site.drafts.sending(key, null);
    if (outcome.status === "clash") {
      setState(key, null);
      studio.dialog.value = { kind: "clash", entry: key, fields: outcome.clashes.map((clash) => clash.fieldId), saved: outcome.saved };
      return "stopped";
    }
    if (outcome.status === "invalid" && outcome.diagnostics.length) {
      batch(() => { setState(key, null); setRefusal(key, { values: draft.values, fields: outcome.diagnostics }); });
      return "refused";
    }
    setState(key, { status: "failed", message: outcome.status === "gone" ? "This entry was removed elsewhere. Your text stays in this browser." : outcome.message });
    return "stopped";
  };
  /** Saves the named fields as `from` has them and keeps what else was typed. */
  const put = async (key: string, from: EntryValues, ids: readonly string[], keepMine?: ReadonlySet<string>): ActionResult => {
    const record = recordOf(key);
    if (!record) return "This entry was removed elsewhere.";
    const values = withFields(record.values, from, ids);
    if (changedFields(record.values, values).length) {
      const result = await write({ key, ref: refOf(key), base: record.values, values, updatedAt: new Date().toISOString() }, keepMine);
      if (result === "refused") return told(key, refusals.value.get(key)?.fields ?? []);
      const state = saving.value.get(key);
      if (result === "stopped") return state && state.status !== "saving" ? state.message : "It did not work. Try again.";
    }
    const draft = site.drafts.get(key);
    if (draft) site.drafts.edit(draft.ref, values, withFields(draft.values, from, ids));
    setState(key, null);
    return null;
  };
  /** Why the project keeps an Entry, said before it is asked to let go of it: its code or another Entry names it. */
  const keeper = (key: string): string | null => {
    const project = site.saved.value, index = site.index.value;
    if (!project || !index) return null;
    const uses = sourceEntryUses(project, refOf(key));
    const inCode = uses.filter(({ entry }) => entry === undefined);
    // A page made from an Entry goes with it. Any other page stays, and needs the one its metadata comes from.
    const described = index.pages.filter(({ texts, entry }) => texts !== undefined && entry !== key && entryKey(texts) === key).map(({ title }) => `Page metadata · ${title}`);
    if (inCode.length || described.length) {
      const ruled = new Set(inCode.filter(({ domain }) => domain === "mappings").map(({ recordId }) => recordId));
      const rules = ruled.size ? contentRules(index, project).filter(({ record }) => ruled.has(record.id)).map(({ name }) => name) : [];
      const names = [...new Set([...described, ...rules, ...inCode.filter(({ domain }) => domain !== "mappings").map(({ label }) => label)])];
      return `The site's source code uses this entry${names.length ? `: ${listed(names)}` : ""}. Only a change to the source code can remove it.`;
    }
    // An Entry and what refers to it often share a title, so the type stands with it.
    const named = (others: readonly string[]) => listed(others.map((other) => {
      const info = index.entry(other);
      return info ? `${index.type(info.type)?.name ?? info.type} “${info.title}”` : refOf(other).recordId;
    }));
    const refer = (others: readonly string[]) => `${named(others)} still ${others.length === 1 ? "refers" : "refer"} to it.`;
    const others = entryReferrers(index, key);
    if (others.length) return `${refer(others)} Take it out there first.`;
    const before = uses.flatMap(({ entry }) => (entry ? [entryKey(entry)] : []));
    return before.length ? `${refer(before)} Save the change you made there first.` : null;
  };
  const listAgain = () => { studio.status.value = "all"; studio.query.value = ""; };
  const leave = (key: string) => batch(() => {
    listAgain();
    studio.version.value = "draft";
    if (studio.entryKey.value === key) studio.closeEntry();
  });

  /** Runs one lifecycle step against the version of the Entry the project holds now. */
  const step = async (key: string, run: (store: EntryStore & EntryLifecycle, request: { entry: ContentEntryRef; expectedGeneration: number }) => Promise<unknown>): ActionResult => {
    const ref = refOf(key);
    const target = store(ref.providerId);
    if (!target || !hasLifecycle(target)) return "This project keeps its entries in source code.";
    let refused = "This entry was already removed.";
    try {
      const loaded = await target.getEntry(ref.recordId);
      if (loaded.status === "loaded") {
        await run(target, { entry: ref, expectedGeneration: loaded.record.generation });
        return null;
      }
    } catch (cause) { refused = reasonFor(key, cause); }
    // Someone else may have been here first, so the lists catch up.
    void site.refresh();
    return refused;
  };

  /** Whether visitors see the Entry from the next release on. */
  const turn = async (key: string, lifecycle: ContentEntryRecord["lifecycle"]): ActionResult => {
    const refused = await step(key, (target, request) => (lifecycle === "published" ? target.republishSourceEntry(request) : target.unpublishSourceEntry(request)));
    const record = recordOf(key);
    if (!refused && record) site.applySaved(refOf(key), { ...record, lifecycle, generation: record.generation + 1 });
    return refused;
  };

  /** The Entries visitors still see that a reset takes out of the trash again. */
  const removed = () => (site.index.value?.removed ?? []).filter(({ key }) => actions.removable(refOf(key).providerId));
  const bringBack = async (waiting: ReturnType<typeof removed>): ActionResult => {
    let refused: string | null = null;
    for (const [id, own] of groupBy(waiting, ({ type }) => type)) {
      const type = site.index.value?.type(id);
      if (!type) continue;
      const { providerId, modelId } = type;
      try {
        for (const entry of await actions.trashed(type)) {
          if (own.some(({ key }) => key === entryKey({ providerId, modelId, recordId: entry.recordId }))) refused = await actions.restore(type, entry) ?? refused;
        }
      } catch (cause) { refused = reason(cause); }
    }
    return refused;
  };

  const ruleless = new Set<string>();
  const assistance = new Map<string, Promise<boolean>>();
  const askAssistant = async (entry: ContentEntryRef) => {
    const ai = store(entry.providerId)?.contentAi;
    return ai !== undefined && (await ai.status()).configured && (await ai.scope(entry)).length > 0;
  };

  const actions: EntryActions = {
    saving,
    refusals,
    store,
    removable(providerId) { const target = store(providerId); return target !== undefined && hasLifecycle(target); },
    assisted(entry) {
      const type = typeKey(entry.providerId, entry.modelId), known = assistance.get(type);
      if (known) return known;
      const answer = askAssistant(entry).catch((cause: unknown) => {
        // A refusal is an answer; anything else is asked again for the next Entry.
        if (!(cause instanceof EditorialError) || cause.code === "unavailable") assistance.delete(type);
        return false;
      });
      assistance.set(type, answer);
      return answer;
    },
    discardable(key) {
      const draft = site.drafts.drafts.value.get(key), record = recordOf(key), original = originalOf(key);
      if (!record) return draft ? "remove" : null;
      if (site.published.value && !original) return actions.removable(refOf(key).providerId) || !draft ? "remove" : "revert";
      return changedFields((original ?? record).values, draft?.values ?? record.values).length ? "revert" : null;
    },
    async save(key, keepMine) {
      const draft = site.drafts.get(key);
      const result = draft ? await write(draft, keepMine) : "stopped";
      if (!draft || result !== "saved") return result;
      await site.indexed();
      const info = site.index.value?.entry(key);
      const created = draft.base === null;
      batch(() => {
        const hidden = info !== undefined && !(entryInState(info, studio.status.value) && entryMatches(site.index.value!, key, studio.query.value));
        if (created || hidden) listAgain();
        studio.version.value = "draft";
        studio.inspect.value = true;
      });
      const remark = info?.state === "attention" ? "Needs attention" : local ? "Local only" : undefined;
      frame.notify([created ? "Entry added" : "Draft saved", remark].filter(Boolean).join(" · "));
      return result;
    },
    async askRules(key, values) {
      const entry = refOf(key), editorial = store(entry.providerId)?.editorial;
      if (!editorial?.checkValues || ruleless.has(entry.providerId)) return;
      const turn = Symbol(key);
      asked.set(key, turn);
      // Without an answer nothing is known to be wrong, and a save asks again.
      const fields = await editorial.checkValues({ entry, values }).catch(() => undefined);
      if (fields === null) ruleless.add(entry.providerId);
      if (fields !== undefined && asked.get(key) === turn) setRefusal(key, fields?.length ? { values, fields } : null);
    },
    saveField: (key, fieldId, value) => put(key, value === undefined ? {} : { [fieldId]: value }, [fieldId]),
    saveFields: (key, values) => put(key, values, Object.keys(values)),
    async revert(key, only) {
      const record = recordOf(key);
      const original = (originalOf(key) ?? record)?.values ?? {};
      const ids = only ?? Object.keys({ ...original, ...record?.values });
      const refused = await put(key, original, ids, new Set(ids));
      if (refused === null && !only) { site.drafts.discard(key); leave(key); }
      return refused;
    },
    async remove(key) {
      const index = site.index.value;
      if (index && entryReferrers(index, key).length) return "This entry is still referenced. Check Relationships first.";
      if (recordOf(key)) {
        const refused = await step(key, (target, request) => target.trashSourceEntry(request));
        if (refused) return refused;
      }
      batch(() => { site.applySaved(refOf(key), null); setState(key, null); leave(key); });
      return null;
    },
    async resetAll() {
      const trashed = removed();
      const keys = [...new Set([...everyKey(), ...trashed.map(({ key }) => key)])];
      const lost = () => trashed.filter(({ key }) => !recordOf(key));
      const left = (kind: "revert" | "remove") => keys.filter((key) => actions.discardable(key) === kind);
      const moved = (to: ContentEntryRecord["lifecycle"]) => keys.filter((key) => turned(key) === to && actions.removable(refOf(key).providerId));
      const rest = () => lost().length + moved("published").length + left("revert").length + left("remove").length + moved("draft").length;
      let refused: string | null = null;
      // Entries may name each other, so each round frees some for the next one.
      for (let before = Infinity, now = rest(); now > 0 && now < before; before = now, now = rest()) {
        refused = await bringBack(lost()) ?? refused;
        for (const key of moved("published")) refused = await turn(key, "published") ?? refused;
        for (const key of left("revert")) refused = await actions.revert(key) ?? refused;
        for (const key of left("remove")) {
          const answer = recordOf(key) ? await step(key, (target, request) => target.trashSourceEntry(request)) : null;
          if (answer === null) site.applySaved(refOf(key), null); else refused = answer;
        }
        // An Entry goes offline only once nothing names it any more.
        for (const key of moved("draft")) refused = await turn(key, "draft") ?? refused;
      }
      return rest() > 0 ? refused ?? "Some drafts could not be reset." : null;
    },
    unpublish: (key) => turn(key, "draft"),
    // Where the published site is unknown, a new Entry cannot be told from one taken offline.
    offline: (key) => recordOf(key)?.lifecycle === "draft" && (site.published.value === null || originalOf(key) !== undefined),
    async republish(key) {
      const stays = turned(key) === "published";
      const refused = await turn(key, "published");
      frame.notify(refused ?? `Published again · ${stays ? "Stays on the site" : `Goes out with the next ${next}`}`);
      return refused;
    },
    async trash(key) {
      const refused = await step(key, (target, request) => target.trashSourceEntry(request));
      if (!refused) batch(() => { site.applySaved(refOf(key), null); leave(key); });
      return refused;
    },
    async trashed(type) { return await store(type.providerId)?.listSourceTrash?.(type.modelId) ?? []; },
    async restore(type, { recordId, revisionId, values }) {
      const target = store(type.providerId);
      if (!target || !hasLifecycle(target)) return "This project keeps its entries in source code.";
      const entry = { providerId: type.providerId, modelId: type.modelId, recordId };
      try { await target.restoreSourceEntry({ entry, revisionId }); } catch (cause) { void site.refresh(); return reasonFor(entryKey(entry), cause); }
      site.applySaved(entry, createContentEntryRecord(type.modelId, values, { id: recordId }));
      return null;
    },
    askDiscard(key) {
      const kind = actions.discardable(key);
      if (kind === "remove") ask(`Delete ${local}entry?`, studio.site.saved.value && recordOf(key) ? "This removes the new entry. It can be restored from the trash." : "This removes the new entry from this browser.", `Delete ${local}entry`, () => actions.remove(key), local ? "Local entry removed" : "Entry removed");
      else if (kind === "revert") ask(`Discard ${local}draft?`, recordOf(key)?.lifecycle === "draft" ? "This restores the original fields. The entry stays unpublished." : "This restores the original fields and placements.", `Discard ${local}draft`, () => actions.revert(key), "Original restored");
    },
    askResetAll() {
      const counted = (count: number, one: string, more: string) => (count === 0 ? "" : count === 1 ? ` ${one}` : ` ${count} ${more}`);
      const turns = (to: ContentEntryRecord["lifecycle"]) => everyKey().filter((key) => turned(key) === to).length;
      const back = counted(turns("published"), "One unpublished entry is published again.", "unpublished entries are published again.")
        + counted(turns("draft"), "One entry is taken offline again.", "entries are taken offline again.")
        + counted(removed().length, "One removed entry comes back.", "removed entries come back.");
      ask("Reset all drafts?", `${studio.publishing ? "This takes back what everyone on the team has changed since the last publish, and removes new entries. The published content" : "This removes local edits and new entries. The published site"} stays unchanged.${back}`, "Reset all drafts", () => actions.resetAll(), "All drafts reset");
    },
    askUnpublish: (key) => askUnlessKept(key, "Unpublish this entry?", `${gone} It stays here as a draft, and "Publish again" brings it back. Template code that names the entry directly is not checked.`, "Unpublish", () => actions.unpublish(key), `Unpublished · Leaves the site with the next ${next}`),
    askTrash(key) {
      const later = `It leaves the list and can be restored ${site.drafts.get(key) ? "as it was last saved, without the text you have not saved," : "with its current values"} from List options → Trash.`;
      // The project takes only an unpublished Entry into the trash, so nothing visitors see disappears unannounced.
      const online = () => recordOf(key)?.lifecycle === "published";
      if (!online()) askUnlessKept(key, "Move this entry to the trash?", later, "Move to trash", () => actions.trash(key), "Moved to trash");
      else askUnlessKept(key, "Unpublish this entry and move it to the trash?", `Visitors still see it. ${gone} ${later}`, "Unpublish and move to trash", async () => (online() ? await actions.unpublish(key) : null) ?? await actions.trash(key), `Moved to trash · Leaves the site with the next ${next}`);
    },
  };
  const ask = (title: string, message: string, action: string, run: () => ActionResult, done: string) => {
    studio.dialog.value = { kind: "confirm", title, message, action, run: async () => {
      const refused = await run();
      if (refused === null) frame.notify(done);
      return refused;
    } };
  };
  const askUnlessKept = (key: string, ...question: Parameters<typeof ask>) => {
    const message = keeper(key);
    if (message === null) ask(...question);
    else studio.dialog.value = { kind: "notice", title: "This entry has to stay", message };
  };
  return actions;
}

function hasLifecycle(store: EntryStore): store is EntryStore & EntryLifecycle {
  return typeof store.unpublishSourceEntry === "function" && typeof store.republishSourceEntry === "function" && typeof store.trashSourceEntry === "function"
    && typeof store.listSourceTrash === "function" && typeof store.restoreSourceEntry === "function";
}
