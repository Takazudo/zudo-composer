// OAuth 2.1 authorization server for hosted teams: registered public clients (APP_CLIENTS), each bound to one project;
// Authorization Code with PKCE S256 only; 60-second single-use codes; 15-minute opaque access tokens; 30-day rotating
// refresh tokens with a one-minute replay grace while the successor pair is unused; RFC 7009 revocation; RFC 8414 /
// RFC 9728 discovery; and a bearer guard that rechecks token, grant, client, scope and current membership on every call.
// Codes and tokens are stored only as SHA-256 digests. Tokens of one connection are derived from AUTH_SECRET, the grant id and a turn number, so a client
// repeating a refresh whose answer it lost receives the same successor pair without any token being stored.
import { hmacSign, hmacVerify, pkceChallenge, randomHex, randomToken, sha256Bytes, sha256Hex } from "./crypto";
import { PRIVATE_HEADERS, emptyResponse, normalizeName, sameOrigin, seeOther, validAuthOrigin, validProjectId, validSecret } from "./http";
import {
  OAUTH_SCOPE_DESCRIPTIONS, renderConnectionsPage, renderConsentPage, renderErrorPage,
  type OAuthConnectionsView, type OAuthConsentView, type OAuthErrorView,
} from "./oauth-views";
import { projectRole, type TeamsResult } from "./projects";
import { clientFor, parseClientRegistry, type TeamsAppClient } from "./registry";
import { APP_SCOPES, LEGACY_SCOPES, grantableScopes, type ActiveRole, type AppScope } from "./roles";
import { resolveIdentity } from "./session";
import type { HostedTeamsEnv, TeamsD1Database } from "./types";

export const OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
export const OAUTH_TOKEN_PATH = "/oauth/token";
export const OAUTH_REVOKE_PATH = "/oauth/revoke";
export const OAUTH_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";
export const OAUTH_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
export const OAUTH_CODE_LIFETIME_SECONDS = 60;
export const OAUTH_ACCESS_LIFETIME_SECONDS = 900;
export const OAUTH_CONNECTION_LIFETIME_SECONDS = 2_592_000;
export const OAUTH_REPLAY_GRACE_SECONDS = 60;
/** Prefix of admin-issued read credentials; only routes that opt in with `readCredentials` accept them. */
export const READ_CREDENTIAL_PREFIX = "zcb_";

/** A protected resource of one project: an exact path on AUTH_ORIGIN and the scopes it understands. */
export interface OAuthResource { authoringEnvironment?: string; path: string; projectId: string; scopes: readonly AppScope[] }
export interface OAuthServerOptions {
  resources: readonly OAuthResource[];
  /** Same-origin sign-in page; a signed-out person is sent to `<signInPath>?back=<authorization URL path>`. Default `/signin`. */
  signInPath?: string;
  /** Path of the built-in Connected apps page. Default `/account/connections`. */
  connectionsPath?: string;
  /** Same-origin stylesheet linked from the built-in pages. */
  stylesheet?: string;
  /** Pages of the host's own look. `request` is the one being answered. */
  renderConsent?: (view: OAuthConsentView, request: Request) => string;
  renderError?: (view: OAuthErrorView, request: Request) => string;
  renderConnections?: (view: OAuthConnectionsView, request: Request) => string;
}
export interface OAuthServer {
  readonly resources: readonly OAuthResource[];
  /** The response for an authorization-server, discovery or Connected apps path, or null for any other path. */
  handle(request: Request, env: HostedTeamsEnv): Promise<Response | null>;
}

const PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/;
const validPath = (value: unknown): value is string => typeof value === "string" && value.length <= 200 && PATH.test(value) && !value.split("/").some(part => part === "." || part === "..");
const now = () => Math.floor(Date.now() / 1000);
const scopeList = (value: string): AppScope[] => APP_SCOPES.filter(scope => value.split(" ").includes(scope));
const subset = (scopes: readonly string[], allowed: readonly string[]) => scopes.every(scope => allowed.includes(scope));
const changes = (result: { meta?: { changes?: number } } | undefined) => result?.meta?.changes ?? 0;
const ACTIVE_GRANT = (grant: string) => `EXISTS(SELECT 1 FROM team_oauth_grants g JOIN team_project_members m ON m.project_id=g.project_id AND m.user_id=g.user_id WHERE g.id=${grant} AND m.role IN ('admin','member'))`;

/** Constant-time string equality: both sides are hashed first, so neither length nor content leaks through timing. */
async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let difference = 0;
  for (let index = 0; index < x.length; index++) difference |= x[index]! ^ y[index]!;
  return difference === 0;
}
const accessToken = async (secret: string, grant: string, turn: number) => `zca_${await hmacSign(secret, "zudo-composer-oauth-access", `${grant}:${turn}`)}`;
const refreshToken = async (secret: string, grant: string, turn: number) => `zcr_${grant}.${turn}.${await hmacSign(secret, "zudo-composer-oauth-refresh", `${grant}:${turn}`)}`;
const REFRESH = /^zcr_([a-f0-9]{32})\.(0|[1-9]\d{0,8})\.([A-Za-z0-9_-]{43})$/;
/** The grant and turn of a refresh token whose signature verifies under AUTH_SECRET, or null. */
async function parseRefresh(secret: string, value: string): Promise<{ grant: string; turn: number } | null> {
  const match = REFRESH.exec(value);
  if (!match) return null;
  const [, grant, turn, mac] = match as unknown as [string, string, string, string];
  return await hmacVerify(secret, "zudo-composer-oauth-refresh", `${grant}:${turn}`, mac) ? { grant, turn: Number(turn) } : null;
}

