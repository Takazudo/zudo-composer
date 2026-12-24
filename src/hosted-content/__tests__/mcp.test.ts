// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createMcpDispatcher, createStreamableHttpMcpHandler, mcpToolFailure, narrowFieldPolicy, type McpToolSession } from "../mcp";

const session: McpToolSession = {
  async list() { return { tools: [{ name: "echo", inputSchema: { type: "object" } }] }; },
  async call(name, args) { return name === "echo" ? { ok: true, data: args } : mcpToolFailure("access_denied"); },
};
const serverInfo = { name: "test", version: "1" };
const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c" } } };

describe("transport-neutral dispatcher", () => {
  it("runs the stateful handshake before tools", async () => {
    const dispatcher = createMcpDispatcher({ lifecycle: "stateful", session, serverInfo });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 1, method: "tools/list" })).toMatchObject({ response: { error: { code: -32600, message: "Not initialized" } } });
    expect(await dispatcher.receive(init)).toMatchObject({ kind: "reply", invalid: false, response: { result: { protocolVersion: "2025-06-18", serverInfo } } });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 2, method: "tools/list" })).toMatchObject({ response: { error: { message: "Not initialized" } } });
    expect(await dispatcher.receive({ jsonrpc: "2.0", method: "notifications/initialized" })).toEqual({ kind: "accepted" });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { a: 1 } } }))
      .toMatchObject({ response: { id: 3, result: { isError: false, structuredContent: { ok: true, data: { a: 1 } } } } });
    expect(await dispatcher.receive(init)).toMatchObject({ response: { error: { code: -32601 } } });
  });

  it("answers every message on its own when stateless and creates the session lazily", async () => {
    let created = 0;
    const dispatcher = createMcpDispatcher({ lifecycle: "stateless", serverInfo, instructions: "Read first", session: () => { created++; return session; } });
    expect(await dispatcher.receive(init)).toMatchObject({ response: { result: { instructions: "Read first" } } });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 2, method: "ping" })).toMatchObject({ response: { result: {} } });
    expect(created).toBe(0);
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nope" } })).toMatchObject({ response: { result: { isError: true } } });
    expect(created).toBe(1);
  });

  it("refuses malformed messages and reports a failing session as unavailable", async () => {
    const broken: McpToolSession = { async list() { return null; }, async call() { throw new Error("boom"); } };
    const dispatcher = createMcpDispatcher({ lifecycle: "stateless", serverInfo, session: broken });
    expect(await dispatcher.receive(null)).toMatchObject({ invalid: true, response: { id: null, error: { code: -32600 } } });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: {}, method: "ping" })).toMatchObject({ invalid: true, response: { error: { message: "Invalid request id" } } });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 1, result: {} })).toMatchObject({ invalid: true });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 1, method: "tools/list" })).toMatchObject({ response: { error: { code: -32603 } } });
    expect(await dispatcher.receive({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "x" } })).toMatchObject({ response: { error: { code: -32603 } } });
    const http = createMcpDispatcher({ lifecycle: "stateless", serverInfo, session, acceptResponses: true });
    expect(await http.receive({ jsonrpc: "2.0", id: 1, result: {} })).toEqual({ kind: "accepted" });
  });
});

describe("Streamable HTTP transport", () => {
  const handler = createStreamableHttpMcpHandler({ allowedOrigins: ["http://editor.test"], session: () => session,
    authenticate: request => request.headers.get("authorization") === "Bearer good" ? { id: "grant" } : null });
  const post = (body: unknown, headers: Record<string, string> = {}) => handler(new Request("http://host.test/mcp", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer good", ...headers } }));

  it("enforces the transport rules before dispatching", async () => {
    expect((await handler(new Request("http://host.test/mcp"))).status).toBe(405);
    expect((await post(init, { authorization: "" })).headers.get("www-authenticate")).toMatch(/^Bearer /);
    expect((await post(init, { origin: "http://evil.test" })).status).toBe(403);
    expect((await post(init, { accept: "application/json" })).status).toBe(406);
    expect((await post(init, { "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
    expect((await post([init])).status).toBe(400);
    expect((await post("{")).status).toBe(400);
    expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await post("x".repeat(256 * 1024 + 1))).status).toBe(413);
  });

  it("dispatches a tool call with a JSON response", async () => {
    const response = await post({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "echo", arguments: { b: 2 } } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 7, result: { structuredContent: { ok: true, data: { b: 2 } } } });
  });
});

describe("field policy narrowing", () => {
  const policy = [{ providerId: "p", modelId: "a", fieldIds: ["title", "summary"] }, { providerId: "p", modelId: "b", fieldIds: ["body"] }];
  it("keeps the host policy without a grant list and never widens it", () => {
    expect(narrowFieldPolicy(policy)).toEqual(policy);
    expect(narrowFieldPolicy(policy, [{ providerId: "p", modelId: "a", fieldIds: ["title", "author"] }]))
      .toEqual([{ providerId: "p", modelId: "a", fieldIds: ["title"] }, { providerId: "p", modelId: "b", fieldIds: [] }]);
    expect(() => narrowFieldPolicy(undefined as never)).toThrow(TypeError);
  });
});
