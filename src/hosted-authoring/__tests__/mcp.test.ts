// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createHostedContentConformanceSeed } from "../../hosted-content/testing";
import { contentRecordsFromHostedProvider } from "../content-records";
import { MCP_PROTOCOL_VERSIONS } from "../../hosted-content/mcp";
import { createHostedAuthoringMcpHandler, createHostedAuthoringMcpSession } from "../mcp";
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

describe("authoring transport", () => {
  it("challenges cookie and build credentials, enforces live scope and supports each stateless version", async () => {
    const { options, grant } = await fixture();
    const resolve = vi.fn(async (request: Request) => {
      expect(request.headers.has("cookie")).toBe(false);
      return grant;
    });
    const handle = createHostedAuthoringMcpHandler({ ...options, allowedOrigins: [], resolve });
    const send = (data: unknown, headers = {}) => handle(new Request(target.resource, { method: "POST",
      headers: { authorization: "Bearer fixture", cookie: "session=ignored", accept: "application/json, text/event-stream", "content-type": "application/json", ...headers },
      body: JSON.stringify(data) }));
    const rpc = (method: string, params = {}) => ({ jsonrpc: "2.0", id: 1, method, params });
    for (const authorization of ["", "Bearer zcb_example"]) {
      const response = await send(rpc("ping"), { authorization });
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource/mcp/authoring");
    }
    expect(resolve).not.toHaveBeenCalled();
    expect((await send({}, { "content-type": "application/xml" })).status).toBe(415);
    expect((await send({}, { accept: "text/plain" })).status).toBe(406);
    expect((await send({}, { "mcp-protocol-version": "unsupported" })).status).toBe(400);
    expect((await send("a".repeat(262144))).status).toBe(413);
    grant.scopes = ["mcp:edit"];
    expect((await send(rpc("ping"))).status).toBe(403);
    grant.scopes = ["mcp:read"];
    for (const protocolVersion of MCP_PROTOCOL_VERSIONS) {
      const post = (message: unknown) => send(message, { "mcp-protocol-version": protocolVersion });
      expect(await (await post(rpc("initialize", { protocolVersion, clientInfo: { name: "fixture" }, capabilities: {} }))).json()).toMatchObject({ result: { protocolVersion } });
      expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
      expect(await (await post(rpc("ping"))).json()).toMatchObject({ result: {} });
      expect((await post(rpc("tools/list"))).status).toBe(200);
      const { result } = await (await post(rpc("tools/call", { name: "composer_guide" }))).json();
      expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
      expect((await post(rpc("tools/call", { name: "composer_content_apply" }))).status).toBe(403);
    }
  });
  it("pins discovery and direct refusal for all role and scope combinations", async () => {
    const { options, grant } = await fixture();
    const policy = await options.policy(grant);
    options.policy = async () => ({ ...policy, asset: () => true, folder: () => true });
    options.ledger = { read: vi.fn(), write: vi.fn() };
    options.reviewOrigin = target.issuer;
    options.reviewerAllowed = async () => true;
    options.workspace.commit = vi.fn();
    options.workspace.receipt = vi.fn();
    options.publish = { destination: "cms" } as NonNullable<AuthoringOptions["publish"]>;
    options.assets = { list: vi.fn(), maxBytes: 1024, decode: vi.fn(), stage: vi.fn() };
    options.preview = vi.fn();
    options.audit = { list: vi.fn() };
    const base = ["guide", "workspace_status", "models_list", "entries_list", "entry_get", "entry_history", "routes_list", "usage_get", "preview"];
    const all = [...base, "proposal_create", "proposal_get", "bulk_stage", "content_plan", "content_apply", "operation_get", "review_request",
      "publish_plan", "publish_apply", "assets_list", "asset_get", "asset_stage", "audit_list"];
    for (const role of ["member", "admin"] as const) {
      grant.role = role;
      for (let mask = 0; mask < 256; mask++) {
        grant.scopes = AUTHORING_SCOPES.filter((_, i) => mask & (1 << i));
        const session = createHostedAuthoringMcpSession(options);
        const list = await session.list();
        if (!(mask & 1)) { expect(list).toBeNull(); continue; }
        const expected = [...base];
        const publish = role === "admin" && (mask & 64);
        if (mask & 2) expected.push("proposal_create", "proposal_get");
        if (mask & 4) expected.push("content_plan", "content_apply");
        if ((mask & 12) === 12) expected.push("bulk_stage");
        if (publish || (mask & 4)) expected.push("operation_get", "review_request");
        if (publish) expected.push("publish_plan", "publish_apply");
        if (mask & 32) expected.push("assets_list", "asset_get");
        if ((mask & 36) === 36) expected.push("asset_stage");
        if (role === "admin" && (mask & 128)) expected.push("audit_list");
        expect(list!.tools.map(t => t.name).sort()).toEqual(expected.map(s => "composer_" + s).sort());
        for (const t of list!.tools) {
          expect(t.inputSchema.additionalProperties).toBe(false);
          expect(t.securitySchemes?.some(s => s.scopes.every(scope => grant.scopes.includes(scope)))).toBe(true);
          expect(t.annotations?.openWorldHint).toBe(false);
        }
        for (const name of all.filter(name => !expected.includes(name))) {
          expect(await session.call("composer_" + name, {})).toMatchObject({ error: { code: "access_denied" } });
        }
      }
    }
  }, 30000);
});