const CORS = { "Access-Control-Allow-Origin": "*" };
const JSON_HEADERS = { ...PRIVATE_HEADERS, "Cache-Control": "no-store", Pragma: "no-cache", "Content-Type": "application/json; charset=utf-8" };
function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}
const tokenError = (code: string, status = 400) => json(status, { error: code }, { ...CORS, ...(status === 401 ? { "WWW-Authenticate": 'Basic realm="oauth"' } : {}) });
const preflight = (methods: string) => new Response(null, { status: 204, headers: { ...CORS, "Access-Control-Allow-Methods": methods, "Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version", "Access-Control-Max-Age": "600" } });
function pageResponse(status: number, html: string, formAction: readonly string[] = []): Response {
  return new Response(html, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY",
    "Content-Security-Policy": `default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'${formAction.map(origin => ` ${origin}`).join("")}` } });
}
const FORM_LIMIT = 16_384;
export const TOO_LARGE = Symbol("too-large");
/** The body as text, read through a byte cap: refused up front by Content-Length, and the stream is cancelled once over. */
export async function readCapped(request: Request, limit: number): Promise<string | typeof TOO_LARGE | null> {
  const declared = request.headers.get("Content-Length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim())) return null;
    if (Number(declared) > limit) return TOO_LARGE;
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel().catch(() => {}); return TOO_LARGE; }
      chunks.push(value);
    }
  } catch { return null; }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}
/** A urlencoded form of at most 16 KiB (TOO_LARGE above it); with `unique`, a repeated key refuses the whole form. */
async function readForm(request: Request, unique: boolean): Promise<URLSearchParams | typeof TOO_LARGE | null> {
  if (!/^application\/x-www-form-urlencoded\b/.test(request.headers.get("Content-Type") ?? "")) return null;
  const text = await readCapped(request, FORM_LIMIT);
  if (text === null || text === TOO_LARGE) return text;
  const params = new URLSearchParams(text);
  return unique && new Set(params.keys()).size !== [...params.keys()].length ? null : params;
}

/** RFC 8414 metadata for this installation. */
export function oauthAuthorizationServerMetadata(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, resources: readonly OAuthResource[] = []): Record<string, unknown> {
  const issuer = env.AUTH_ORIGIN;
  return {
    issuer, authorization_endpoint: issuer + OAUTH_AUTHORIZE_PATH, token_endpoint: issuer + OAUTH_TOKEN_PATH, revocation_endpoint: issuer + OAUTH_REVOKE_PATH,
    response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...LEGACY_SCOPES, ...APP_SCOPES.filter(s => s.startsWith("mcp:") && resources.some(r => r.scopes.includes(s)))], authorization_response_iss_parameter_supported: true,
  };
}
/** RFC 9728 metadata for one protected resource. */
export function oauthProtectedResourceMetadata(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, resource: OAuthResource): Record<string, unknown> {
  return { resource: env.AUTH_ORIGIN + resource.path, authorization_servers: [env.AUTH_ORIGIN], scopes_supported: [...resource.scopes], bearer_methods_supported: ["header"] };
}
/** `WWW-Authenticate` for a protected resource path (RFC 6750 + RFC 9728 `resource_metadata`). */
export function bearerChallenge(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, resourcePath: string, error?: "invalid_token" | "invalid_request" | "insufficient_scope", scope?: readonly string[]): string {
  return `Bearer resource_metadata="${env.AUTH_ORIGIN}${OAUTH_RESOURCE_METADATA_PATH}${resourcePath}"${error ? `, error="${error}"` : ""}${scope?.length ? `, scope="${scope.join(" ")}"` : ""}`;
}

