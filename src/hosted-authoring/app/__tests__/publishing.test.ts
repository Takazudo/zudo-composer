import { describe, expect, it } from "vitest";
import { CONTENT_PROVIDERS } from "../../../content/library/types";
import { hostedPublishing } from "../site";

const BASE = "/projects/demo/api/authoring";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("hostedPublishing", () => {
  it("offers no Publish when the server has no publish target, and fails when it cannot be asked", async () => {
    expect(await hostedPublishing(BASE, (async () => new Response("", { status: 404 })) as typeof fetch)).toBeNull();
    await expect(hostedPublishing(BASE, (async () => { throw new TypeError("offline"); }) as typeof fetch)).rejects.toThrow(/does not answer/);
    await expect(hostedPublishing(BASE, (async () => new Response("down", { status: 503 })) as typeof fetch)).rejects.toThrow(/could not be read/);
  });

  it("names the workspace's provider in the plan and passes refusal codes on", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).slice(BASE.length);
      calls.push(`${init?.method ?? "GET"} ${path} ${init?.body ?? ""}`);
      if (path === "/publish/access") return json(200, { canPublish: true });
      if (path === "/publish/plan") return json(200, { digest: "d1", target: { definition: "a" }, next: { definition: "a" }, models: { added: [], changed: [], removed: [] }, entries: [{ entry: { providerId: "hosted-pinsel", modelId: "faq", recordId: "faq-new" }, change: "added", fields: ["question"], lifecycle: { from: null, to: "published" } }] });
      return json(409, { code: "baseline-conflict", message: "Changed since review." });
    }) as typeof fetch;
    const publishing = (await hostedPublishing(BASE, fetchImpl))!;
    expect(publishing.canPublish).toBe(true);
    expect(await publishing.plan()).toEqual({ digest: "d1", structureChanged: false, entries: [{ entry: { providerId: CONTENT_PROVIDERS.filesystem.id, modelId: "faq", recordId: "faq-new" }, change: "added", fields: ["question"], lifecycle: { from: null, to: "published" } }] });
    await expect(publishing.apply("d1")).rejects.toMatchObject({ code: "baseline-conflict", message: "Changed since review." });
    expect(calls).toEqual(["GET /publish/access ", "POST /publish/plan {}", 'POST /publish/apply {"digest":"d1"}']);
  });

  it("reports a structure change when only the definition or models differ", async () => {
    const plans = [
      { digest: "d", target: { definition: "a" }, next: { definition: "b" }, models: { added: [], changed: [], removed: [] }, entries: [] },
      { digest: "d", target: { definition: "a" }, next: { definition: "a" }, models: { added: [], changed: ["faq"], removed: [] }, entries: [] },
    ];
    const fetchImpl = (async (input: RequestInfo | URL) => String(input).endsWith("/access") ? json(200, { canPublish: false }) : json(200, plans.shift())) as typeof fetch;
    const publishing = (await hostedPublishing(BASE, fetchImpl))!;
    expect(publishing.canPublish).toBe(false);
    expect([(await publishing.plan()).structureChanged, (await publishing.plan()).structureChanged]).toEqual([true, true]);
  });
});
