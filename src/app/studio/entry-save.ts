// "Save draft": one write, one revision. The server decides against the values
// it holds now, so another tab's or another Entry's save never refuses this one;
// only the same field changed to something else asks which value to keep.

import { EditorialError, sameEditorialValue, type ContentEditorialBoundary, type EditorialFieldDiagnostic } from "../../content/editorial";
import { createContentEntryRecord, type ContentStore } from "../../content/library";
import type { ContentEntryRef } from "../../content/model";
import { changedFields, editedFields, type EntryDraft, type EntryValues } from "./entry-drafts";

export type EditableContentStore = Pick<ContentStore, "getEntry" | "putEntry"> & { editorial?: ContentEditorialBoundary };

/** One field edited here and, since then, saved with another value elsewhere. */
export interface FieldClash { readonly fieldId: string }

export type SaveOutcome =
  | { readonly status: "saved"; readonly values: EntryValues; readonly created: boolean }
  | { readonly status: "clash"; readonly clashes: readonly FieldClash[]; readonly saved: EntryValues }
  | { readonly status: "invalid"; readonly message: string; readonly diagnostics: readonly EditorialFieldDiagnostic[] }
  /** The Entry was deleted or moved to the trash while it was being edited. */
  | { readonly status: "gone" }
  | { readonly status: "unconfirmed"; readonly message: string; readonly prior?: boolean }
  | { readonly status: "failed"; readonly message: string };

export interface SaveOptions {
  readonly store: EditableContentStore;
  readonly draft: EntryDraft;
  /** Fields where the value typed here wins over one saved elsewhere. */
  readonly keepMine?: ReadonlySet<string>;
  readonly operationKey?: () => string;
  readonly onDispatch?: (fields: readonly string[]) => void;
}

const ATTEMPTS = 4;

export async function saveEntryDraft({ store, draft, keepMine = new Set(), onDispatch, operationKey = () => `draft-${crypto.randomUUID()}` }: SaveOptions): Promise<SaveOutcome> {
  const editorial = store.editorial;
  if (!editorial) return { status: "failed", message: "This project can only be read here." };
  const entry = draft.ref;
  let created = false;
  try {
    if (draft.base === null) {
      // The blank Entry would stay behind if the site then refused its values.
      const refused = await editorial.checkValues?.({ entry, values: draft.values });
      if (refused?.length) return { status: "invalid", message: "The site's rules refused this entry. Nothing was saved.", diagnostics: refused };
      created = await createBlank(store, entry);
    }
    const mine = editedFields(draft);
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const view = await editorial.readEntry({ entry, perspective: "working" });
      const clashes = mine.filter((id) => !keepMine.has(id)
        && !sameEditorialValue(view.values[id], draft.values[id])
        && !sameEditorialValue(view.values[id], draft.base?.[id]));
      if (clashes.length) return { status: "clash", clashes: clashes.map((fieldId) => ({ fieldId })), saved: view.values };
      const next = { ...view.values };
      for (const id of mine) { if (Object.hasOwn(draft.values, id)) next[id] = draft.values[id]!; else delete next[id]; }
      const changed = changedFields(view.values, next);
      if (changed.length === 0) {
        // A no-op cannot supersede an earlier write that may still commit.
        if (draft.submitted && changedFields(draft.submitted, draft.values).length) {
          return { status: "unconfirmed", prior: true, message: "An earlier save may still be in progress. Keep a copy of your edits and reload to check." };
        }
        return { status: "saved", values: next, created };
      }
      const request = {
        entry, expected: view.expected, operationKey: operationKey(),
        values: Object.fromEntries(changed.filter((id) => Object.hasOwn(next, id)).map((id) => [id, next[id]!])),
        clear: changed.filter((id) => !Object.hasOwn(next, id)),
      };
      onDispatch?.(changed);
      try {
        await editorial.saveFields(request);
        return { status: "saved", values: next, created };
      } catch (cause) {
        if (cause instanceof EditorialError && cause.code === "revision-conflict") continue;
        if (cause instanceof EditorialError && cause.code !== "unavailable") throw cause;
        // The answer was lost, not necessarily the write: ask for the receipt before trying again.
        const receipt = await editorial.readOperation({ entry, operationKey: request.operationKey }).catch(() => null);
        if (receipt) return { status: "saved", values: next, created };
        return { status: "unconfirmed", message: "Keep a copy of your edits. Reload to check whether the draft was saved." };
      }
    }
    return { status: "failed", message: "Other saves kept getting in first. Try again." };
  } catch (cause) {
    if (cause instanceof EditorialError && cause.code === "invalid-value") return { status: "invalid", message: cause.message, diagnostics: cause.diagnostics };
    if (cause instanceof EditorialError && cause.code === "not-found") return { status: "gone" };
    return { status: "failed", message: cause instanceof Error ? cause.message : "The draft could not be saved." };
  }
}

/** A new Entry starts blank on the server; an earlier attempt may already have made it. */
async function createBlank(store: EditableContentStore, entry: ContentEntryRef): Promise<boolean> {
  if ((await store.getEntry(entry.recordId)).status === "loaded") return false;
  await store.putEntry(createContentEntryRecord(entry.modelId, {}, { id: entry.recordId }));
  return true;
}
