// Portable MCP core: one JSON-RPC dispatcher for every transport, the Streamable HTTP transport over Web
// Request/Response, and the hosted `read` / `propose` tool profiles. No Node, filesystem, process or credentials:
// it runs in a Worker and in Node alike. Hosts inject authentication, the site's service, the proposal store and
// the published projection; Composer's local stdio adapter (`zudo-composer mcp`) uses the same dispatcher.
import { z } from "zod";
import type { JsonValue } from "@zudo-composer/component-contract";
import { createContentAiService, type ContentAiFieldPolicy, type ContentAiProposal, type ContentAiProposalStore, type ContentAiProposer, type ContentAiService } from "../content/editorial/ai";
import { EditorialError } from "../content/editorial/types";
import type { ContentEntryRef } from "../content/model";
import { createHostedContentEditorial } from "./editorial";
import { HostedContentError, type HostedService } from "./types";

/** Protocol versions this core speaks, newest first. */
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
/** Spec: a Streamable HTTP server that receives no MCP-Protocol-Version header assumes this version. */
export const MCP_DEFAULT_HTTP_PROTOCOL_VERSION = "2025-03-26";

export type McpRecovery = "correct_input" | "reread" | "reauthorize" | "stop";
export type McpToolEnvelope =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; recovery: McpRecovery; message: string } };
export interface McpToolDescriptor { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  securitySchemes?: readonly { type: "oauth2"; scopes: readonly string[] }[];
}
/** One grant's tools. `list()` answers null when the grant is no longer usable. */
export interface McpToolSession {
  list(): Promise<{ tools: McpToolDescriptor[] } | null>;
  call(name: string, args: unknown): Promise<McpToolEnvelope>;
  close?(): void;
}
export interface McpServerInfo { name: string; version: string }
type JsonRpcId = string | number | null;
export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string } };
/** `accepted`: a notification or client response, no reply. `invalid`: the message itself was malformed. */
export type McpReceipt = { kind: "accepted" } | { kind: "reply"; invalid: boolean; response: JsonRpcResponse };

export interface McpDispatcherOptions {
  /**
   * `stateful`: one connection with the initialize → notifications/initialized handshake (stdio).
   * `stateless`: every message stands alone and initialize may come at any time (Streamable HTTP without sessions).
   */
  lifecycle: "stateful" | "stateless";
  serverInfo: McpServerInfo;
  instructions?: string;
  /** The tool session, or a function that creates it on first use. */
  session: McpToolSession | (() => McpToolSession | Promise<McpToolSession>);
  /** Treat an `id`-bearing message without a method (a client response) as accepted instead of invalid. */
  acceptResponses?: boolean;
}
export interface McpDispatcher { receive(message: unknown): Promise<McpReceipt> }

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The transport-neutral JSON-RPC dispatcher: initialize, ping, tools/list and tools/call. */
export function createMcpDispatcher(options: McpDispatcherOptions): McpDispatcher {
  let phase: "new" | "waiting" | "ready" = options.lifecycle === "stateless" ? "ready" : "new";
  let session: McpToolSession | null = typeof options.session === "function" ? null : options.session;
  const tools = async () => session ??= await (options.session as () => McpToolSession | Promise<McpToolSession>)();
  const reply = (id: JsonRpcId, body: { result: unknown } | { error: { code: number; message: string } }, invalid = false): McpReceipt =>
    ({ kind: "reply", invalid, response: { jsonrpc: "2.0", id, ...body } as JsonRpcResponse });
  const error = (code: number, message: string) => ({ error: { code, message } });
  const unavailable = () => error(-32603, "Service unavailable");

  async function dispatch(method: string, params: Record<string, unknown>) {
    if (method === "ping") return { result: {} };
    if (method === "initialize" && (options.lifecycle === "stateless" || phase === "new")) {
      const requested = params.protocolVersion;
      if (typeof requested !== "string" || !record(params.clientInfo) || !params.clientInfo.name || !params.capabilities) return error(-32602, "Invalid initialization");
      if (options.lifecycle === "stateful") phase = "waiting";
      return { result: { protocolVersion: (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } }, serverInfo: options.serverInfo, ...(options.instructions ? { instructions: options.instructions } : {}) } };
    }
    if (phase !== "ready") return error(-32600, "Not initialized");
    if (method === "tools/list") {
      const list = await (await tools()).list();
      return list ? { result: list } : unavailable();
    }
    if (method !== "tools/call") return error(-32601, "Method not found");
    if (typeof params.name !== "string") return error(-32602, "Invalid tool name");
    const response = await (await tools()).call(params.name, params.arguments === undefined ? {} : params.arguments);
    return { result: { isError: !response.ok, structuredContent: response, content: [{ type: "text", text: JSON.stringify(response) }] } };
  }

  return {
    async receive(message) {
      if (!record(message) || message.jsonrpc !== "2.0") return reply(null, error(-32600, "Invalid request"), true);
      if (typeof message.method !== "string") {
        if (options.acceptResponses && Object.hasOwn(message, "id")) return { kind: "accepted" };
        return reply(null, error(-32600, "Invalid request"), true);
      }
      if (!Object.hasOwn(message, "id")) {
        if (message.method === "notifications/initialized" && phase === "waiting") phase = "ready";
        return { kind: "accepted" };
      }
      const id = message.id;
      if (typeof id !== "string" && !Number.isSafeInteger(id)) return reply(null, error(-32600, "Invalid request id"), true);
      const params = record(message.params) ? message.params : {};
      try { return reply(id as JsonRpcId, await dispatch(message.method, params)); }
      catch { return reply(id as JsonRpcId, unavailable()); }
    },
  };
}

