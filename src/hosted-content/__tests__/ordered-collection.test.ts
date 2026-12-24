// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createContentEntryRecord, createContentModelRecord } from "../../content/library/helpers";
import { createHostedContentService } from "../service";
import { createMemoryHostedStorage } from "../testing";
import type { ContentEntryRef, HostedCollectionPermission, HostedIdentities, HostedPolicy, JsonValue } from "../types";

const actor = { id: "author" }, timestamp = "2026-01-01T00:00:00.000Z";
const group = (recordId: string): ContentEntryRef => ({ providerId: "content", modelId: "group", recordId });
const item = (recordId: string): ContentEntryRef => ({ providerId: "content", modelId: "item", recordId });
const json = (value: unknown) => value as JsonValue;

function fixture(collection: Partial<HostedCollectionPermission> = {}) {
  const groupModel = createContentModelRecord({ name: "Group", kind: "collection", fields: [{ id: "title", key: "title", label: "Title", required: true, kind: "text" }] }, { id: "group", timestamp });
  const itemModel = createContentModelRecord({ name: "Questions", kind: "collection", fields: [
    { id: "group", key: "group", label: "Group", required: true, kind: "reference", target: { providerId: "content", recordId: "group" } },
    { id: "question", key: "question", label: "Question", required: true, kind: "text" },
    { id: "order", key: "order", label: "Order", required: true, kind: "number" },
    { id: "note", key: "note", label: "Note", required: false, kind: "number" },
  ] }, { id: "item", timestamp });
  const entry = (id: string, groupId: string, order: number) => createContentEntryRecord("item", { group: json(group(groupId)), question: `Q ${id}`, order }, { id, timestamp });
  const providers = [{ providerId: "content", models: [groupModel, itemModel], entries: [
    createContentEntryRecord("group", { title: "A" }, { id: "a", timestamp }), createContentEntryRecord("group", { title: "B" }, { id: "b", timestamp }),
    entry("a2", "a", 20), entry("a1", "a", 10), entry("a3", "a", 20), entry("b1", "b", 1),
  ] }];
  const memory = createMemoryHostedStorage({ state: { draftRevision: "r0", baseline: { gitSha: "g0", contentDigest: "c0" }, definition: "definition", providers, integrationFence: 0 }, baselineProviders: structuredClone(providers), snapshots: [], publications: [], receipts: [], revisions: [] });
  const policy: HostedPolicy = {
    models: [{ providerId: "content", modelId: "item", entryIds: [], fields: [{ fieldId: "question", replace: true }, { fieldId: "order", replace: true }] }],
    collections: [{ id: "questions", owner: group("a"), target: { providerId: "content", modelId: "item" }, create: true, reorder: true, maxItems: 4, initialValues: { question: "New question" },
      ordering: { kind: "field", orderFieldId: "order", parentFieldId: "group" }, ...collection } as HostedCollectionPermission],
    assets: [],
  };
  let id = 0;
  const service = createHostedContentService({ siteId: "site", definition: "definition", policy, storage: memory.storage, authorize: () => undefined,
    digest: async value => createHash("sha256").update(value).digest("hex"), createId: () => `new-${++id}`, now: () => timestamp, project: () => null, validateSubmission: () => undefined });
  const expected = (): HostedIdentities => { const { draftRevision, baseline, definition } = memory.dump().state; return { draftRevision, baseline, definition }; };
  const values = (recordId: string) => memory.dump().state.providers[0]!.entries.find(entry => entry.id === recordId)?.values;
  return { service, expected, values, db: () => memory.dump() };
}

describe("field-ordered hosted collections", () => {
  it("scopes membership to the owner and orders by the number field, ties by id", async () => {
    const f = fixture();
    const entries = (await f.service.listEntries(actor, { perspective: "working", providerId: "content", modelId: "item" })).entries.map(row => row.entry.recordId);
    expect(entries.sort()).toEqual(["a1", "a2", "a3"]);
    await f.service.execute(actor, { kind: "set-fields", operationKey: "edit", expected: f.expected(), entry: item("a2"), values: { question: "Edited" }, clear: [] });
    await expect(f.service.execute(actor, { kind: "set-fields", operationKey: "other", expected: f.expected(), entry: item("b1"), values: { question: "No" }, clear: [] })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("creates under the owner at the requested place and renumbers members 1..n", async () => {
    const f = fixture();
    const result = await f.service.execute(actor, { kind: "create-entry", operationKey: "create", expected: f.expected(), collectionId: "questions", values: { question: "Inserted" }, before: item("a2") });
    expect(result.createdEntry).toEqual(item("new-1"));
    expect(f.values("new-1")).toMatchObject({ group: group("a"), question: "Inserted", order: 2 });
    expect([f.values("a1")!.order, f.values("a2")!.order, f.values("a3")!.order, f.values("b1")!.order]).toEqual([1, 3, 4, 1]);
    await expect(f.service.execute(actor, { kind: "create-entry", operationKey: "full", expected: f.expected(), collectionId: "questions", values: {}, before: null })).rejects.toMatchObject({ code: "invalid-value" });
  });

  it("reorders exact membership and keeps order and parent fields out of set-fields", async () => {
    const f = fixture();
    await expect(f.service.execute(actor, { kind: "reorder", operationKey: "bad", expected: f.expected(), collectionId: "questions", entries: [item("a1"), item("b1"), item("a3")] })).rejects.toMatchObject({ code: "invalid-value" });
    await f.service.execute(actor, { kind: "reorder", operationKey: "reorder", expected: f.expected(), collectionId: "questions", entries: [item("a3"), item("a1"), item("a2")] });
    expect([f.values("a3")!.order, f.values("a1")!.order, f.values("a2")!.order]).toEqual([1, 2, 3]);
    for (const values of [{ order: 9 }, { group: json(group("b")) }]) {
      await expect(f.service.execute(actor, { kind: "set-fields", operationKey: `own-${Object.keys(values)[0]}`, expected: f.expected(), entry: item("a1"), values, clear: [] })).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(f.service.execute(actor, { kind: "add-entry", operationKey: "add", expected: f.expected(), collectionId: "questions", entry: item("b1"), before: null })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("orders a flat collection without a parent field", async () => {
    const f = fixture({ ordering: { kind: "field", orderFieldId: "order" }, maxItems: 10 } as Partial<HostedCollectionPermission>);
    await f.service.execute(actor, { kind: "reorder", operationKey: "flat", expected: f.expected(), collectionId: "questions", entries: [item("b1"), item("a1"), item("a2"), item("a3")] });
    expect([f.values("b1")!.order, f.values("a1")!.order, f.values("a2")!.order, f.values("a3")!.order]).toEqual([1, 2, 3, 4]);
  });

  it("refuses a malformed field-ordered declaration", async () => {
    expect(() => fixture({ add: true } as Partial<HostedCollectionPermission>)).toThrow(/cannot add existing Entries/);
    const f = fixture({ ordering: { kind: "field", orderFieldId: "note", parentFieldId: "group" } } as Partial<HostedCollectionPermission>);
    await expect(f.service.execute(actor, { kind: "reorder", operationKey: "x", expected: f.expected(), collectionId: "questions", entries: [] })).rejects.toMatchObject({ code: "configuration-required" });
  });
});