export function createOAuthServer(options: OAuthServerOptions): OAuthServer {
  const resources = Object.freeze(options.resources.map(resource => Object.freeze({ authoringEnvironment: resource.authoringEnvironment, path: resource.path, projectId: resource.projectId, scopes: Object.freeze(APP_SCOPES.filter(scope => resource.scopes.includes(scope))) })));
  if (!resources.length || new Set(resources.map(resource => resource.path)).size !== resources.length) throw new TypeError("OAuth resources must be a non-empty list of distinct paths.");
  for (const [index, resource] of resources.entries()) {
    const authoring = resource.authoringEnvironment !== undefined;
    if ((authoring && (!resource.authoringEnvironment?.trim() || resource.path === "/mcp")) ||
      resource.scopes.some(scope => scope.startsWith("mcp:") !== authoring)) throw new TypeError("Use a separate named environment for authoring scopes.");
    if (!validPath(resource.path) || resource.path === "/" || !validProjectId(resource.projectId) || !resource.scopes.length || resource.scopes.length !== options.resources[index]!.scopes.length)
      throw new TypeError(`Invalid OAuth resource ${JSON.stringify(options.resources[index])}.`);
  }
  const signInPath = options.signInPath ?? "/signin", connectionsPath = options.connectionsPath ?? "/account/connections";
  if (!validPath(signInPath) || !validPath(connectionsPath) || (options.stylesheet !== undefined && !validPath(options.stylesheet))) throw new TypeError("OAuth page paths must be plain same-origin paths.");
  const stylesheet = options.stylesheet;
  const consentView = options.renderConsent ?? renderConsentPage, errorView = options.renderError ?? renderErrorPage, connectionsView = options.renderConnections ?? renderConnectionsPage;
  const errorPage = (request: Request, status: number, title: string, message: string) => pageResponse(status, errorView({ status, title, message, stylesheet }, request));

  async function authorize(request: Request, env: HostedTeamsEnv, url: URL): Promise<Response> {
    if (request.method !== "GET" && request.method !== "POST") return errorPage(request, 405, "Method not allowed", "Open this page from the app you are connecting.");
    if (!sameOrigin(request, env)) return errorPage(request, 403, "Request refused", "This form must be sent from this site.");
    const params = url.searchParams;
    if (new Set(params.keys()).size !== [...params.keys()].length) return errorPage(request, 400, "Invalid request", "The authorization request repeats a parameter.");
    const clients = parseClientRegistry(env.APP_CLIENTS);
    if (!clients) return errorPage(request, 503, "Unavailable", "App connections are not configured correctly.");
    // Until the client and its exact callback are validated, every problem is a page here: never a redirect.
    const client = clientFor(clients, params.get("client_id"), params.get("redirect_uri"));
    if (!client) return errorPage(request, 400, "Unknown app", "This app is not registered for that return address.");
    const redirectUri = params.get("redirect_uri")!;
    const state = params.get("state");
    const toClient = (values: Record<string, string>) => {
      const target = new URL(redirectUri);
      for (const [key, value] of Object.entries(values)) target.searchParams.set(key, value);
      target.searchParams.set("iss", env.AUTH_ORIGIN);
      return seeOther(target.href);
    };
    // eslint-disable-next-line no-control-regex
    if (!state || state.length > 256 || /[\u0000-\u001f\u007f]/.test(state)) return toClient({ error: "invalid_request", error_description: "state is required" });
    const fail = (error: string) => toClient({ error, state });
    if (params.get("response_type") !== "code") return fail("unsupported_response_type");
    if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(params.get("code_challenge") ?? "")) return fail("invalid_request");
    const asked = (params.get("scope") ?? (client.resource ? "mcp:read" : client.scopes.join(" "))).split(" ").filter(scope => scope && scope !== "offline_access");
    if (new Set(asked).size !== asked.length || !subset(asked, client.scopes)) return fail("invalid_scope");
    const resource = resources.find(candidate => env.AUTH_ORIGIN + candidate.path === params.get("resource") && candidate.projectId === client.project);
    if (!resource || (client.resource && resource.path !== client.resource)) return fail("invalid_target");
    const offered = resource.scopes.filter(scope => asked.includes(scope));
    if (!offered.length) return fail("invalid_scope");

    const identity = await resolveIdentity(request, env);
    if (!identity) {
      return request.method === "GET" ? seeOther(`${signInPath}?back=${encodeURIComponent(url.pathname + url.search)}`) : errorPage(request, 401, "Sign in first", "Your session ended. Start the connection again from the app.");
    }
    const role = await projectRole(env.DB, identity.userId, client.project);
    if (role !== "admin" && role !== "member") return errorPage(request, 403, "Not a member", "You are not a member of the project this app connects to.");
    const grantable = grantableScopes(role, offered);
    if (!grantable.length) return errorPage(request, 403, "Nothing to grant", "Your role cannot grant what this app asks for.");
    const project = await env.DB.prepare("SELECT name FROM team_projects WHERE id=?").bind(client.project).first<{ name: string }>();
    const view = (message?: string): OAuthConsentView => ({ action: url.pathname + url.search, client: { id: client.id }, project: { id: client.project, name: project?.name ?? client.project },
      person: { name: identity.name, email: identity.email }, resource: env.AUTH_ORIGIN + resource.path,
      ...(resource.authoringEnvironment ? { authoring: { environment: resource.authoringEnvironment, returnHost: new URL(redirectUri).host } } : {}),
      scopes: grantable.map(scope => ({ scope, description: OAUTH_SCOPE_DESCRIPTIONS[scope] })), ...(message ? { message } : {}), ...(stylesheet ? { stylesheet } : {}) });
    const formAction = [new URL(redirectUri).origin];
    if (request.method === "GET") return pageResponse(200, consentView(view(), request), formAction);

    const choice = await readForm(request, false);
    if (choice === TOO_LARGE) return errorPage(request, 413, "Request too large", "Start the connection again from the app.");
    const decision = choice?.getAll("decision");
    if (decision?.length === 1 && decision[0] === "deny") return fail("access_denied");
    const chosen = choice?.getAll("scope") ?? [];
    const selected = grantable.filter(scope => chosen.includes(scope));
    if (!choice || decision?.length !== 1 || decision[0] !== "allow" || !selected.length || selected.length !== chosen.length || [...choice.keys()].some(key => key !== "scope" && key !== "decision"))
      return pageResponse(400, consentView(view("Select at least one listed permission, or choose Deny."), request), formAction);
    const code = randomToken(32), grantId = randomHex(16), issued = now();
    const db = env.DB;
    // A new consent replaces this member's earlier connection of the same client to the same project.
    const results = await db.batch([
      db.prepare("DELETE FROM team_oauth_grants WHERE project_id=?1 AND user_id=?2 AND client_id=?3").bind(client.project, identity.userId, client.id),
      db.prepare(`INSERT INTO team_oauth_grants(id,project_id,user_id,client_id,scopes,expires)
 SELECT ?4,?1,?2,?3,?5,?6 WHERE EXISTS(SELECT 1 FROM team_project_members WHERE project_id=?1 AND user_id=?2 AND role IN ('admin','member'))`)
        .bind(client.project, identity.userId, client.id, grantId, selected.join(" "), issued + OAUTH_CODE_LIFETIME_SECONDS),
      db.prepare(`INSERT INTO team_oauth_codes(digest,grant_id,redirect,resource,scopes,challenge,expires) SELECT ?1,id,?2,?3,scopes,?4,?5 FROM team_oauth_grants WHERE id=?6`)
        .bind(await sha256Hex(code), redirectUri, env.AUTH_ORIGIN + resource.path, params.get("code_challenge"), issued + OAUTH_CODE_LIFETIME_SECONDS, grantId),
      db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT user_id,client_id,project_id,'client-grant' FROM team_oauth_grants WHERE id=?").bind(grantId),
    ]);
    if (changes(results[1]) === 0) return errorPage(request, 403, "Not a member", "You are not a member of the project this app connects to.");
    return toClient({ code, state });
  }

  return {
    resources,
    async handle(request, env) {
      const url = new URL(request.url);
      const path = url.pathname;
      const isResourceMetadata = path.startsWith(OAUTH_RESOURCE_METADATA_PATH + "/");
      const ours = path === OAUTH_SERVER_METADATA_PATH || isResourceMetadata || path === OAUTH_TOKEN_PATH || path === OAUTH_REVOKE_PATH || path === OAUTH_AUTHORIZE_PATH || path === connectionsPath;
      if (!ours) return null;
      if (!validAuthOrigin(env.AUTH_ORIGIN)) return json(503, { error: "temporarily_unavailable" });
      if (url.origin !== env.AUTH_ORIGIN) return json(404, { error: "not_found" });
      if (path === OAUTH_SERVER_METADATA_PATH || isResourceMetadata) {
        if (request.method === "OPTIONS") return preflight("GET, HEAD");
        if (request.method !== "GET" && request.method !== "HEAD") return json(405, { error: "method_not_allowed" }, { ...CORS, Allow: "GET, HEAD" });
        const resource = isResourceMetadata ? resources.find(candidate => OAUTH_RESOURCE_METADATA_PATH + candidate.path === path) : null;
        if (isResourceMetadata && !resource) return json(404, { error: "not_found" }, CORS);
        const body = resource ? oauthProtectedResourceMetadata(env, resource) : oauthAuthorizationServerMetadata(env, resources);
        // Public metadata: cacheable briefly, readable from any origin (no credentials involved).
        return new Response(request.method === "HEAD" ? null : JSON.stringify(body), { status: 200, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
      }
      if (path === OAUTH_TOKEN_PATH) return token(request, env, resources);
      if (path === OAUTH_REVOKE_PATH) return revoke(request, env);
      if (path === OAUTH_AUTHORIZE_PATH) return authorize(request, env, url);
      return connections(request, env);
    },
  };

  async function connections(request: Request, env: HostedTeamsEnv): Promise<Response> {
    if (request.method !== "GET" && request.method !== "POST") return emptyResponse(405, { Allow: "GET, POST" });
    if (!sameOrigin(request, env)) return emptyResponse(403);
    const identity = await resolveIdentity(request, env);
    if (!identity) return request.method === "GET" ? seeOther(`${signInPath}?back=${encodeURIComponent(connectionsPath)}`) : emptyResponse(401);
    if (request.method === "POST") {
      const data = await readForm(request, true);
      if (data === TOO_LARGE) return errorPage(request, 413, "Request too large", "Choose a connection to revoke.");
      const grant = data?.get("grant");
      if (!data || data.size !== 1 || !grant) return errorPage(request, 400, "Invalid request", "Choose a connection to revoke.");
      if (!await revokeConnection(env, identity.userId, grant)) return errorPage(request, 404, "Connection unavailable", "This connection has expired or was already revoked.");
      return seeOther(`${connectionsPath}?revoked=1`);
    }
    const list = await listConnections(env, identity.userId);
    return pageResponse(200, connectionsView({ action: connectionsPath, person: { name: identity.name, email: identity.email }, connections: list,
      revoked: new URL(request.url).searchParams.get("revoked") === "1", ...(stylesheet ? { stylesheet } : {}) }, request));
  }
}

interface GrantRow { id: string; project_id: string; user_id: string; client_id: string; scopes: string; expires: number; role: string | null }
async function readGrant(db: TeamsD1Database, grantId: string): Promise<GrantRow | null> {
  return db.prepare(`SELECT g.id, g.project_id, g.user_id, g.client_id, g.scopes, g.expires, m.role FROM team_oauth_grants g
 LEFT JOIN team_project_members m ON m.project_id=g.project_id AND m.user_id=g.user_id WHERE g.id=?`).bind(grantId).first<GrantRow>();
}
/** The registered client for a grant: same id and project, and still registered for every granted scope. */
function grantClient(clients: readonly TeamsAppClient[], grant: Pick<GrantRow, "client_id" | "project_id" | "scopes">): TeamsAppClient | undefined {
  const client = clients.find(candidate => candidate.id === grant.client_id);
  return client && client.project === grant.project_id && subset(scopeList(grant.scopes), client.scopes) ? client : undefined;
}
const usableRole = (role: string | null, scopes: string): role is ActiveRole => (role === "admin" || role === "member") && subset(scopeList(scopes), grantableScopes(role, scopeList(scopes)));
/** Delete a connection with one audit row, for theft signals (refresh or code reuse) and explicit revocation. */
async function revokeGrant(db: TeamsD1Database, grantId: string, event: string, actor?: string): Promise<boolean> {
  const results = await db.batch([
    db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT coalesce(?2,user_id),client_id,project_id,?3 FROM team_oauth_grants WHERE id=?1").bind(grantId, actor ?? null, event),
    db.prepare("DELETE FROM team_oauth_grants WHERE id=?").bind(grantId),
  ]);
  return changes(results[1]) > 0;
}

async function pair(env: HostedTeamsEnv, grant: string, turn: number, scopes: string, issued: number, grantExpires: number) {
  const access = await accessToken(env.AUTH_SECRET, grant, turn), refresh = await refreshToken(env.AUTH_SECRET, grant, turn);
  return { access, refresh, accessDigest: await sha256Hex(access), refreshDigest: await sha256Hex(refresh), accessExpires: Math.min(issued + OAUTH_ACCESS_LIFETIME_SECONDS, grantExpires), scopes };
}
function tokenResponse(tokens: { access: string; refresh: string; accessExpires: number; scopes: string }, at: number): Response {
  return json(200, { access_token: tokens.access, token_type: "Bearer", expires_in: Math.max(tokens.accessExpires - at, 0), refresh_token: tokens.refresh, scope: tokens.scopes }, CORS);
}
/** Conditional inserts of an access/refresh pair: written only while the grant exists and its member is active. */
function insertPair(db: TeamsD1Database, grant: string, tokens: Awaited<ReturnType<typeof pair>>, resource: string | null, grantExpires: number, issued: number) {
  return ["access", "refresh"].map(kind => db.prepare(`INSERT OR IGNORE INTO team_oauth_tokens(digest,grant_id,kind,family,scopes,resource,created,expires)
 SELECT ?1,?2,?3,?2,?4,?5,?6,?7 WHERE ${ACTIVE_GRANT("?2")}`).bind(kind === "access" ? tokens.accessDigest : tokens.refreshDigest, grant, kind, tokens.scopes, resource, issued,
    kind === "access" ? tokens.accessExpires : grantExpires));
}

async function token(request: Request, env: HostedTeamsEnv, resources: readonly OAuthResource[]): Promise<Response> {
  if (request.method === "OPTIONS") return preflight("POST");
  if (request.method !== "POST") return json(405, { error: "invalid_request" }, { ...CORS, Allow: "POST" });
  // Public clients only: a client credential in a header is refused, and cookies are never read here.
  if (request.headers.has("Authorization")) return tokenError("invalid_client", 401);
  const params = await readForm(request, true);
  if (params === TOO_LARGE) return tokenError("invalid_request", 413);
  if (!params) return tokenError("invalid_request");
  if (!validSecret(env.AUTH_SECRET) || !validAuthOrigin(env.AUTH_ORIGIN)) return tokenError("temporarily_unavailable", 503);
  const clients = parseClientRegistry(env.APP_CLIENTS);
  if (!clients) return tokenError("temporarily_unavailable", 503);
  for (const client of clients) {
    if (!client.resource) continue;
    const current = resources.find(r => r.path === client.resource && r.projectId === client.project);
    client.scopes = client.scopes.filter(scope => current?.scopes.includes(scope));
  }
  const grantType = params.get("grant_type");
  if (grantType === "authorization_code") return exchangeCode(env, clients, params);
  if (grantType === "refresh_token") return refresh(env, clients, params);
  return tokenError(grantType ? "unsupported_grant_type" : "invalid_request");
}

async function exchangeCode(env: HostedTeamsEnv, clients: readonly TeamsAppClient[], params: URLSearchParams): Promise<Response> {
  const db = env.DB;
  const clientId = params.get("client_id"), redirectUri = params.get("redirect_uri"), code = params.get("code"), verifier = params.get("code_verifier"), resource = params.get("resource");
  if (!clientId || !redirectUri || !code || !verifier) return tokenError("invalid_request");
  if (!clients.some(client => client.id === clientId)) return tokenError("invalid_client", 401);
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return tokenError("invalid_grant");
  const digest = await sha256Hex(code);
  const row = await db.prepare(`SELECT c.grant_id AS grantId, c.redirect, c.resource, c.scopes, c.challenge, c.expires, c.consumed FROM team_oauth_codes c WHERE c.digest=?`)
    .bind(digest).first<{ grantId: string; redirect: string; resource: string | null; scopes: string; challenge: string; expires: number; consumed: number | null }>();
  if (!row) return tokenError("invalid_grant");
  // Every check runs before the code is consumed, so a presentation that fails one (a bogus verifier, another callback)
  // leaves the code usable by its owner until it expires.
  const grant = await readGrant(db, row.grantId);
  const client = clientFor(clients, clientId, redirectUri);
  const at = now();
  if (!grant || !client || client.id !== grant.client_id || row.redirect !== redirectUri || row.expires <= at
    || !grantClient(clients, grant) || !usableRole(grant.role, grant.scopes)) return tokenError("invalid_grant");
  if (resource === null || resource !== row.resource || (client.resource && resource !== env.AUTH_ORIGIN + client.resource)) return tokenError("invalid_target");
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !await timingSafeEqual(await pkceChallenge(verifier), row.challenge)) return tokenError("invalid_grant");
  // Single use: a second presentation that passes every check means the code and its verifier leaked, so the connection
  // it started is revoked (RFC 6749 §4.1.2).
  const [consumed] = await db.batch([db.prepare("UPDATE team_oauth_codes SET consumed=?2 WHERE digest=?1 AND consumed IS NULL").bind(digest, at)]);
  if (row.consumed !== null || changes(consumed) === 0) {
    await revokeGrant(db, grant.id, "code-reuse-revoked");
    return tokenError("invalid_grant");
  }
  const grantExpires = at + OAUTH_CONNECTION_LIFETIME_SECONDS;
  const tokens = await pair(env, grant.id, 0, grant.scopes, at, grantExpires);
  const results = await db.batch([
    db.prepare(`UPDATE team_oauth_grants SET expires=?2, last_used=NULL WHERE id=?1 AND ${ACTIVE_GRANT("?1")}`).bind(grant.id, grantExpires),
    ...insertPair(db, grant.id, tokens, row.resource, grantExpires, at),
  ]);
  if (changes(results[0]) === 0 || changes(results[2]) === 0) return tokenError("invalid_grant");
  return tokenResponse(tokens, at);
}

