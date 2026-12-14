import { EditorialError, sameEditorialValue, type ContentEditorialBoundary } from "../../content/editorial";
import type { ContentEntryRecord } from "../../content/model";
import type { ContentSnapshot } from "../../content";

/** One serialized entry queue. A lost response retains its exact request until acknowledged. */
export function sourceFieldWriter(initial: ContentEntryRecord, providerId: string,
  snapshot: () => Promise<ContentSnapshot>, editorial: ContentEditorialBoundary | null, key: () => string) {
  const entry = { providerId, modelId: initial.modelId, recordId: initial.id };
  let baseline = structuredClone(initial.values);
  let expected: string | undefined;
  let pending: { request: Parameters<ContentEditorialBoundary["saveFields"]>[0]; next: ContentEntryRecord["values"] } | undefined;
  async function acknowledge() {
    if (!pending || !editorial) return;
    let receipt;
    try { receipt = await editorial.saveFields(pending.request); }
    catch (error) {
      if (error instanceof EditorialError && error.code === "invalid-value") pending = undefined;
      throw error;
    }
    if (receipt.operationKey !== pending.request.operationKey || !sameEditorialValue(receipt.entry, entry) || !receipt.expected) {
      throw new Error("Cannot confirm this entry save.");
    }
    expected = receipt.expected;
    baseline = pending.next;
    pending = undefined;
  }
  return async (draft: ContentEntryRecord) => {
    if (!editorial || draft.id !== initial.id || draft.modelId !== initial.modelId || draft.lifecycle !== initial.lifecycle)
      throw new Error("Only existing entry fields can be saved here.");
    if (expected === undefined) {
      const current = await snapshot();
      const saved = current.entries.find(item => item.modelId === initial.modelId && item.id === initial.id);
      if (current.providerId !== providerId || !saved || saved.generation !== initial.generation || !sameEditorialValue(saved.values, baseline))
        throw new Error("Entry changed. Reopen it before editing.");
      expected = String(current.mutationToken);
    }
    await acknowledge();
    const next = structuredClone(draft.values);
    const values = Object.fromEntries(Object.entries(next).filter(([id, value]) => !sameEditorialValue(value, baseline[id])));
    const clear = Object.keys(baseline).filter(id => !Object.hasOwn(next, id));
    if (!clear.length && !Object.keys(values).length) return;
    pending = { request: { entry, expected, values, clear, operationKey: key() }, next };
    await acknowledge();
  };
}
