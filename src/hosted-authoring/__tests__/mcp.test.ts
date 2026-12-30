// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createHostedContentConformanceSeed } from "../../hosted-content/testing";
import { contentRecordsFromHostedProvider } from "../content-records";
import { createHostedAuthoringMcpSession } from "../mcp";
import { AUTHORING_SCOPES, existingAuthoringWorkspace, type AuthoringGrant, type AuthoringOptions } from "../mcp-access";
import { createD1HostedAuthoringStore } from "../store";

const target = { issuer: "https://cms.example", resource: "https://cms.example/mcp/authoring", projectId: "demo", environment: "trial", workspaceId: "demo" };
const lesson = { modelId: "lesson", recordId: "lesson-entry" };
async function fixture() {
  const provider = createHostedContentConformanceSeed().baselineProviders[0]!;
  const records = await contentRecordsFromHostedProvider(provider);
  const grant: AuthoringGrant = { ...target, kind: "app", userId: "reader", clientId: "client", grantId: "grant", role: "member", scopes: AUTHORING_SCOPES };
  const head = { schemaVersion: 1 as const, generation: 0, mutationToken: "a".repeat(64), records };
  const options: AuthoringOptions = {
    target, authorize: async () => grant,
    workspace: { workspaceId: "demo", snapshot: async () => head, current: async () => head.mutationToken },
    published: async () => ({ ...provider, active: true, release: "one", integration: "cms-only" }),
    policy: async () => ({ revision: "fixed", scopes: AUTHORING_SCOPES, model: m => m === "lesson", entry: () => true, field: (_, f) => f !== "price", path: p => p === "/visible" }),
    routes: async () => ["/visible", "/hidden"],
    usage: async () => ({ complete: true, paths: ["/hidden"] }),
  };
  const session = createHostedAuthoringMcpSession(options);
  const call = (name: string, args = {}) => session.call("composer_" + name, args);
  const guide = await call("guide");
  if (!guide.ok) throw new Error(JSON.stringify(guide));
  return { options, session, call, grant, head, source: (guide.data as { source: string }).source };
}
describe("existing authoring workspace", () => {
  it("filters fields, references, paths, counts and history without touching the snapshot", async () => {
    const { call, source, head } = await fixture();
    const before = structuredClone(head);
    const read = await call("entry_get", { ...lesson, source, perspective: "saved" });
    expect(read).toMatchObject({ ok: true, data: { complete: null, values: { title: "日本語の講座" } } });
    expect(JSON.stringify(read)).not.toMatch(/price|faq/);
    expect(await call("routes_list", { source, perspective: "published" })).toMatchObject({ data: { items: ["/visible"] } });
    expect(await call("usage_get", { source, ...lesson })).toMatchObject({ data: { coverage: "partial", items: [] } });
    expect(await call("entry_history", { source, ...lesson, query: { kind: "list" } })).toMatchObject({ ok: true });
    expect(await call("workspace_status")).toMatchObject({ data: { counts: { unchanged: 1 } } });
    expect(head).toEqual(before);
  });
  it("requires exact live authority even on direct and cached calls", async () => {
    const { call, source, session, grant, options, head } = await fixture();
    expect((await session.list())?.tools.map(t => t.name)).toEqual(["composer_guide", "composer_workspace_status", "composer_models_list", "composer_entries_list", "composer_entry_get", "composer_entry_history", "composer_routes_list", "composer_usage_get"]);
    expect(await call("preview", {})).toMatchObject({ ok: false });
    expect(await call("guide", { projectId: "demo" })).toMatchObject({ error: { code: "validation" } });
    head.mutationToken = "b".repeat(64);
    expect(await call("entry_get", { source, ...lesson, perspective: "saved" })).toMatchObject({ error: { code: "stale_source" } });
    for (const changed of [{ issuer: "https://other.example" }, { resource: "/mcp" }, { projectId: "other" }, { workspaceId: "other" }, { scopes: ["read", "publish"] }]) {
      options.authorize = async () => ({ ...grant, ...changed });
      expect(await createHostedAuthoringMcpSession(options).list()).toBeNull();
    }
    options.authorize = async () => ({ ...grant, grantId: "new" });
    expect(await call("guide")).toMatchObject({ error: { code: "access_denied" } });
    options.authorize = async () => null;
    expect(await session.list()).toBeNull();
  });
  it("never initializes missing tables", async () => {
    const { call, options } = await fixture();
    const prepare = vi.fn(() => { throw new Error("private"); });
    options.workspace = existingAuthoringWorkspace(createD1HostedAuthoringStore({ prepare, batch: vi.fn() }, { domains: ["content"] }), "demo");
    expect(await call("guide")).toMatchObject({ error: { code: "configuration_required" } });
    expect(prepare).toHaveBeenCalledWith(expect.stringMatching(/^SELECT /));
  });
});