async function refresh(env: HostedTeamsEnv, clients: readonly TeamsAppClient[], params: URLSearchParams): Promise<Response> {
  const db = env.DB;
  const presented = params.get("refresh_token"), clientId = params.get("client_id"), resource = params.get("resource");
  if (!presented || !clientId) return tokenError("invalid_request");
  const parsed = await parseRefresh(env.AUTH_SECRET, presented);
  if (!parsed) return tokenError("invalid_grant");
  const grant = await readGrant(db, parsed.grant);
  const at = now();
  if (!grant || grant.client_id !== clientId || grant.expires <= at || !grantClient(clients, grant) || !usableRole(grant.role, grant.scopes)) return tokenError("invalid_grant");
  const row = await db.prepare("SELECT resource, rotated FROM team_oauth_tokens WHERE digest=? AND kind='refresh' AND grant_id=?").bind(await sha256Hex(presented), grant.id)
    .first<{ resource: string | null; rotated: number | null }>();
  // A genuine refresh token of this connection that is no longer stored was rotated and pruned long ago: reuse.
  if (!row) { await revokeGrant(db, grant.id, "refresh-reuse-revoked"); return tokenError("invalid_grant"); }
  const bound = grantClient(clients, grant)?.resource;
  if ((bound && row.resource !== env.AUTH_ORIGIN + bound) || (resource !== null && resource !== row.resource)) return tokenError("invalid_target");
  const next = await pair(env, grant.id, parsed.turn + 1, grant.scopes, at, grant.expires);
  const presentedDigest = await sha256Hex(presented);
  if (row.rotated === null) {
    // Racing refreshes of the same token derive the same successor, so INSERT OR IGNORE makes them agree.
    const results = await db.batch([
      db.prepare(`UPDATE team_oauth_tokens SET rotated=?2 WHERE digest=?1 AND rotated IS NULL AND ${ACTIVE_GRANT("grant_id")}`).bind(presentedDigest, at),
      ...insertPair(db, grant.id, next, row.resource, grant.expires, at),
    ]);
    if (changes(results[0]) > 0 && changes(results[2]) > 0) return tokenResponse(next, at);
  }
  // The rotation did not happen here: a racing refresh, a replay, or the connection changed since it was read.
  const state = await db.prepare(`SELECT t.rotated AS presentedRotated, r.digest AS refreshDigest, r.rotated AS successorRotated,
 a.digest AS accessDigest, a.expires AS accessExpires, EXISTS(SELECT 1 FROM team_oauth_token_uses u WHERE u.digest=?3) AS accessUsed
 FROM team_oauth_tokens t LEFT JOIN team_oauth_tokens r ON r.digest=?2 AND r.kind='refresh' AND r.grant_id=?4
 LEFT JOIN team_oauth_tokens a ON a.digest=?3 AND a.kind='access' AND a.grant_id=?4
 WHERE t.digest=?1 AND t.kind='refresh' AND t.grant_id=?4`).bind(presentedDigest, next.refreshDigest, next.accessDigest, grant.id)
    .first<{ presentedRotated: number | null; refreshDigest: string | null; successorRotated: number | null; accessDigest: string | null; accessExpires: number | null; accessUsed: number }>();
  const current = await readGrant(db, grant.id);
  // Not reuse: the connection or its member went away, or the token was never rotated (the conditional batch refused).
  if (!state || state.presentedRotated === null || !current || current.expires <= at || !usableRole(current.role, current.scopes)) return tokenError("invalid_grant");
  if (at - state.presentedRotated <= OAUTH_REPLAY_GRACE_SECONDS) {
    // A lost answer may be fetched again, but only while nobody has used either successor token yet.
    if (state.refreshDigest !== null && state.successorRotated === null && state.accessDigest !== null && state.accessExpires !== null && !state.accessUsed)
      return tokenResponse({ ...next, accessExpires: state.accessExpires }, at);
    // A successor that was revoked or pruned is an ordinary failure, not a theft signal.
    if (state.refreshDigest === null || state.accessDigest === null) return tokenError("invalid_grant");
  }
  // A spent refresh token presented after its successor was used, or after the grace window: two parties hold it.
  await revokeGrant(db, grant.id, "refresh-reuse-revoked");
  return tokenError("invalid_grant");
}

