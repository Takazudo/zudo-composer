import { beforeEach, describe, expect, it } from "vitest";
import { createEmptySiteProject } from "../../empty-site-project";
import { createEntryDrafts, withDrafts } from "../entry-drafts";
import { entryKey } from "../entry-refs";

const ref = { providerId: "content-filesystem", modelId: "faq", recordId: "first" };
const key = entryKey(ref);

beforeEach(() => window.localStorage.clear());

function opened(scope = "site") {
  const drafts = createEntryDrafts();
  drafts.open(scope);
  return drafts;
}

describe("entry drafts", () => {
  it("keeps typed values across a reload and drops them once they equal the saved ones", () => {
    const drafts = opened();
    drafts.edit(ref, { question: "Old", answer: "Yes" }, { question: "New", answer: "Yes" });
    drafts.edit(ref, { question: "ignored" }, { question: "Newer", answer: "Yes" });
    expect(opened().get(key)).toMatchObject({ ref, base: { question: "Old", answer: "Yes" }, values: { question: "Newer", answer: "Yes" } });
    expect(opened("another-site").get(key)).toBeUndefined();
    drafts.edit(ref, null, { question: "Old", answer: "Yes" });
    expect(drafts.get(key)).toBeUndefined();
    expect(opened().drafts.value.size).toBe(0);
  });

  it("keeps the typed fields when the saved Entry changes elsewhere", () => {
    const drafts = opened();
    drafts.edit(ref, { question: "Old", answer: "Yes", order: 1 }, { question: "Mine", answer: "Yes" });
    drafts.rebase(key, { question: "Old", answer: "No", order: 2 });
    expect(drafts.get(key)).toMatchObject({ base: { question: "Old", answer: "No", order: 2 }, values: { question: "Mine", answer: "No" } });
    expect(Object.hasOwn(drafts.get(key)!.values, "order")).toBe(false);
    drafts.rebase(key, { question: "Mine", answer: "No" });
    expect(drafts.get(key)).toBeUndefined();
  });

  it("counts an edit back to the old text while a save is under way", () => {
    const old = { question: "Old", answer: "Yes" }, sent = { question: "New", answer: "Yes" };
    const drafts = opened();
    drafts.edit(ref, old, sent);
    drafts.sending(key, sent);
    drafts.edit(ref, old, old);
    drafts.rebase(key, { question: "New", answer: "Edited elsewhere" });
    drafts.sending(key, null);
    expect(drafts.get(key)).toMatchObject({ base: { question: "New", answer: "Edited elsewhere" }, values: { question: "Old", answer: "Edited elsewhere" } });

    const refused = opened("refused");
    refused.edit(ref, old, sent);
    refused.sending(key, sent);
    refused.edit(ref, old, old);
    expect(refused.get(key)).toBeDefined();
    refused.sending(key, null);
    expect(refused.get(key)).toBeUndefined();
  });

  it("remembers the submitted text when reloading before the reply, but forgets a refused write", () => {
    const drafts = opened(), old = { question: "A" }, sent = { question: "B" };
    drafts.edit(ref, old, sent);
    drafts.sending(key, sent);
    drafts.edit(ref, old, old);
    const reload = opened();
    expect(reload.get(key)).toMatchObject({ base: old, submitted: sent, values: old });
    reload.rebase(key, sent);
    expect(reload.get(key)).toMatchObject({ base: sent, values: old });
    drafts.sending(key, null);
    expect(opened().get(key)).toBeUndefined();
  });

  it("holds a new Entry in the browser only, and shows it in the project it belongs to", () => {
    const project = createEmptySiteProject("Studio");
    const content = project.providers.content[0]!;
    const times = { createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
    content.models.push({ ...times, id: "faq", document: { schemaVersion: 1, id: "faq", name: "FAQ", description: "", kind: "collection", fields: [] } });
    content.entries.push({ ...times, schemaVersion: 1, id: "first", modelId: "faq", lifecycle: "published", generation: 3, values: { question: "Old" } });
    const drafts = opened();
    const fresh = drafts.create(content.id, "faq", { question: "Another" });
    drafts.edit({ ...ref, providerId: content.id }, { question: "Old" }, { question: "New" });
    const shown = withDrafts(project, drafts.drafts.value).providers.content[0]!.entries;
    expect(shown.map((entry) => [entry.id, entry.lifecycle, entry.values.question])).toEqual([["first", "published", "New"], [fresh.recordId, "draft", "Another"]]);
    expect(content.entries).toHaveLength(1);
    expect(withDrafts(project, new Map())).toBe(project);
    drafts.discardAll();
    expect(opened().drafts.value.size).toBe(0);
  });

  it("follows another tab and says when the browser refuses to keep drafts", () => {
    const drafts = opened();
    let changes = 0;
    drafts.subscribe(() => { changes += 1; });
    const name = `zudo-composer:entry-draft:site:${key}`;
    window.dispatchEvent(new StorageEvent("storage", { key: name, newValue: JSON.stringify({ version: 1, base: { a: 1 }, values: { a: 2 }, updatedAt: "x" }) }));
    expect(drafts.get(key)).toMatchObject({ values: { a: 2 } });
    window.dispatchEvent(new StorageEvent("storage", { key: name, newValue: "{" }));
    expect(drafts.get(key)).toBeUndefined();
    expect(changes).toBe(2);
    const refused = createEntryDrafts(() => null);
    refused.open("site");
    refused.edit(ref, { a: 1 }, { a: 2 });
    expect(refused.stored.value).toBe(false);
    expect(refused.get(key)).toBeDefined();
    drafts.dispose();
  });
});
