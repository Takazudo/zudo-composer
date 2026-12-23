/* global Response */
// Runtime-neutral MCP Streamable HTTP transport for a hosted Content site. Host code, not tool code: it runs in
// the Worker and imports nothing from Node. The host supplies authentication and the tool session; this module
// only enforces the transport rules (single JSON-RPC message per POST, JSON responses, Origin and protocol-version
// checks, size limit) and the same JSON-RPC dispatch as Composer's local stdio adapter (`server/mcp/stdio.mjs`).
//
// Stateless by design: no Mcp-Session-Id is issued and no server-to-client stream is offered (GET answers 405).
// Every request is authenticated again, so a revoked or expired grant stops working on the next call.

export const MCP_PATH = "/mcp";
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
// Spec: a server that receives no MCP-Protocol-Version header assumes 2025-03-26.
const DEFAULT_VERSION = "2025-03-26";
const MAX_BODY = 256 * 1024;

const json = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body),
  { status, headers: { ...(body === null ? {} : { "content-type": "application/json; charset=utf-8" }), "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
const rpcError = (id, code, message, status = 200) => json(status, { jsonrpc: "2.0", id, error: { code, message } });

/**
 * `authenticate(request)` is the host-owned hook: it returns a grant (`{ profile, ... }`) for a valid credential,
 * or null. `session(grant)` returns `{ list(), call(name, args) }` for that grant. `allowedOrigins` holds the
 * exact origins a browser-based client may use; requests without an Origin header (non-browser clients) pass.
 * `challenge` is the WWW-Authenticate value sent with 401.
 */
export function createRemoteMcpHandler({ authenticate, session, allowedOrigins, challenge = 'Bearer realm="composer-mcp"', serverInfo = { name: "zudo-composer-hosted", version: "1.0.0" } }) {
  return async function handle(request) {
    const origin = request.headers.get("origin");
    if (origin !== null && !allowedOrigins.includes(origin)) return json(403, { error: "forbidden", message: "Origin not allowed" });
    if (request.method === "GET" || request.method === "DELETE") return json(405, { error: "method-not-allowed", message: "This server offers no stream and no session to end." }, { allow: "POST" });
    if (request.method !== "POST") return json(405, { error: "method-not-allowed", message: "Use POST" }, { allow: "POST" });
    const accept = request.headers.get("accept") ?? "";
    if (!/application\/json|\*\/\*/.test(accept) || !/text\/event-stream|\*\/\*/.test(accept)) return json(406, { error: "not-acceptable", message: "Accept must list application/json and text/event-stream" });
    if (!/^application\/json\b/.test(request.headers.get("content-type") ?? "")) return json(415, { error: "unsupported-media-type", message: "Send application/json" });
    const version = request.headers.get("mcp-protocol-version");
    if (version !== null && !MCP_PROTOCOL_VERSIONS.includes(version)) return json(400, { error: "unsupported-protocol-version", supported: MCP_PROTOCOL_VERSIONS });
    const grant = await authenticate(request);
    if (!grant) return json(401, { error: "unauthorized", message: "A valid bearer credential is required" }, { "www-authenticate": challenge });
    const text = await request.text();
    if (text.length > MAX_BODY) return rpcError(null, -32600, "Request exceeds size limit", 413);
    let message;
    try { message = JSON.parse(text); } catch { return rpcError(null, -32700, "Parse error", 400); }
    if (Array.isArray(message)) return rpcError(null, -32600, "Batches are not supported", 400);
    if (message?.jsonrpc !== "2.0") return rpcError(null, -32600, "Invalid request", 400);
    // A notification or a client response: accepted without a body.
    if (!Object.hasOwn(message, "id") || typeof message.method !== "string") return json(202, null);
    const { id, method, params = {} } = message;
    if (typeof id !== "string" && !Number.isSafeInteger(id)) return rpcError(null, -32600, "Invalid request id", 400);
    const result = value => json(200, { jsonrpc: "2.0", id, result: value });
    try {
      if (method === "ping") return result({});
      if (method === "initialize") {
        if (typeof params?.protocolVersion !== "string" || !params?.clientInfo?.name || !params.capabilities) return rpcError(id, -32602, "Invalid initialization");
        return result({ protocolVersion: MCP_PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } }, serverInfo,
          instructions: "Read with composer_guide first. Proposals need human review in the site's authenticated editor; there is no approval or publication tool." });
      }
      const tools = session(grant, { protocolVersion: version ?? DEFAULT_VERSION });
      if (method === "tools/list") return result(await tools.list());
      if (method !== "tools/call") return rpcError(id, -32601, "Method not found");
      if (typeof params?.name !== "string") return rpcError(id, -32602, "Invalid tool name");
      const response = await tools.call(params.name, params.arguments === undefined ? {} : params.arguments);
      return result({ isError: !response.ok, structuredContent: response, content: [{ type: "text", text: JSON.stringify(response) }] });
    } catch {
      return rpcError(id, -32603, "Service unavailable");
    }
  };
}
