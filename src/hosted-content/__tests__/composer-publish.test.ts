// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createHostedContentService } from "../service";
import { COMPOSER_PUBLISH_ACTOR, applyComposerPublish, planComposerPublish, type ComposerPublishSource } from "../sync";
import { createHostedContentConformancePolicy, createHostedContentConformanceSeed, createMemoryHostedStorage } from "../testing";
import { canonicalSerialize } from "../canonical";
import type { HostedProvider, HostedStorage } from "../types";

const digest = async (value: string) => createHash("sha256").update(value).digest("hex");
const timestamp = "2026-02-01T00:00:00.000Z";

function fixture() {
  const seed = createHostedContentConformanceSeed();
  const memory = createMemoryHostedStorage(seed);
  let id = 0;
  const createId = () => `id-${++id}`;
  const local = structuredClone(seed.baselineProviders);
  const source = (providers: HostedProvider[] = local, extra: Partial<ComposerPublishSource> = {}): ComposerPublishSource =>
    ({ origin: { kind: "native-workspace", id: "ws", captureDigest: "capture-1" }, gitSha: "1".repeat(40), definition: "definition-v1", providers: structuredClone(providers), ...extra });
  const options = (storage: HostedStorage = memory.storage) => ({ storage, digest, createId, now: () => timestamp, actorId: "reviewer" });
  return { seed, memory, local, source, options };
}
const entry = (providers: HostedProvider[], recordId: string) => providers[0]!.entries.find(item => item.id === recordId)!;

