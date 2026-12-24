// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createComposerPublishEndpoint, type ComposerPublishEndpointOptions, type ComposerPublishRecord } from "../publish-endpoint";
import { planComposerPublish, type ComposerPublishSource } from "../sync";
import { createHostedContentConformanceSeed, createMemoryHostedStorage } from "../testing";
import type { HostedProvider } from "../types";

const digest = async (value: string) => createHash("sha256").update(value).digest("hex");
const ORIGIN = "https://cms.example.test";
interface Body { ok: boolean; plan: { digest: string; counts: unknown }; receipt: { status: string }; error: { code: string; message: string } }

function fixture(overrides: Partial<ComposerPublishEndpointOptions> = {}) {
  const seed = createHostedContentConformanceSeed();
  const memory = createMemoryHostedStorage(seed);
  let id = 0;
  const records: ComposerPublishRecord[] = [];
  const authorized: string[] = [];
  const endpoint = createComposerPublishEndpoint({
    path: "/api/publish", storage: () => memory.storage, digest, createId: () => `id-${++id}`, now: () => "2026-12-24T00:00:00.000Z",
    authorize(request, action) {
      authorized.push(action);
      const header = request.headers.get("authorization");
      if (header === "Bearer member") return { actorId: "member-a" };
      if (header === "Bearer second") return { actorId: "member-b" };
      if (header === "Bearer reader" && action === "plan") return { actorId: "member-b" };
      return new Response(JSON.stringify({ error: header ? "insufficient_scope" : "unauthorized" }), { status: header ? 403 : 401 });
    },
    record(record) { records.push(record); return { publishedBy: records[0]!.actorId }; },
    ...overrides,
  });
  const local = structuredClone(seed.baselineProviders);
  local[0]!.entries.find(item => item.id === "lesson-entry")!.values.title = "Remote title";
  const source = (providers: HostedProvider[] = local): ComposerPublishSource => ({ origin: { kind: "native-workspace", id: "ws", captureDigest: "c" }, gitSha: "1".repeat(40), definition: "definition-v1", providers: structuredClone(providers) });
  const post = async (action: string, body: unknown, { token = "member", headers = {} }: { token?: string | null; headers?: Record<string, string> } = {}) => {
    const response = (await endpoint(new Request(`${ORIGIN}/api/publish/${action}`, { method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) })))!;
    return { status: response.status, headers: response.headers, body: await response.json() as Body };
  };
  return { memory, endpoint, records, authorized, local, source, post };
}