export interface StreamableHttpMcpOptions<Grant> {
  /** Host-owned authentication: a grant for a valid credential, or null. Called on every request. */
  authenticate(request: Request): Promise<Grant | null> | Grant | null;
  /** The tool session for one authenticated grant. */
  session(grant: Grant, context: { protocolVersion: string }): McpToolSession | Promise<McpToolSession>;
  /** Exact origins a browser-based client may use. Requests without an Origin header (non-browser clients) pass. */
  allowedOrigins: readonly string[];
  /** WWW-Authenticate value sent with 401, or a function of the refused request (e.g. an RFC 9728 `resource_metadata` challenge). */
  challenge?: string | ((request: Request) => string);
  serverInfo?: McpServerInfo;
  instructions?: string;
  maxBodyBytes?: number;
  /** Opt-in strict responses for hosts enforcing per-tool OAuth permissions. */
  authoring?: boolean;
}

/**
 * MCP Streamable HTTP, stateless: one JSON-RPC message per POST with a JSON response, no Mcp-Session-Id and no
 * server stream (GET and DELETE answer 405). Every request is authenticated again, so a revoked or expired grant
 * stops working on the next call.
 */
export function createStreamableHttpMcpHandler<Grant>(options: StreamableHttpMcpOptions<Grant>): (request: Request) => Promise<Response> {
  const maxBody = options.maxBodyBytes ?? 256 * 1024;
  const challenge = options.challenge ?? 'Bearer realm="composer-mcp"';
  const challengeFor = (request: Request) => typeof challenge === "function" ? challenge(request) : challenge;
  const serverInfo = options.serverInfo ?? { name: "zudo-composer-hosted", version: "1.0.0" };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(body === null ? null : JSON.stringify(body),
    { status, headers: { ...(body === null ? {} : { "content-type": "application/json; charset=utf-8" }), "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
  const rpcError = (code: number, message: string, status: number) => json(status, { jsonrpc: "2.0", id: null, error: { code, message } });
  return async function handle(request) {
    const origin = request.headers.get("origin");
    if (origin !== null && !options.allowedOrigins.includes(origin)) return json(403, { error: "forbidden", message: "Origin not allowed" });
    if (request.method === "GET" || request.method === "DELETE") return json(405, { error: "method-not-allowed", message: "This server offers no stream and no session to end." }, { allow: "POST" });
    if (request.method !== "POST") return json(405, { error: "method-not-allowed", message: "Use POST" }, { allow: "POST" });
    const accept = request.headers.get("accept") ?? "";
    if (!/application\/json|\*\/\*/.test(accept) || !/text\/event-stream|\*\/\*/.test(accept)) return json(406, { error: "not-acceptable", message: "Accept must list application/json and text/event-stream" });
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return json(415, { error: "unsupported-media-type", message: "Send application/json" });
    const version = request.headers.get("mcp-protocol-version");
    if (version !== null && !(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version)) return json(400, { error: "unsupported-protocol-version", supported: MCP_PROTOCOL_VERSIONS });
    const grant = await options.authenticate(request);
    if (!grant) return json(401, { error: "unauthorized", message: "A valid bearer credential is required" }, { "www-authenticate": challengeFor(request) });
    const tooLarge = () => rpcError(-32600, "Request exceeds size limit", 413);
    if (Number(request.headers.get("content-length")) > maxBody) return tooLarge();
    let text = "";
    const reader = request.body?.getReader();
    if (reader) {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > maxBody) { await reader.cancel().catch(() => undefined); return tooLarge(); }
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } catch { return rpcError(-32700, "Parse error", 400); }
    }
    let message: unknown;
    try { message = JSON.parse(text); } catch { return rpcError(-32700, "Parse error", 400); }
    if (Array.isArray(message)) return rpcError(-32600, "Batches are not supported", 400);
    const dispatcher = createMcpDispatcher({ lifecycle: "stateless", serverInfo, instructions: options.instructions, acceptResponses: true,
      session: () => options.session(grant, { protocolVersion: version ?? MCP_DEFAULT_HTTP_PROTOCOL_VERSION }) });
    const receipt = await dispatcher.receive(message);
    if (receipt.kind === "accepted") return json(202, null);
    if (options.authoring) {
      const body = receipt.response;
      if ("result" in body && record(body.result)) {
        const result = body.result.structuredContent;
        if (record(result) && result.ok === false && record(result.error) && result.error.code === "access_denied")
          return json(403, body, { "www-authenticate": challengeFor(request) + ', error="insufficient_scope"' });
      }
      if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 256 * 1024) return rpcError(-32603, "Response exceeds size limit", 413);
    }
    return json(receipt.invalid ? 400 : 200, receipt.response);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Hosted tool profiles: `read` and `propose` for one Hosted Content site.

const ref = { type: "object", additionalProperties: false, required: ["providerId", "modelId", "recordId"],
  properties: { providerId: { type: "string", minLength: 1 }, modelId: { type: "string", minLength: 1 }, recordId: { type: "string", minLength: 1 } } };
const modelRef = { type: "object", additionalProperties: false, required: ["providerId", "modelId"],
  properties: { providerId: { type: "string", minLength: 1 }, modelId: { type: "string", minLength: 1 } } };
const perspective = { type: "string", enum: ["working", "published"] };
const page = { cursor: { type: "string", maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 50 } };
const object = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", additionalProperties: false, properties, required });

export type HostedMcpProfile = "read" | "propose";
/** The hosted tool catalog. Read tools belong to both profiles; proposal tools only to `propose`. Nothing approves or publishes. */
const HOSTED_TOOL_LIST: (McpToolDescriptor & { profile: HostedMcpProfile })[] = [
  { name: "composer_guide", profile: "read", description: "Site, access, capabilities and the current working and published identities. Call first.",
    inputSchema: object() },
  { name: "composer_models_list", profile: "read", description: "Content models visible to this grant, with their fields and which fields a proposal may change.",
    inputSchema: object() },
  { name: "composer_entries_list", profile: "read", description: "Entries of one model in the working or published perspective.",
    inputSchema: object({ model: modelRef, perspective, ...page }, ["model"]) },
  { name: "composer_entry_get", profile: "read", description: "One Entry's values and the opaque `expected` precondition a proposal quotes back.",
    inputSchema: object({ entry: ref, perspective }, ["entry"]) },
  { name: "composer_routes_list", profile: "read", description: "The published site's projected routes: what code templates and the static build render.",
    inputSchema: object() },
  { name: "composer_proposal_create", profile: "propose", description: "Propose new text for the proposable fields of one Entry, keyed by field key. Nothing is saved to Content; a human reviews it at reviewUrl.",
    inputSchema: object({ entry: ref, expected: { type: "string", minLength: 1, maxLength: 2000 },
      values: { type: "object", minProperties: 1, maxProperties: 20, additionalProperties: { type: "string", maxLength: 50000 } },
      summary: { type: "string", minLength: 1, maxLength: 2000 } }, ["entry", "expected", "values", "summary"]) },
  { name: "composer_proposal_get", profile: "propose", description: "A proposal this grant created and its review state: open, stale, expired, applied or undone.",
    inputSchema: object({ proposalId: { type: "string", pattern: "^[A-Za-z0-9-]{8,80}$" } }, ["proposalId"]) },
];
export const HOSTED_MCP_TOOLS: readonly (McpToolDescriptor & { profile: HostedMcpProfile })[] = HOSTED_TOOL_LIST.map(tool => ({ ...tool, outputSchema: { type: "object" } }));

const validators = new Map(HOSTED_MCP_TOOLS.map(tool => [tool.name, z.fromJSONSchema(tool.inputSchema as never)]));
const RECOVERY: Record<string, McpRecovery> = { validation: "correct_input", too_large: "correct_input", not_found: "reread", stale_source: "reread",
  access_denied: "reauthorize", forbidden_field: "stop", unsupported: "stop" };
/** The `{ ok: false }` envelope for a tool error code. The message never echoes request data. */
export function mcpToolFailure(code: keyof typeof RECOVERY | string): McpToolEnvelope {
  return { ok: false, error: { code, recovery: RECOVERY[code] ?? "stop", message: "Request unavailable. Check the current scope and identities." } };
}
const codeOf = (error: unknown): string | null => {
  const code = error instanceof EditorialError || error instanceof HostedContentError ? error.code : null;
  if (code === "not-found") return "not_found";
  if (code === "revision-conflict" || code === "baseline-conflict" || code === "definition-conflict") return "stale_source";
  if (code === "forbidden") return "forbidden_field";
  if (code === "invalid-request" || code === "invalid-value") return "validation";
  if (code === "unavailable") return "unsupported";
  return null;
};
/** The kinds the Content-AI service writes; references and asset uses stay editor-only. */
export const HOSTED_MCP_PROPOSABLE_KINDS: readonly string[] = ["text", "long-text", "markdown"];
const MAX_ENVELOPE_BYTES = 256 * 1024;

/** A grant resolved by the host's own authentication. Nothing here comes from the request. */
export interface HostedMcpGrant {
  actorId: string;
  profile: HostedMcpProfile;
  /**
   * The scopes this grant holds right now, for example from an OAuth access token. When present, each tool needs the
   * scope named by its profile (`read` tools need `read`, proposal tools need `propose`) on every list and call;
   * when absent, `profile` decides (`propose` includes the read tools).
   */
  scopes?: readonly HostedMcpProfile[];
  clientLabel?: string;
  /** Narrows the host's field policy per model; never widens it. */
  fields?: readonly ContentAiFieldPolicy[];
}
/** The activated baseline's projection, as the host's read API serves it. */
export interface HostedMcpPublished { siteId: string; baseline: unknown; routes: unknown; renderData: JsonValue | unknown }
export interface HostedMcpSessionOptions {
  grant: HostedMcpGrant;
  /** The site's service for a trusted source label; give MCP a role that cannot write Content. */
  serviceFor(source: string): HostedService;
  published(): Promise<HostedMcpPublished>;
  store: ContentAiProposalStore;
  /** Trusted proposal scope, the same one the editor reads proposals under. */
  owner: string;
  /** Origin of the authenticated editor that reviews proposals. */
  reviewOrigin: string;
  /** The host's Content-AI field policy, the same one its editor applies with. */
  contentFields: readonly ContentAiFieldPolicy[];
  /** Trusted provenance label for MCP reads and proposals. Default `remote-mcp`. */
  source?: string;
  createId?(): string;
}

/** The host policy, narrowed per model by a grant's own field list when it has one. A grant never adds a field. */
export function narrowFieldPolicy(contentFields: readonly ContentAiFieldPolicy[], grantFields?: readonly ContentAiFieldPolicy[]): ContentAiFieldPolicy[] {
  if (!Array.isArray(contentFields)) throw new TypeError("The host must pass its Content-AI field policy");
  if (grantFields === undefined) return contentFields.map(item => ({ ...item, fieldIds: [...item.fieldIds] }));
  return contentFields.map(item => {
    const allowed = grantFields.find(entry => entry.providerId === item.providerId && entry.modelId === item.modelId)?.fieldIds ?? [];
    return { ...item, fieldIds: item.fieldIds.filter((id: string) => allowed.includes(id)) };
  });
}

/**
 * One grant's hosted tool session. Proposals are Content-AI proposals whose candidate comes from the MCP client
 * instead of a model; only a person in the authenticated editor can review and Apply them.
 */
export function createHostedMcpSession(options: HostedMcpSessionOptions): McpToolSession {
  const { grant, serviceFor, published, store, owner, reviewOrigin } = options;
  const source = options.source ?? "remote-mcp";
  const createId = options.createId ?? (() => globalThis.crypto.randomUUID());
  const actor = { id: grant.actorId };
  const policy = narrowFieldPolicy(options.contentFields, grant.fields);
  const scopes: readonly HostedMcpProfile[] = grant.scopes ?? (grant.profile === "propose" ? ["read", "propose"] : ["read"]);
  const proposing = scopes.includes("propose");
  const available = HOSTED_MCP_TOOLS.filter(tool => scopes.includes(tool.profile));
  const editorial = createHostedContentEditorial({ service: serviceFor, provenance: { actor, source } });
  const contentAi = (proposer: ContentAiProposer | null): ContentAiService => createContentAiService({
    boundary: provenance => createHostedContentEditorial({ service: serviceFor, provenance: { ...provenance, source } }),
    actor, owner, proposer, store, contentFields: policy, createId,
    // MCP never applies. Apply and Undo happen only in the authenticated editor under the person's own session.
    canApply: false,
  });
  const reviewUrl = (proposal: ContentAiProposal) => `${reviewOrigin}/?review=${encodeURIComponent(proposal.id)}&entry=${encodeURIComponent(proposal.entry.recordId)}`;
  const proposableIds = (providerId: string, modelId: string) => policy.find(item => item.providerId === providerId && item.modelId === modelId)?.fieldIds ?? [];
  const describe = async ({ proposal, applied, undone }: { proposal: ContentAiProposal; applied: unknown; undone: unknown }) => {
    let state = undone ? "undone" : applied ? "applied" : Date.now() > Date.parse(proposal.expiresAt) ? "expired" : "open";
    if (state === "open") {
      const current = await editorial.readEntry({ entry: proposal.entry, perspective: "working" });
      if (current.expected !== proposal.expected) state = "stale";
    }
    return { proposal: { id: proposal.id, entry: proposal.entry, summary: proposal.summary, values: proposal.values, differences: proposal.differences,
      candidateDigest: proposal.candidateDigest, createdAt: proposal.createdAt, expiresAt: proposal.expiresAt }, state, reviewUrl: reviewUrl(proposal) };
  };

  // Arguments were validated against the tool's input schema before this runs.
  async function run(name: string, args: Record<string, never>): Promise<unknown> {
    const service = serviceFor(source);
    switch (name) {
      case "composer_guide": {
        const state = await service.readState(actor);
        const site = await published();
        return { site: site.siteId, access: grant.profile, capabilities: available.map(tool => tool.name),
          working: { draftRevision: state.draftRevision }, published: { baseline: site.baseline },
          limits: { proposableFields: proposing ? policy : [], proposableKinds: [...HOSTED_MCP_PROPOSABLE_KINDS], maxValueLength: 50000 },
          reviewPolicy: "human", reviewOrigin };
      }
      case "composer_models_list": {
        const models = await service.listModels(actor);
        return { items: models.map(row => ({ model: { providerId: row.providerId, modelId: row.model.id }, name: row.model.document.name, kind: row.model.document.kind,
          workingEntries: row.workingEntries, publishedEntries: row.publishedEntries,
          fields: row.model.document.fields.map(field => ({ fieldId: field.id, key: field.key, label: field.label, kind: field.kind, required: field.required,
            proposable: proposing && HOSTED_MCP_PROPOSABLE_KINDS.includes(field.kind) && proposableIds(row.providerId, row.model.id).includes(field.id) })) })) };
      }
      case "composer_entries_list": {
        const model = args.model as { providerId: string; modelId: string };
        const result = await service.listEntries(actor, { perspective: args.perspective ?? "working", providerId: model.providerId, modelId: model.modelId,
          ...(args.cursor ? { cursor: args.cursor } : {}), ...(args.limit ? { limit: args.limit } : {}) });
        return { items: result.entries.map(row => ({ entry: row.entry, status: row.status, lifecycle: row.lifecycle, updatedAt: row.updatedAt, values: row.values })), nextCursor: result.nextCursor };
      }
      case "composer_entry_get": {
        const view = await editorial.readEntry({ entry: args.entry as ContentEntryRef, perspective: args.perspective ?? "working" });
        return { entry: view.entry, perspective: view.perspective, status: view.status, lifecycle: view.lifecycle, values: view.values,
          workingRevisionId: view.workingRevisionId, expected: view.expected };
      }
      case "composer_routes_list": {
        const site = await published();
        return { baseline: site.baseline, routes: site.routes, renderData: site.renderData };
      }
      case "composer_proposal_create": {
        const entry = args.entry as ContentEntryRef;
        const current = await editorial.readEntry({ entry, perspective: "working" });
        if (current.expected !== args.expected) return mcpToolFailure("stale_source");
        // The client's text is the candidate. The Content-AI service still scopes fields, validates values against
        // the host policy and records the proposal create-only before it is acknowledged.
        const values = args.values as Record<string, string>, summary = args.summary as string;
        const proposer: ContentAiProposer = { label: `Remote MCP (${grant.clientLabel ?? "agent"})`, async propose() { return { kind: "proposal", values, summary }; } };
        const result = await contentAi(proposer).prepare({ entry, instruction: summary });
        if (result.status !== "proposed") return mcpToolFailure("validation");
        if (result.proposal.expected !== args.expected) return mcpToolFailure("stale_source");
        return describe({ proposal: result.proposal, applied: null, undone: null });
      }
      case "composer_proposal_get":
        return describe(await contentAi(null).read({ proposalId: args.proposalId }));
      default:
        return mcpToolFailure("access_denied");
    }
  }

  return {
    async list() { return { tools: available.map(({ name, description, inputSchema, outputSchema }) => ({ name, description, inputSchema, outputSchema })) }; },
    async call(name, args) {
      if (!available.some(tool => tool.name === name)) return mcpToolFailure("access_denied");
      if (!validators.get(name)?.safeParse(args).success) return mcpToolFailure("validation");
      try {
        const data = await run(name, args as Record<string, never>);
        if (record(data) && data.ok === false) return data as McpToolEnvelope;
        const envelope: McpToolEnvelope = { ok: true, data };
        if (new TextEncoder().encode(JSON.stringify(envelope)).length > MAX_ENVELOPE_BYTES) return mcpToolFailure("too_large");
        return envelope;
      } catch (error) {
        const code = codeOf(error);
        if (code) return mcpToolFailure(code);
        throw error;
      }
    },
  };
}
