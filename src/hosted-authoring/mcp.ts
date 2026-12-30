import { z } from "zod";
import { EditorialError } from "../content/editorial/types";
import { createStreamableHttpMcpHandler, mcpToolFailure, type McpToolDescriptor, type McpToolSession } from "../hosted-content/mcp";
import { canonicalSerialize } from "../hosted-content/canonical";
import { access, McpRefusal, requireMcp, type Access, type AuthoringOptions, type AuthoringScope } from "./mcp-access";
import { capture, refOf, type Capture } from "./mcp-workspace";

export const id = z.string().min(1).max(256);
export const source = z.string().regex(/^[a-f0-9]{64}$/);
export const paging = { offset: z.int().min(0).max(1000000).optional(), limit: z.int().min(1).max(50).optional() };
const perspective = z.enum(["saved", "published"]);
const entry = { modelId: id, recordId: id };
export function page<T>(rows: readonly T[], { offset = 0, limit = 25 }: { offset?: number; limit?: number }) {
  return { items: rows.slice(offset, offset + limit), nextOffset: offset + limit < rows.length ? offset + limit : null };
}
export interface ToolContext {
  options: AuthoringOptions;
  auth: Access;
  read(expected?: string): Promise<Capture>;
  recheck(): Promise<void>;
}
type Tool = {
  descriptor: McpToolDescriptor;
  available(options: AuthoringOptions, auth: Access): boolean;
  run(args: unknown, context: ToolContext): Promise<unknown>;
};
export function tool<T extends z.ZodType>(name: string, description: string, schema: T,
  execute: (args: z.infer<T>, context: ToolContext) => Promise<unknown>,
  config: { scopes?: AuthoringScope[]; enabled?(options: AuthoringOptions, auth: Access): boolean; writes?: boolean; destructive?: boolean; idempotent?: boolean } = {}): Tool {
  const scopes: AuthoringScope[] = ["mcp:read", ...config.scopes ?? []];
  const descriptor = { name: "composer_" + name, description, inputSchema: z.toJSONSchema(schema),
    annotations: { readOnlyHint: !config.writes, destructiveHint: !!config.destructive, idempotentHint: config.idempotent ?? !config.writes, openWorldHint: false },
    securitySchemes: [{ type: "oauth2" as const, scopes }] };
  return { descriptor, available: (options, auth) => auth.has(...scopes) && (config.enabled?.(options, auth) ?? true),
    async run(args, context) {
      const parsed = schema.safeParse(args);
      requireMcp(parsed.success, "validation");
      return execute(parsed.data, context);
    } };
}
const tools: Tool[] = [
  tool("guide", "Start here. Read current source, permissions and review requirements.", z.strictObject({}), async (_, { options, auth, read }) => ({
    source: (await read()).source, scopes: auth.scopes, perspectives: ["saved", "published"],
    tools: tools.filter(t => t.available(options, auth)).map(t => t.descriptor.name),
    review: "Use the signed-in project console for approval. Manage app permissions in Connected apps. Account and team settings are unavailable through MCP.",
  })),
  tool("workspace_status", "Status of visible saved records and the latest publication evidence.", z.strictObject({}), async (_, { read }) => {
    const { saved, published, source, visible, values } = await read();
    const counts = { draft: 0, unchanged: 0, lifecycle: 0 };
    for (const row of saved.entries) {
      if (!visible(row.modelId, row.id)) continue;
      const previous = published?.entries.find(item => item.modelId === row.modelId && item.id === row.id);
      const model = saved.models.find(item => item.id === row.modelId)!;
      if (previous && previous.lifecycle !== row.lifecycle) counts.lifecycle++;
      else if (previous && canonicalSerialize(values(model, row.id, row.values)) === canonicalSerialize(values(model, row.id, previous.values))) counts.unchanged++;
      else counts.draft++;
    }
    return { source, counts, coverage: "visible", active: published?.active ?? false, integration: published?.integration ?? "unknown", lastVerifiedAt: published?.lastVerifiedAt ?? null };
  }),
  tool("models_list", "Visible models and fields by perspective.", z.strictObject({ source, perspective, ...paging }), async (input, { auth, read }) => {
    const snapshot = await read(input.source);
    const models = snapshot[input.perspective]?.models ?? [];
    return { source: input.source, perspective: input.perspective, ...page(models.filter(m => auth.policy.model(m.id)).map(model => ({
      modelId: model.id, name: model.document.name, fields: model.document.fields.filter(f => auth.policy.field(model.id, f.id, "read")).map(f =>
        ({ id: f.id, label: f.label, kind: f.kind, required: f.required, editable: input.perspective === "saved" && auth.has("mcp:edit") &&
          !["list", "object"].includes(f.kind) && auth.policy.field(model.id, f.id, "edit") })),
    })), input) };
  }),
  tool("entries_list", "Visible entries of a model at a fixed source.", z.strictObject({ source, perspective, modelId: id, ...paging }), async (input, { read, auth }) => {
    const snapshot = await read(input.source);
    const data = snapshot[input.perspective];
    const model = data?.models.find(m => m.id === input.modelId);
    requireMcp(data && model && auth.policy.model(model.id), "not_found");
    return { source: input.source, perspective: input.perspective, ...page(data.entries.filter(row => row.modelId === model.id && snapshot.visible(model.id, row.id))
      .map(row => snapshot.summary(row, model)), input) };
  }),
  tool("entry_get", "Visible values and generation at a fixed source.", z.strictObject({ source, perspective, ...entry }), async (input, { read }) => {
    const snapshot = await read(input.source);
    const data = snapshot[input.perspective];
    const model = data?.models.find(m => m.id === input.modelId);
    const row = data?.entries.find(item => item.modelId === input.modelId && item.id === input.recordId);
    requireMcp(row && model && snapshot.visible(model.id, row.id), "not_found");
    return { source: input.source, perspective: input.perspective, ...snapshot.summary(row, model), values: snapshot.values(model, row.id, row.values) };
  }),
  tool("entry_history", "List revisions, read one or compare two saved revisions.", z.strictObject({ source, ...entry,
    query: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("list"), cursor: id.optional(), limit: paging.limit }),
      z.strictObject({ kind: z.literal("read"), revisionId: id }), z.strictObject({ kind: z.literal("diff"), from: id, to: id })]) }),
  async ({ modelId, recordId, source, query }, { read }) => {
    const snapshot = await read(source);
    const model = snapshot.saved.models.find(m => m.id === modelId);
    requireMcp(model && snapshot.visible(modelId, recordId), "not_found");
    const entry = refOf(modelId, recordId);
    if (query.kind === "list") {
      const result = await snapshot.editorial.listRevisions({ entry, cursor: query.cursor, limit: query.limit ?? 25 });
      return { source, revisions: result.revisions.map(({ id, createdAt }) => ({ id, createdAt })), nextCursor: result.nextCursor };
    }
    const values = async (revisionId: string) => snapshot.values(model, recordId, (await snapshot.editorial.readRevision({ entry, revisionId })).values);
    if (query.kind === "read") return { source, revisionId: query.revisionId, values: await values(query.revisionId) };
    const before = await values(query.from), after = await values(query.to);
    const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    return { source, changes: changes.map(field => ({ field, before: before[field], after: after[field] })) };
  }),
  tool("routes_list", "Visible routes for this source.", z.strictObject({ source, perspective, ...paging }), async (input, { read, options, auth }) => {
    await read(input.source);
    return { source: input.source, perspective: input.perspective, ...page((await options.routes!(input.perspective, input.source)).filter(p => safePath(p) && auth.policy.path(p)), input) };
  }, { enabled: options => !!options.routes }),
  tool("usage_get", "Visible saved uses. Partial coverage cannot prove removal is safe.", z.strictObject({ source, ...entry, ...paging }), async (input, { read, options, auth }) => {
    const snapshot = await read(input.source);
    requireMcp(snapshot.visible(input.modelId, input.recordId) && snapshot.saved.entries.some(e => e.modelId === input.modelId && e.id === input.recordId), "not_found");
    const uses = await options.usage?.(refOf(input.modelId, input.recordId), input.source);
    const paths = uses?.paths.filter(p => safePath(p) && auth.policy.path(p)) ?? [];
    return { source: input.source, coverage: !uses ? "unknown" : uses.complete && paths.length === uses.paths.length ? "complete" : "partial", ...page(paths, input) };
  }),
  tool("preview", "Short-lived render diagnostics for one saved route.", z.strictObject({ source, path: id }), async ({ source, path }, { read, auth, options }) => {
    await read(source);
    requireMcp(safePath(path) && auth.policy.path(path), "not_found");
    const result = await options.preview!(path, source);
    const now = Date.now();
    requireMcp(result.source === source && result.expiresAt > now && result.expiresAt <= now + 900000, "stale_source");
    return { source, expiresAt: result.expiresAt, issues: result.issues.slice(0, 25).map(i => /^[a-z][a-z-]{0,48}$/.test(i) ? i : "render-error") };
  }, { enabled: options => !!options.preview }),
];
function safePath(path: string) { return /^\/(?!\/)[^?#\\]*$/.test(path); }

export function createHostedAuthoringMcpSession(options: AuthoringOptions): McpToolSession {
  let binding: string | undefined;
  async function current() {
    const auth = await access(options);
    binding ??= auth.binding;
    requireMcp(binding === auth.binding);
    return auth;
  }
  return {
    async list() {
      try {
        const auth = await current();
        return { tools: tools.filter(t => t.available(options, auth)).map(t => structuredClone(t.descriptor)) };
      } catch { return null; }
    },
    async call(name, args) {
      try {
        const auth = await current();
        const selected = tools.find(t => t.descriptor.name === name);
        requireMcp(selected?.available(options, auth) && selected);
        const result = await selected.run(args, { options, auth, recheck: async () => { await current(); },
          async read(expected) {
            const snapshot = await capture(options, auth);
            requireMcp(expected === undefined || snapshot.source === expected, "stale_source");
            return snapshot;
          } });
        await current();
        const envelope = { ok: true as const, data: result };
        const text = JSON.stringify(envelope);
        requireMcp(new TextEncoder().encode(JSON.stringify([text, envelope])).length <= 255 * 1024, "too_large");
        return JSON.parse(text);
      } catch (error) {
        if (error instanceof McpRefusal && error.message === "configuration_required")
          return { ok: false, error: { code: error.message, recovery: "stop", message: "Ask the workspace operator to verify initialization and schema." } };
        return mcpToolFailure(error instanceof McpRefusal ? error.message : error instanceof EditorialError && error.code === "not-found" ? "not_found" : "unsupported");
      }
    },
  };
}

/** A host resolves the app token against the registered issuer for every check, including at commit. */
export function createHostedAuthoringMcpHandler(host: Omit<AuthoringOptions, "authorize"> & {
  allowedOrigins: readonly string[];
  resolve(request: Request): Promise<Awaited<ReturnType<AuthoringOptions["authorize"]>> | Response>;
}) {
  const { issuer, resource } = host.target;
  const url = new URL(resource);
  if (url.origin !== issuer || url.pathname === "/mcp" || url.pathname === "/" || resource !== issuer + url.pathname)
    throw new TypeError("Use a distinct authoring resource on the issuer origin.");
  const challenge = 'Bearer resource_metadata="' + issuer + '/.well-known/oauth-protected-resource' + url.pathname + '"';
  return async (request: Request) => {
    if (new URL(request.url).origin + new URL(request.url).pathname !== resource) return new Response(null, { status: 404 });
    const header = request.headers.get("authorization");
    const resolve = () => header && /^Bearer (?!zcb_)\S+$/.test(header)
      ? host.resolve(new Request(resource, { headers: { authorization: header } })) : Promise.resolve(null);
    let denied: Response | undefined;
    const handle = createStreamableHttpMcpHandler({
      allowedOrigins: host.allowedOrigins, authoring: true, challenge,
      async authenticate() {
        const grant = await resolve();
        if (grant instanceof Response) { denied = grant; return null; }
        if (!grant) return null;
        const options = { ...host, authorize: async () => grant };
        try { await access(options); } catch {
          denied = Response.json({ error: "insufficient_scope" }, { status: 403, headers: { "cache-control": "no-store", "www-authenticate": challenge + ', error="insufficient_scope"' } });
          return null;
        }
        return createHostedAuthoringMcpSession({ ...options, authorize: async () => {
          const current = await resolve();
          return current instanceof Response || current?.grantId !== grant.grantId || current?.userId !== grant.userId || current.clientId !== grant.clientId ? null : current;
        } });
      },
      session: session => session,
    });
    const response = await handle(request);
    return denied ?? response;
  };
}