describe("composer publish endpoint", () => {
  it("plans read-only, applies the approved digest as the authorized member and recognizes a retry", async () => {
    const { memory, records, source, post } = fixture();
    const before = memory.dump();
    const planned = await post("plan", { source: source() });
    expect(planned.status).toBe(200);
    expect(planned.headers.get("cache-control")).toBe("no-store");
    expect(planned.body.plan.counts).toEqual({ added: 0, changed: 1, removed: 0, unchanged: 1 });
    expect(memory.dump()).toEqual(before);
    const applied = await post("apply", { source: source(), digest: planned.body.plan.digest });
    expect(applied.status).toBe(200);
    expect(applied.body.receipt).toMatchObject({ status: "applied", digest: planned.body.plan.digest, publishedBy: "member-a", counts: { changed: 1 } });
    expect(memory.dump().revisions.filter(item => item.operation.kind === "composer-publish").map(item => item.actor?.id)).toEqual(["member-a"]);
    const retried = await post("apply", { source: source(), digest: planned.body.plan.digest });
    expect(retried.body.receipt).toMatchObject({ status: "already-applied", publishedBy: "member-a" });
    expect(records.map(item => item.status)).toEqual(["applied", "already-applied"]);
  });

  it("attributes a retry by another member to the original publisher, from the stored receipt", async () => {
    const records: ComposerPublishRecord[] = [];
    const { source, post, memory } = fixture({ record(record) { records.push(record); } });
    const planned = (await post("plan", { source: source() })).body.plan;
    expect((await post("apply", { source: source(), digest: planned.digest })).body.receipt).toMatchObject({ status: "applied", publishedBy: "member-a" });
    expect(memory.dump().receipts.find(item => item.operationKey === planned.digest)?.result.publishedBy).toBe("member-a");
    const retried = await post("apply", { source: source(), digest: planned.digest }, { token: "second" });
    expect(retried.body.receipt).toMatchObject({ status: "already-applied", publishedBy: "member-a" });
    expect(records).toEqual([{ status: "applied", digest: planned.digest, actorId: "member-a" }, { status: "already-applied", digest: planned.digest, actorId: "member-a" }]);
  });

  it("refuses a stale digest and a moved basedOn with 409, writing nothing", async () => {
    const { memory, source, post, local } = fixture();
    const planned = (await post("plan", { source: source() })).body.plan;
    const changed = structuredClone(local);
    changed[0]!.entries[0]!.values.title = "Other";
    const before = memory.dump();
    const stale = await post("apply", { source: source(changed), digest: planned.digest });
    expect([stale.status, stale.body.error.code]).toEqual([409, "baseline-conflict"]);
    const moved = await post("plan", { source: { ...source(), basedOn: { gitSha: "f".repeat(40), contentDigest: "x" } } });
    expect([moved.status, moved.body.error.code]).toEqual([409, "baseline-conflict"]);
    expect(memory.dump()).toEqual(before);
  });

  it("authorizes before reading the body and passes refusals through", async () => {
    const { authorized, source, post, memory } = fixture();
    expect((await post("plan", "{not json", { token: null })).status).toBe(401);
    const plan = await planComposerPublish(source(), { storage: memory.storage, digest });
    const reader = await post("apply", { source: source(), digest: plan.digest }, { token: "reader" });
    expect([reader.status, reader.body.error as unknown]).toEqual([403, "insufficient_scope"]);
    expect((await post("plan", { source: source() }, { token: "reader" })).status).toBe(200);
    expect(authorized).toEqual(["plan", "apply", "plan"]);
  });

  it("bounds and validates the request", async () => {
    const { endpoint, source, post } = fixture({ maxBytes: 64 });
    expect((await post("plan", { source: source() })).status).toBe(413);
    expect((await post("plan", { source: {} }, { headers: { "content-type": "text/plain" } })).status).toBe(415);
    const small = fixture();
    expect((await small.post("plan", "{")).status).toBe(400);
    expect((await small.post("plan", { source: source(), extra: 1 })).status).toBe(400);
    expect((await small.post("apply", { source: source() })).body.error.code).toBe("invalid-request");
    expect((await small.post("plan", { source: { origin: null } })).status).toBe(400);
    const get = (await endpoint(new Request(`${ORIGIN}/api/publish/plan`)))!;
    expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
    expect(await endpoint(new Request(`${ORIGIN}/api/publish/other`, { method: "POST" }))).toBeNull();
    expect(() => createComposerPublishEndpoint({ path: "/api/publish/", authorize: () => ({ actorId: "x" }), storage: () => { throw new Error(); }, digest, createId: () => "", now: () => "" })).toThrow();
  });

  it("shows host validation messages and reports a failed record without hiding the apply", async () => {
    const refusing = fixture({ validate: () => { throw new Error("Title repeats the suffix"); } });
    const refused = await refusing.post("plan", { source: refusing.source() });
    expect([refused.status, refused.body.error]).toEqual([422, { code: "invalid-value", message: "Title repeats the suffix" }]);
    let fail = true;
    const recording = fixture({ record: () => { if (fail) throw new Error("teams database down"); } });
    const plan = (await recording.post("plan", { source: recording.source() })).body.plan;
    const failed = await recording.post("apply", { source: recording.source(), digest: plan.digest });
    expect([failed.status, failed.body.error.code]).toEqual([500, "record-failed"]);
    expect(JSON.stringify(failed.body)).not.toContain("teams database down");
    fail = false;
    expect((await recording.post("apply", { source: recording.source(), digest: plan.digest })).body.receipt.status).toBe("already-applied");
  });
});
