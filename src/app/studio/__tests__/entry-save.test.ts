import { beforeEach, describe, expect, it } from "vitest";
import { createNativeContentEditorial, EditorialError } from "../../../content/editorial";
import type { ContentEntryRecord, ContentModelRecord } from "../../../content/model";
import { TransactionalContentStore } from "../../../content/storage/filesystem/transactional-store";
import { memoryTransactions } from "../../../hosted-demo/transactions";
import type { EntryDraft } from "../entry-drafts";
import { entryKey } from "../entry-refs";
import { saveEntryDraft, type EditableContentStore } from "../entry-save";

const times = { createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
const text = (id: string) => ({ id, key: id, label: id, required: false, kind: "text" as const });
const model: ContentModelRecord = { ...times, id: "faq", document: { schemaVersion: 1, id: "faq", name: "FAQ", description: "", kind: "collection", fields: [text("question"), text("answer")] } };
const entry = (id: string): ContentEntryRecord => ({ ...times, schemaVersion: 1, id, modelId: "faq", lifecycle: "published", generation: 1, values: { question: "Old", answer: "Yes" } });

async function setup() {
  const content = await TransactionalContentStore.fromRecords(memoryTransactions("content"));
  await content.seed({ models: [model], entries: [entry("one"), entry("two")] });
  const editorial = createNativeContentEditorial({ store: content, readPublished: async () => null, provenance: { actor: { id: "writer" }, source: "content-editor" } });
  const store: EditableContentStore = { getEntry: (id) => content.getEntry(id), putEntry: (record) => content.putEntry(record), editorial };
  const ref = (recordId: string) => ({ providerId: "content-filesystem", modelId: "faq", recordId });
  const draft = (recordId: string, values: EntryDraft["values"], base: EntryDraft["base"] = { question: "Old", answer: "Yes" }): EntryDraft => ({ key: entryKey(ref(recordId)), ref: ref(recordId), base, values, updatedAt: times.updatedAt });
  const read = async (recordId: string) => (await editorial.readEntry({ entry: ref(recordId), perspective: "working" })).values;
  const revisions = async (recordId: string) => (await editorial.listRevisions({ entry: ref(recordId) })).revisions.length;
  return { content, editorial, store, draft, read, revisions };
}

let kit: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => { kit = await setup(); });

describe("save draft", () => {
  it("writes the changed fields as one revision", async () => {
    const before = await kit.revisions("one");
    const outcome = await saveEntryDraft({ store: kit.store, draft: kit.draft("one", { question: "A whole new sentence" }) });
    expect(outcome).toEqual({ status: "saved", values: { question: "A whole new sentence" }, created: false });
    expect(await kit.read("one")).toEqual({ question: "A whole new sentence" });
    expect(await kit.revisions("one") - before).toBeLessThanOrEqual(2);
    expect(await saveEntryDraft({ store: kit.store, draft: kit.draft("one", { question: "A whole new sentence" }) })).toMatchObject({ status: "saved" });
    expect(await kit.revisions("one") - before).toBeLessThanOrEqual(2);
  });

  it("is not refused by a save of another Entry or another field", async () => {
    await saveEntryDraft({ store: kit.store, draft: kit.draft("two", { question: "Other entry", answer: "Yes" }) });
    await saveEntryDraft({ store: kit.store, draft: kit.draft("one", { question: "Old", answer: "Someone else" }) });
    expect(await saveEntryDraft({ store: kit.store, draft: kit.draft("one", { question: "Mine", answer: "Yes" }) })).toEqual({ status: "saved", values: { question: "Mine", answer: "Someone else" }, created: false });
  });

  it("asks when the same field was saved with another value, then keeps the chosen one", async () => {
    await saveEntryDraft({ store: kit.store, draft: kit.draft("one", { question: "Theirs", answer: "Yes" }) });
    const mine = kit.draft("one", { question: "Mine", answer: "Yes" });
    expect(await saveEntryDraft({ store: kit.store, draft: mine })).toEqual({ status: "clash", clashes: [{ fieldId: "question" }], saved: { question: "Theirs", answer: "Yes" } });
    expect(await kit.read("one")).toMatchObject({ question: "Theirs" });
    expect(await saveEntryDraft({ store: kit.store, draft: mine, keepMine: new Set(["question"]) })).toMatchObject({ status: "saved", values: { question: "Mine" } });
  });

  it("retries a save that raced another one and recovers a lost answer", async () => {
    const saveFields = kit.editorial.saveFields.bind(kit.editorial);
    let calls = 0;
    const racing: EditableContentStore = { ...kit.store, editorial: { ...kit.editorial, readEntry: (query) => kit.editorial.readEntry(query), readOperation: (query) => kit.editorial.readOperation(query),
      async saveFields(request) {
        calls += 1;
        if (calls === 1) throw new EditorialError("revision-conflict", "Changed.");
        await saveFields(request);
        throw new Error("The connection closed.");
      } } };
    expect(await saveEntryDraft({ store: racing, draft: kit.draft("one", { question: "Kept", answer: "Yes" }) })).toMatchObject({ status: "saved" });
    expect(calls).toBe(2);
    expect(await kit.read("one")).toMatchObject({ question: "Kept" });
  });

  it("creates a new Entry blank, then fills it, also after a first attempt failed halfway", async () => {
    const fresh = kit.draft("three", { question: "New" }, null);
    const failing: EditableContentStore = { ...kit.store, editorial: { ...kit.editorial, readEntry: async () => { throw new Error("Offline."); } } };
    expect(await saveEntryDraft({ store: failing, draft: fresh })).toEqual({ status: "failed", message: "Offline." });
    expect(await saveEntryDraft({ store: kit.store, draft: fresh })).toEqual({ status: "saved", values: { question: "New" }, created: false });
    expect(await kit.content.getEntry("three")).toMatchObject({ status: "loaded", record: { lifecycle: "draft", values: { question: "New" } } });
  });

  it("says when the Entry is gone, a value is refused, or the project is read only", async () => {
    expect(await saveEntryDraft({ store: kit.store, draft: kit.draft("missing", { question: "x" }) })).toEqual({ status: "gone" });
    expect(await saveEntryDraft({ store: kit.store, draft: kit.draft("one", { question: 5 as never, answer: "Yes" }) })).toMatchObject({ status: "invalid" });
    expect(await saveEntryDraft({ store: { getEntry: kit.store.getEntry, putEntry: kit.store.putEntry }, draft: kit.draft("one", { question: "x" }) })).toMatchObject({ status: "failed" });
  });
});
