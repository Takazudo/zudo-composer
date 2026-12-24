import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createContentEntryRecord, createContentModelRecord } from "../../content/library/helpers";
import { createHostedContentService } from "../service";
import { createMemoryHostedStorage } from "../testing";
import type { ContentEntryRef, HostedEntryUsage, HostedIdentities, HostedProvider, HostedServiceOptions, JsonValue } from "../types";

const actor = { id: "author" }, timestamp = "2026-01-01T00:00:00.000Z";
const ref = (modelId: string, recordId: string): ContentEntryRef => ({ providerId: "content", modelId, recordId });
const json = (value: unknown) => value as JsonValue;

function fixture({ usage, remove = true, unpublish = true }: { usage?: (entry: ContentEntryRef) => HostedEntryUsage; remove?: boolean; unpublish?: boolean } = {}) {
  const note = createContentModelRecord({ name: "Note", kind: "collection", fields: [
    { id: "title", key: "title", label: "Title", required: true, kind: "text" },
    { id: "related", key: "related", label: "Related", required: false, kind: "reference", target: { providerId: "content", recordId: "note" } },
  ] }, { id: "note", timestamp });
  const entry = (id: string, values: Record<string, JsonValue>, lifecycle: "draft" | "published" = "published") => ({ ...createContentEntryRecord("note", values, { id, timestamp }), lifecycle });
  const providers: HostedProvider[] = [{ providerId: "content", models: [note], entries: [
    entry("a", { title: "A" }), entry("b", { title: "B", related: json(ref("note", "c")) }), entry("c", { title: "C" }), entry("hidden", { title: "H" }, "draft"),
  ] }];
  const memory = createMemoryHostedStorage({ state: { draftRevision: "r0", baseline: { gitSha: "g0", contentDigest: "c0" }, definition: "definition", providers, integrationFence: 0 }, baselineProviders: structuredClone(providers), snapshots: [], publications: [], receipts: [], revisions: [] });
  let id = 0;
  const rendered: string[][] = [];
  const options: HostedServiceOptions = { siteId: "site", definition: "definition", storage: memory.storage, authorize: () => undefined,
    policy: { models: [{ providerId: "content", modelId: "note", entryIds: ["a", "b", "c", "hidden"], fields: [{ fieldId: "title", replace: true }], remove, unpublish }], collections: [], assets: [] },
    digest: async value => createHash("sha256").update(value).digest("hex"), createId: () => `id-${++id}`, now: () => timestamp,
    project: list => { rendered.push(list[0]!.entries.map(item => item.id)); return null; }, validateSubmission: () => undefined,
    ...(usage ? { entryUsage: usage } : {}) };
  const service = createHostedContentService(options);
  const expected = (): HostedIdentities => { const { draftRevision, baseline, definition } = memory.dump().state; return { draftRevision, baseline, definition }; };
  const run = (kind: "unpublish-entry" | "remove-entry" | "publish-entry", recordId: string, key = `${kind}-${recordId}-${id}`) => service.execute(actor, { kind, operationKey: key, expected: expected(), entry: ref("note", recordId) });
  async function publish(label: string) {
    const snapshot = (await service.execute(actor, { kind: "capture-snapshot", operationKey: `capture-${label}`, expected: expected() })).snapshot!;
    const { publication } = await service.execute(actor, { kind: "begin-publication", operationKey: `submit-${label}`, expected: expected(), snapshotId: snapshot.id });
    await service.recordStatus({ publicationId: publication!.id, snapshotId: snapshot.id, statusVersion: publication!.statusVersion + 1, status: "verified" });
    await service.recordConfirmedIntegration({ publicationId: publication!.id, snapshotId: snapshot.id, expectedBaseline: publication!.expectedBaseline, gitSha: `sha-${label}`, contentDigest: snapshot.digest });
    return snapshot;
  }
  return { service, run, publish, rendered, db: () => memory.dump() };
}
const unused = (): HostedEntryUsage => ({ coverage: "complete", uses: [] });

describe("hosted unpublish and remove", () => {
  it("refuses while usage outside Content is unknown, partial or present", async () => {
    await expect(fixture().run("remove-entry", "a")).rejects.toThrow(/Usage outside Content is unknown/);
    await expect(fixture({ usage: () => ({ coverage: "partial", uses: [] }) }).run("remove-entry", "a")).rejects.toThrow(/coverage is partial/);
    await expect(fixture({ usage: () => ({ coverage: "complete", uses: [{ kind: "route", label: "/notes/a/" }] }) }).run("unpublish-entry", "a")).rejects.toThrow(/route \/notes\/a\//);
  });

  it("refuses while another Entry references it, until that Entry is withdrawn too", async () => {
    const f = fixture({ usage: unused });
    await expect(f.run("remove-entry", "c")).rejects.toThrow(/in use by note\/b/);
    await f.run("remove-entry", "b");
    await f.run("remove-entry", "c");
    expect(f.db().state.lifecycleChanges).toEqual([{ entry: ref("note", "b"), change: "remove" }, { entry: ref("note", "c"), change: "remove" }]);
  });

  it("needs the model permission", async () => {
    await expect(fixture({ usage: unused, remove: false }).run("remove-entry", "a")).rejects.toMatchObject({ code: "forbidden" });
    await expect(fixture({ usage: unused, unpublish: false }).run("unpublish-entry", "a")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("delivers removal and unpublish at the next publication, and keeps working data until then", async () => {
    const f = fixture({ usage: unused });
    await f.run("remove-entry", "a");
    await f.run("unpublish-entry", "b");
    expect((await f.service.readEntry(actor, { perspective: "working", entry: ref("note", "a") })).lifecycleChange).toBe("remove");
    const snapshot = await f.publish("one");
    expect(snapshot.providers[0]!.entries.map(entry => [entry.id, entry.lifecycle])).toEqual([["b", "draft"], ["c", "published"], ["hidden", "draft"]]);
    expect(f.rendered.at(-1)).toEqual(["c"]);
    const after = f.db();
    expect(after.state.lifecycleChanges).toBeUndefined();
    expect(after.state.providers[0]!.entries.map(entry => entry.id)).toEqual(["b", "c", "hidden"]);
    expect(after.baselineProviders[0]!.entries.find(entry => entry.id === "b")!.lifecycle).toBe("draft");
    expect(after.state.providers[0]!.entries.find(entry => entry.id === "b")!.lifecycle).toBe("draft");
  });

  it("cancels a pending change and republishes an unpublished Entry", async () => {
    const f = fixture({ usage: unused });
    await f.run("remove-entry", "a");
    await f.run("publish-entry", "a");
    expect(f.db().state.lifecycleChanges).toBeUndefined();
    await expect(f.run("publish-entry", "a")).rejects.toMatchObject({ code: "invalid-value" });
    await expect(f.run("unpublish-entry", "hidden")).rejects.toMatchObject({ code: "invalid-value" });
    await f.run("publish-entry", "hidden");
    const snapshot = await f.publish("two");
    expect(snapshot.providers[0]!.entries.find(entry => entry.id === "hidden")!.lifecycle).toBe("published");
    expect(f.rendered.at(-1)).toContain("hidden");
  });
});