/** RFC 7009: always 200 for a well-formed request, whether or not the token was known. */
async function revoke(request: Request, env: HostedTeamsEnv): Promise<Response> {
  if (request.method === "OPTIONS") return preflight("POST");
  if (request.method !== "POST") return json(405, { error: "invalid_request" }, { ...CORS, Allow: "POST" });
  if (request.headers.has("Authorization")) return tokenError("invalid_client", 401);
  const params = await readForm(request, true);
  if (params === TOO_LARGE) return tokenError("invalid_request", 413);
  const value = params?.get("token"), clientId = params?.get("client_id");
  if (!params || !value || !clientId) return tokenError("invalid_request");
  if (!validSecret(env.AUTH_SECRET)) return tokenError("temporarily_unavailable", 503);
  const db = env.DB;
  const parsed = await parseRefresh(env.AUTH_SECRET, value);
  if (parsed) {
    const grant = await readGrant(db, parsed.grant);
    // Revoking a refresh token ends the connection with all of its tokens.
    if (grant && grant.client_id === clientId) await revokeGrant(db, grant.id, "token-revoked");
  } else if (/^zca_[A-Za-z0-9_-]{43}$/.test(value)) {
    const digest = await sha256Hex(value);
    await db.batch([
      db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT g.user_id,g.client_id,g.project_id,'token-revoked' FROM team_oauth_tokens t
 JOIN team_oauth_grants g ON g.id=t.grant_id WHERE t.digest=?1 AND t.kind='access' AND g.client_id=?2`).bind(digest, clientId),
      db.prepare("DELETE FROM team_oauth_tokens WHERE digest=?1 AND kind='access' AND grant_id IN (SELECT id FROM team_oauth_grants WHERE client_id=?2)").bind(digest, clientId),
    ]);
  }
  return new Response(null, { status: 200, headers: { ...JSON_HEADERS, ...CORS } });
}

// ---------------------------------------------------------------------------------------------------------------
// Bearer verification for protected resources.

export interface BearerRequirement {
  projectId: string;
  /** The scope the call needs; with a list, any one of them suffices and the principal reports which it holds. */
  scope: AppScope | readonly AppScope[];
  /** The resource path on AUTH_ORIGIN the token must have been issued for, e.g. `/mcp`. */
  resource: string;
  /** Also accept an admin-issued read credential (only meaningful where `read` suffices). */
  readCredentials?: boolean;
}
export type BearerPrincipal =
  | { kind: "app"; userId: string; email: string; projectId: string; clientId: string; grantId: string; role: ActiveRole; scopes: AppScope[] }
  | { kind: "read-credential"; projectId: string; credentialId: string; scopes: ["read"] };
export type BearerResolution = { ok: true; principal: BearerPrincipal } | { ok: false; response: Response };

/**
 * Verify the request's bearer token for one call. Cookies are never read. Every call rechecks the token's expiry and
 * resource, its grant, the registered client, the granted scopes and the member's current role in the project, then
 * records `last_used` and the token's first use. 401 (with a `resource_metadata` challenge) for a missing or unusable token, 403
 * `insufficient_scope` for a valid token without the needed scope.
 */
export async function resolveBearer(request: Request, env: HostedTeamsEnv, requirement: BearerRequirement): Promise<BearerResolution> {
  const needed: readonly AppScope[] = typeof requirement.scope === "string" ? [requirement.scope] : requirement.scope;
  const headers = (challenge: string) => ({ ...JSON_HEADERS, "WWW-Authenticate": challenge });
  const refuse = (error?: "invalid_token" | "invalid_request"): BearerResolution => ({ ok: false, response: new Response(JSON.stringify({ error: error ?? "unauthorized" }), { status: 401, headers: headers(bearerChallenge(env, requirement.resource, error)) }) });
  if (!validAuthOrigin(env.AUTH_ORIGIN) || !validPath(requirement.resource) || !validProjectId(requirement.projectId) || !needed.length) return { ok: false, response: json(503, { error: "temporarily_unavailable" }) };
  const header = request.headers.get("Authorization");
  if (header === null) return refuse();
  const value = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header)?.[1];
  if (!value) return refuse("invalid_request");
  const digest = await sha256Hex(value);
  const at = now();
  const db = env.DB;
  if (value.startsWith(READ_CREDENTIAL_PREFIX)) {
    if (!requirement.readCredentials || !needed.includes("read")) return refuse("invalid_token");
    const row = await db.prepare("SELECT id FROM team_read_credentials WHERE digest=?1 AND project_id=?2 AND (expires IS NULL OR expires>?3)").bind(digest, requirement.projectId, at).first<{ id: string }>();
    if (!row) return refuse("invalid_token");
    await db.batch([db.prepare("UPDATE team_read_credentials SET last_used=?2 WHERE id=?1").bind(row.id, at)]);
    return { ok: true, principal: { kind: "read-credential", projectId: requirement.projectId, credentialId: row.id, scopes: ["read"] } };
  }
  const row = await db.prepare(`SELECT t.scopes AS tokenScopes, t.resource, g.id AS grantId, g.project_id AS projectId, g.user_id AS userId, g.client_id AS clientId,
 g.scopes AS grantScopes, m.role, u.email FROM team_oauth_tokens t JOIN team_oauth_grants g ON g.id=t.grant_id
 JOIN team_project_members m ON m.project_id=g.project_id AND m.user_id=g.user_id JOIN user u ON u.id=g.user_id
 WHERE t.digest=?1 AND t.kind='access' AND t.expires>?2 AND g.expires>?2 AND u.emailVerified=1`).bind(digest, at)
    .first<{ tokenScopes: string; resource: string | null; grantId: string; projectId: string; userId: string; clientId: string; grantScopes: string; role: string; email: string }>();
  if (row && row.role !== "admin" && row.role !== "member") return refuse("invalid_token");
  const clients = parseClientRegistry(env.APP_CLIENTS) ?? [];
  if (!row || row.projectId !== requirement.projectId || row.resource !== env.AUTH_ORIGIN + requirement.resource) return refuse("invalid_token");
  const client = clients.find(candidate => candidate.id === row.clientId && candidate.project === row.projectId);
  if (!client || (client.resource && (client.resource !== requirement.resource || new URL(request.url).origin !== env.AUTH_ORIGIN ||
    new URL(request.url).pathname !== client.resource))) return refuse("invalid_token");
  const role = row.role as ActiveRole;
  // The first accepted presentation is recorded once; the refresh replay grace never repeats a pair whose access token was used.
  const markUsed = db.prepare("INSERT OR IGNORE INTO team_oauth_token_uses(digest,first_used) VALUES(?1,?2)").bind(digest, at);
  const granted = scopeList(row.grantScopes);
  const scopes = grantableScopes(role, scopeList(row.tokenScopes)).filter(scope => granted.includes(scope) && client.scopes.includes(scope));
  if (!needed.some(scope => scopes.includes(scope))) {
    await db.batch([markUsed]);
    return { ok: false, response: new Response(JSON.stringify({ error: "insufficient_scope" }), { status: 403, headers: headers(bearerChallenge(env, requirement.resource, "insufficient_scope", needed)) }) };
  }
  await db.batch([db.prepare("UPDATE team_oauth_grants SET last_used=?2 WHERE id=?1").bind(row.grantId, at), markUsed]);
  return { ok: true, principal: { kind: "app", userId: row.userId, email: row.email, projectId: row.projectId, clientId: row.clientId, grantId: row.grantId, role, scopes } };
}
/** Run `handler` only for a bearer token that satisfies `requirement` right now; otherwise answer the refusal. */
export async function withBearer(request: Request, env: HostedTeamsEnv, requirement: BearerRequirement, handler: (principal: BearerPrincipal) => Response | Promise<Response>): Promise<Response> {
  const resolution = await resolveBearer(request, env, requirement);
  return resolution.ok ? handler(resolution.principal) : resolution.response;
}

// ---------------------------------------------------------------------------------------------------------------
// Connected apps.

export interface TeamsConnection { grantId: string; clientId: string; projectId: string; projectName: string; scopes: AppScope[]; created: number; lastUsed: number | null; expires: number }
/** The person's live connections (a consent whose code was exchanged), optionally for one project. */
export async function listConnections(env: Pick<HostedTeamsEnv, "DB">, userId: string, projectId?: string): Promise<TeamsConnection[]> {
  const rows = (await env.DB.prepare(`SELECT g.id AS grantId, g.client_id AS clientId, g.project_id AS projectId, p.name AS projectName, g.scopes, g.created,
 g.last_used AS lastUsed, g.expires FROM team_oauth_grants g JOIN team_projects p ON p.id=g.project_id
 WHERE g.user_id=?1 AND g.expires>?2 AND (?3 IS NULL OR g.project_id=?3) AND EXISTS(SELECT 1 FROM team_oauth_tokens t WHERE t.grant_id=g.id)
 ORDER BY p.name, g.client_id`).bind(userId, now(), projectId ?? null).all<Omit<TeamsConnection, "scopes"> & { scopes: string }>()).results ?? [];
  return rows.map(row => ({ ...row, scopes: scopeList(row.scopes) }));
}
/** Revoke one of the person's own connections: the grant and every code and token of it, at once. Audited. */
export async function revokeConnection(env: Pick<HostedTeamsEnv, "DB">, userId: string, grantId: unknown): Promise<boolean> {
  if (typeof grantId !== "string" || !/^[a-f0-9]{32}$/.test(grantId)) return false;
  const owner = await env.DB.prepare("SELECT 1 AS ok FROM team_oauth_grants WHERE id=? AND user_id=?").bind(grantId, userId).first();
  return !!owner && revokeGrant(env.DB, grantId, "token-revoked", userId);
}

// ---------------------------------------------------------------------------------------------------------------
// Admin-issued read credentials for build machines.

export interface TeamsReadCredential { id: string; label: string; createdBy: string; created: number; lastUsed: number | null; expires: number | null }
const ADMIN = `EXISTS(SELECT 1 FROM team_project_members WHERE project_id=?1 AND user_id=?2 AND role='admin')`;
/** Admin only. The token is returned once and stored only as a digest. `expiresInDays` 1–366; omit for no expiry. */
export async function issueReadCredential(env: Pick<HostedTeamsEnv, "DB">, actorId: string, projectId: string, input: { label: unknown; expiresInDays?: unknown }): Promise<TeamsResult<{ id: string; token: string; label: string; expires: number | null }>> {
  const label = normalizeName(input.label);
  const days = input.expiresInDays;
  if (!validProjectId(projectId) || !label || (days !== undefined && (!Number.isSafeInteger(days) || (days as number) < 1 || (days as number) > 366))) return { ok: false, reason: "invalid" };
  const id = randomHex(16), token = READ_CREDENTIAL_PREFIX + randomToken(32), created = now();
  const expires = days === undefined ? null : created + (days as number) * 86400;
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO team_read_credentials(id,project_id,digest,label,created_by,created,expires) SELECT ?3,?1,?4,?5,?2,?6,?7 WHERE ${ADMIN}`)
      .bind(projectId, actorId, id, await sha256Hex(token), label, created, expires),
    env.DB.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,id,?1,'read-credential-issued' FROM team_read_credentials WHERE id=?3`).bind(projectId, actorId, id),
  ]);
  return changes(results[0]) > 0 ? { ok: true, value: { id, token, label, expires } } : { ok: false, reason: "forbidden" };
}
/** Admin only: the project's read credentials, without their tokens. */
export async function listReadCredentials(env: Pick<HostedTeamsEnv, "DB">, actorId: string, projectId: string): Promise<TeamsResult<TeamsReadCredential[]>> {
  if (!validProjectId(projectId)) return { ok: false, reason: "invalid" };
  if (await projectRole(env.DB, actorId, projectId) !== "admin") return { ok: false, reason: "forbidden" };
  const rows = (await env.DB.prepare(`SELECT id, label, created_by AS createdBy, created, last_used AS lastUsed, expires FROM team_read_credentials
 WHERE project_id=?1 AND ${ADMIN} ORDER BY created DESC, id`).bind(projectId, actorId).all<TeamsReadCredential>()).results ?? [];
  return { ok: true, value: rows };
}
/** Admin only: revoke a read credential at once. Audited. */
export async function revokeReadCredential(env: Pick<HostedTeamsEnv, "DB">, actorId: string, projectId: string, credentialId: unknown): Promise<TeamsResult<null>> {
  if (!validProjectId(projectId) || typeof credentialId !== "string" || !/^[a-f0-9]{32}$/.test(credentialId)) return { ok: false, reason: "invalid" };
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,id,?1,'read-credential-revoked' FROM team_read_credentials WHERE id=?3 AND project_id=?1 AND ${ADMIN}`).bind(projectId, actorId, credentialId),
    env.DB.prepare(`DELETE FROM team_read_credentials WHERE id=?3 AND project_id=?1 AND ${ADMIN}`).bind(projectId, actorId, credentialId),
  ]);
  if (changes(results[1]) > 0) return { ok: true, value: null };
  return { ok: false, reason: await projectRole(env.DB, actorId, projectId) === "admin" ? "stale" : "forbidden" };
}

/** Remove expired codes, connections, access tokens, spent refresh tokens past their grace and read credentials. */
export async function pruneOAuth(db: TeamsD1Database): Promise<void> {
  const at = now();
  await db.batch([
    db.prepare("DELETE FROM team_oauth_grants WHERE expires<=?").bind(at),
    db.prepare("DELETE FROM team_oauth_codes WHERE expires<=?").bind(at - 86400),
    db.prepare("DELETE FROM team_oauth_tokens WHERE (kind='access' AND expires<=?1) OR (kind='refresh' AND rotated IS NOT NULL AND rotated<=?1-?2)").bind(at, OAUTH_REPLAY_GRACE_SECONDS),
    db.prepare("DELETE FROM team_read_credentials WHERE expires IS NOT NULL AND expires<=?").bind(at),
  ]);
}