describe("reviewed Composer publish", () => {
  it("plans read-only, applies the reviewed digest on top of the planned head and records history", async () => {
    const { memory, local, source, options } = fixture();
    entry(local, "lesson-entry").values.title = "新しい講座";
    local[0]!.entries.push({ ...structuredClone(entry(local, "faq-initial")), id: "faq-2", values: { question: "Q2", answer: "A2" } });
    const before = memory.dump();
    const plan = await planComposerPublish(source(), options());
    expect(memory.dump()).toEqual(before);
    expect(plan.counts).toEqual({ added: 1, changed: 1, removed: 0, unchanged: 1 });
    expect(plan.entries.map(item => [item.entry.recordId, item.change, item.fields])).toEqual([
      ["faq-2", "added", ["answer", "question"]], ["lesson-entry", "changed", ["title"]],
    ]);
    expect(plan.target.headVersion).toBe("seed");
    expect(plan.next.baseline).toEqual({ gitSha: "1".repeat(40), contentDigest: await digest(canonicalSerialize(local)) });

    const result = await applyComposerPublish(source(), plan.digest, options());
    expect(result.status).toBe("applied");
    const after = memory.dump();
    expect(after.baselineProviders).toEqual(local);
    expect(after.state.providers).toEqual(local);
    expect(after.state.baseline).toEqual(plan.next.baseline);
    expect(after.state.integrationFence).toBe(1);
    expect(after.receipts.map(item => [item.actorId, item.operationKey])).toEqual([[COMPOSER_PUBLISH_ACTOR, plan.digest]]);
    expect(after.revisions.map(item => [item.entry.recordId, item.sequence, item.operation.kind, item.actor?.id ?? null])).toEqual([
      ["faq-2", 1, "composer-publish", "reviewer"], ["lesson-entry", 1, "initial", null], ["lesson-entry", 2, "composer-publish", "reviewer"],
    ]);

    // A retry after an unknown outcome is recognized; planning again finds nothing to do.
    expect((await applyComposerPublish(source(), plan.digest, options())).status).toBe("already-applied");
    const again = await planComposerPublish(source(), options());
    expect(again.upToDate).toBe(true);
    expect((await applyComposerPublish(source(), again.digest, options())).status).toBe("up-to-date");
    expect(memory.dump().state.integrationFence).toBe(1);
  });

  it("removes Entries the workspace no longer has", async () => {
    const { memory, local, source, options } = fixture();
    local[0]!.entries = local[0]!.entries.filter(item => item.id !== "faq-initial");
    entry(local, "lesson-entry").values.faqs = [];
    const plan = await planComposerPublish(source(), options());
    expect(plan.entries.map(item => [item.entry.recordId, item.change])).toEqual([["faq-initial", "removed"], ["lesson-entry", "changed"]]);
    await applyComposerPublish(source(), plan.digest, options());
    expect(memory.dump().baselineProviders[0]!.entries.map(item => item.id)).toEqual(["lesson-entry"]);
  });

  it("refuses when the workspace or the store changed since review, writing nothing", async () => {
    const { memory, local, source, options } = fixture();
    entry(local, "lesson-entry").values.title = "A";
    const plan = await planComposerPublish(source(), options());
    const changed = structuredClone(local);
    entry(changed, "lesson-entry").values.title = "B";
    const before = memory.dump();
    await expect(applyComposerPublish(source(changed), plan.digest, options())).rejects.toMatchObject({ code: "baseline-conflict" });
    expect(memory.dump()).toEqual(before);

    // Another publish lands between plan and apply.
    const other = structuredClone(local);
    entry(other, "faq-initial").values.answer = "other";
    await applyComposerPublish(source(other), (await planComposerPublish(source(other), options())).digest, options());
    const moved = memory.dump();
    await expect(applyComposerPublish(source(), plan.digest, options())).rejects.toMatchObject({ code: "baseline-conflict" });
    expect(memory.dump()).toEqual(moved);
  });

  it("commits only on top of the planned head version, without retrying", async () => {
    const { memory, local, source, options } = fixture();
    entry(local, "lesson-entry").values.title = "A";
    const plan = await planComposerPublish(source(), options());
    // A write that lands after apply read the head: the conditional commit refuses and apply does not retry.
    const racing: HostedStorage = { ...memory.storage, async commit(change) {
      const head = await memory.storage.readHead();
      await memory.storage.commit({ expectedVersion: head.version, head: { ...head, version: "racer" } });
      return memory.storage.commit(change);
    } };
    await expect(applyComposerPublish(source(), plan.digest, options(racing))).rejects.toMatchObject({ code: "baseline-conflict" });
    const after = memory.dump();
    expect(after.receipts).toEqual([]);
    expect(entry(after.baselineProviders, "lesson-entry").values.title).toBe("日本語の講座");
  });

  it("refuses a store with hosted drafts, pending lifecycle changes or a moved baseline", async () => {
    const { seed, memory, local, source, options } = fixture();
    let id = 0;
    const service = createHostedContentService({ siteId: "s", definition: "definition-v1", policy: createHostedContentConformancePolicy(), storage: memory.storage, authorize: () => undefined,
      digest, createId: () => `svc-${++id}`, now: () => timestamp, project: () => null, validateSubmission: () => undefined });
    const { draftRevision, baseline, definition } = seed.state;
    await service.execute({ id: "editor" }, { kind: "set-fields", operationKey: "edit", expected: { draftRevision, baseline, definition }, entry: { providerId: "content", modelId: "faq", recordId: "faq-initial" }, values: { answer: "hosted" }, clear: [] });
    entry(local, "lesson-entry").values.title = "A";
    await expect(planComposerPublish(source(), options())).rejects.toThrow(/edited there and never published.*faq-initial/);

    const fresh = fixture();
    await expect(planComposerPublish(fresh.source(fresh.local, { basedOn: { gitSha: "f".repeat(40), contentDigest: "x" } }), fresh.options())).rejects.toThrow(/moved since this workspace last published/);
    const lifecycle = createMemoryHostedStorage({ ...fresh.seed, state: { ...fresh.seed.state, lifecycleChanges: [{ entry: { providerId: "content", modelId: "faq", recordId: "faq-initial" }, change: "unpublish" }] } });
    await expect(planComposerPublish(fresh.source(), fresh.options(lifecycle.storage))).rejects.toThrow(/pending unpublish or remove/);
  });

  it("with supersedeStoreDrafts, names the store's own drafts and pending changes in the plan and replaces them", async () => {
    const { seed, memory, local, source, options } = fixture();
    let id = 0;
    const service = createHostedContentService({ siteId: "s", definition: "definition-v1", policy: createHostedContentConformancePolicy(), storage: memory.storage, authorize: () => undefined,
      digest, createId: () => `svc-${++id}`, now: () => timestamp, project: () => null, validateSubmission: () => undefined });
    const { draftRevision, baseline, definition } = seed.state;
    await service.execute({ id: "editor" }, { kind: "set-fields", operationKey: "edit", expected: { draftRevision, baseline, definition }, entry: { providerId: "content", modelId: "faq", recordId: "faq-initial" }, values: { answer: "hosted" }, clear: [] });
    entry(local, "lesson-entry").values.title = "A";
    const replace = { ...options(), supersedeStoreDrafts: true };
    const plan = await planComposerPublish(source(), replace);
    expect(plan.supersededStoreDrafts).toEqual(["draft content/faq/faq-initial"]);
    expect(plan.entries.map(item => item.entry.recordId)).toEqual(["lesson-entry"]);
    expect((await applyComposerPublish(source(), plan.digest, replace)).status).toBe("applied");
    const after = memory.dump();
    expect(entry(after.state.providers, "faq-initial").values.answer).toBe(entry(local, "faq-initial").values.answer);
    expect(after.state.providers).toEqual(after.baselineProviders);
    // The store is plain again: a normal publish plans nothing.
    expect((await planComposerPublish(source(), options())).upToDate).toBe(true);

    const fresh = fixture();
    const lifecycle = createMemoryHostedStorage({ ...fresh.seed, state: { ...fresh.seed.state, lifecycleChanges: [{ entry: { providerId: "content", modelId: "faq", recordId: "faq-initial" }, change: "unpublish" }] } });
    const pending = await planComposerPublish(fresh.source(), { ...fresh.options(lifecycle.storage), supersedeStoreDrafts: true });
    expect([pending.supersededStoreDrafts, pending.upToDate]).toEqual([["unpublish content/faq/faq-initial"], false]);
    expect((await applyComposerPublish(fresh.source(), pending.digest, { ...fresh.options(lifecycle.storage), supersedeStoreDrafts: true })).status).toBe("applied");
    expect(lifecycle.dump().state.lifecycleChanges ?? []).toEqual([]);
  });

  it("never counts bookkeeping (generation, updatedAt) as a change", async () => {
    const { local, source, options } = fixture();
    for (const item of local[0]!.entries) Object.assign(item, { generation: item.generation + 7, updatedAt: "2030-01-01T00:00:00.000Z" });
    const plan = await planComposerPublish(source(), options());
    expect([plan.entries, plan.counts.changed, plan.upToDate]).toEqual([[], 0, true]);
  });

  it("refuses content that is not a valid graph", async () => {
    const { local, source, options } = fixture();
    entry(local, "lesson-entry").values.faqs = [{ providerId: "content", modelId: "faq", recordId: "missing" }];
    await expect(planComposerPublish(source(), options())).rejects.toMatchObject({ code: "invalid-value" });
    const broken = structuredClone(local);
    entry(broken, "lesson-entry").values.faqs = [{ providerId: "content", modelId: "faq", recordId: "faq-initial" }];
    broken[0]!.entries.push({ ...structuredClone(entry(broken, "faq-initial")) });
    await expect(planComposerPublish(source(broken), options())).rejects.toThrow(/Duplicate or malformed entry/);
  });

  it("runs host validation at plan and apply", async () => {
    const { local, source, options } = fixture();
    const validate = (providers: HostedProvider[]) => { if (providers[0]!.entries.some(item => item.values.title === "")) throw new Error("title is required"); };
    entry(local, "lesson-entry").values.title = "";
    await expect(planComposerPublish(source(), { ...options(), validate })).rejects.toThrow("title is required");
    await expect(applyComposerPublish(source(), "anything", { ...options(), validate })).rejects.toThrow("title is required");
  });

  it("names the incomplete Entry when the host refuses, and leaves other refusals as they are", async () => {
    const { local, source, options } = fixture();
    const refuse = () => { throw new Error("content is invalid"); };
    entry(local, "lesson-entry").values.title = "";
    const refused = await planComposerPublish(source(), { ...options(), validate: refuse }).catch(error => error);
    expect(refused.code).toBe("incomplete");
    expect(refused.message).toContain("content is invalid");
    expect(refused.message).toContain('lesson/lesson-entry: Required field "Title" is empty.');
    expect(refused.message).not.toContain("faq-initial");
    expect(refused.diagnostics.map((issue: { entryId: string; fieldId: string }) => [issue.entryId, issue.fieldId])).toEqual([["lesson-entry", "title"]]);
    // What visitors do not see may lack anything, so it says nothing about the refusal.
    entry(local, "lesson-entry").lifecycle = "draft";
    await expect(planComposerPublish(source(), { ...options(), validate: refuse })).rejects.toThrow(/^content is invalid$/);
    Object.assign(entry(local, "lesson-entry"), { lifecycle: "published", values: { ...entry(local, "lesson-entry").values, title: "Complete" } });
    await expect(planComposerPublish(source(), { ...options(), validate: refuse })).rejects.toThrow(/^content is invalid$/);
  });
});
