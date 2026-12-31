/* global URLSearchParams */
// OAuth app access acceptance on the local Worker runtime (workerd through Miniflare) and local D1, through public
// entries only (`zudo-composer/hosted-teams`, `/hosted-teams/oauth`, `/hosted-teams/testing`, `/hosted-content`,
// `/hosted-content/mcp`, `/hosted-content/testing`, `/hosted-authoring/server`). A scripted MCP client discovers the authorization server from the
// 401 challenge, completes PKCE consent with a subset (read only), calls an allowed tool, is refused a tool outside its
// grant, refreshes, replays within the grace window, has the connection revoked on later reuse, and loses access after
// revoking it under Connected apps and after an admin revokes the member. MAIL is an in-memory sink; every other
// outbound request is blocked and recorded. Nothing is deployed. Usage: node oauth-proof.mjs [work directory]
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Miniflare } from "miniflare";
import { OAUTH_REPLAY_GRACE_SECONDS } from "zudo-composer/hosted-teams/oauth";
import { applyTeamsMigrations } from "zudo-composer/hosted-teams";
import { createMemoryMailSink, createRecordingOutbound } from "zudo-composer/hosted-teams/testing";
import { createHostedContentConformanceSeed } from "zudo-composer/hosted-content/testing";
import { AUTHORING_LEDGER_SCHEMA, contentRecordsFromHostedProvider, createD1HostedAuthoringStore } from "zudo-composer/hosted-authoring/server";

const ORIGIN = "https://cms.oauth.test";
const SECRET = "oauth-proof-secret-0123456789abcdefghijkl";
const FOUNDER = "founder@oauth.test", MEMBER = "member@oauth.test";
const CALLBACK = "https://agent.example.test/oauth/callback";
const authoringClients = [
  { id: "chatgpt-style", redirect: "https://chatgpt.example.test/connector/oauth/callback" },
  { id: "claude", redirect: "https://claude.example.test/api/mcp/auth_callback" },
].map(client => ({ ...client, project: "pinsel", resource: "/mcp/authoring", scopes: ["mcp:read", "mcp:edit", "mcp:publish"] }));
const CLIENTS = JSON.stringify([...authoringClients, { id: "proof-agent", project: "pinsel", redirect: CALLBACK, scopes: ["read", "propose"] }]);
const SESSION_COOKIE = "__Host-zc-session";

const workerSource = `
import * as teams from "zudo-composer/hosted-teams";
import { bearerChallenge, createOAuthServer, resolveBearer } from "zudo-composer/hosted-teams/oauth";
import { HostedContentError, createHostedContentService, createMemoryContentAiProposalStore } from "zudo-composer/hosted-content";
import { createHostedContentConformancePolicy, createHostedContentConformanceSeed, createMemoryHostedStorage } from "zudo-composer/hosted-content/testing";
import { createHostedMcpSession, createStreamableHttpMcpHandler } from "zudo-composer/hosted-content/mcp";
import { createD1AuthoringLedger, createD1HostedAuthoringStore, createHostedAuthoringMcpHandler, existingAuthoringWorkspace } from "zudo-composer/hosted-authoring/server";
const PROJECT = "pinsel";
const OPTIONS = { projectCreation: "bootstrap-only", bootstrapProject: { id: PROJECT, name: "Pinsel" } };
const oauth = createOAuthServer({ resources: [
  { path: "/mcp/authoring", projectId: PROJECT, authoringEnvironment: "Trial", scopes: ["mcp:read", "mcp:edit", "mcp:publish"] }, { path: "/mcp", projectId: PROJECT, scopes: ["read", "propose"] }] });
const storage = createMemoryHostedStorage(createHostedContentConformanceSeed()).storage;
const store = createMemoryContentAiProposalStore();
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join("");
const service = env => createHostedContentService({ siteId: PROJECT, definition: "definition-v1", policy: createHostedContentConformancePolicy(), storage,
  authorize: teams.projectMemberAuthorizer(env, PROJECT, { refuse: message => new HostedContentError("forbidden", message) }),
  createId: () => crypto.randomUUID(), now: () => new Date().toISOString(), digest, project: (providers, assets) => ({ providers, assets }), validateSubmission() {} });
async function form(request) {
  if (request.headers.get("Content-Type") !== "application/x-www-form-urlencoded") return null;
  return new URLSearchParams(await request.text());
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const handled = await oauth.handle(request, env);
  if (handled) return handled;
  if (path === "/mcp/authoring") {
    const target = { issuer: env.AUTH_ORIGIN, resource: env.AUTH_ORIGIN + path, projectId: PROJECT, environment: "Trial", workspaceId: "editor" };
    return createHostedAuthoringMcpHandler({
      target, allowedOrigins: [], published: async () => null, ledger: createD1AuthoringLedger(env.LEDGER),
      workspace: existingAuthoringWorkspace(createD1HostedAuthoringStore(env.WORKSPACE, { domains: ["content"] }), target.workspaceId),
      policy: async () => ({ revision: "fixture", scopes: ["mcp:read", "mcp:edit"], model: () => true, entry: () => true, field: () => true, path: () => false }),
      async resolve(req) {
        const result = await resolveBearer(req, env, { projectId: PROJECT, resource: path, scope: "mcp:read" });
        if (!result.ok) return result.response;
        if (result.principal.kind !== "app") return null;
        const { kind, userId, grantId, clientId, role, scopes } = result.principal;
        return { ...target, kind, userId, grantId, clientId, role, scopes };
      },
    })(request);
  }
  if (path === "/mcp") {
    // Cookies are never consulted here: only the bearer token, rechecked on every request.
    const handler = createStreamableHttpMcpHandler({ allowedOrigins: [],
      challenge: refused => bearerChallenge(env, "/mcp", refused.headers.has("authorization") ? "invalid_token" : undefined),
      async authenticate(req) {
        const resolved = await resolveBearer(req, env, { projectId: PROJECT, scope: ["read", "propose"], resource: "/mcp" });
        if (!resolved.ok || resolved.principal.kind !== "app") return null;
        const scopes = resolved.principal.scopes.filter(scope => scope === "read" || scope === "propose");
        return { actorId: resolved.principal.userId, profile: scopes.includes("propose") ? "propose" : "read", scopes, clientLabel: resolved.principal.clientId };
      },
      session: grant => createHostedMcpSession({ grant, serviceFor: () => service(env), store, owner: "proof:" + PROJECT, reviewOrigin: env.AUTH_ORIGIN, contentFields: [],
        published: async () => ({ siteId: PROJECT, baseline: null, routes: [], renderData: null }) }) });
    return handler(request);
  }
  if (request.method === "POST" && !teams.sameOrigin(request, env)) return teams.emptyResponse(403);
  if (path === "/auth/code" && request.method === "POST") { await teams.issueLoginCode(env, (await form(request))?.get("email"), OPTIONS); return teams.seeOther("/signin?sent=1"); }
  if (path === "/auth/verify" && request.method === "POST") {
    const redeemed = await teams.redeemCode(env, (await form(request))?.get("code"));
    return redeemed ? teams.seeOther("/", [redeemed.cookie]) : teams.emptyResponse(400);
  }
  if (path === "/me") { const identity = await teams.resolveIdentity(request, env); return identity ? Response.json({ userId: identity.userId }, { headers: teams.PRIVATE_HEADERS }) : teams.emptyResponse(401); }
  const match = /^\\/projects\\/pinsel\\/(invite|role)$/.exec(path);
  if (!match || request.method !== "POST") return teams.emptyResponse(404);
  return teams.withProjectMember(request, env, PROJECT, "admin", async actor => {
    const data = await form(request);
    const outcome = match[1] === "invite" ? await teams.invite(env, actor.userId, PROJECT, data?.get("email")) : await teams.changeRole(env, actor.userId, PROJECT, data?.get("user"), data?.get("role"));
    return outcome.ok ? teams.seeOther("/") : teams.emptyResponse(teams.refusalStatus(outcome.reason));
  });
} };
`;

async function bundle() {
  let text, inputs;
  const esbuild = await import("esbuild").catch(() => null);
  if (esbuild) {
    const output = await esbuild.build({ stdin: { contents: workerSource, resolveDir: import.meta.dirname, sourcefile: "oauth-proof-worker.js" },
      bundle: true, platform: "neutral", format: "esm", target: "es2022", write: false, metafile: true, mainFields: ["module", "main"], conditions: ["worker", "browser"] });
    text = output.outputFiles[0].text;
    inputs = Object.keys(output.metafile.inputs);
  } else {
    const { build } = await import("vite");
    const entry = "\0oauth-proof-worker.js";
    const result = await build({ configFile: false, root: import.meta.dirname, logLevel: "error",
      plugins: [{ name: "oauth-proof-entry", resolveId: id => id === entry ? entry : null, load: id => id === entry ? workerSource : null }],
      build: { write: false, target: "es2022", minify: false, ssr: true, rolldownOptions: { input: entry, output: { format: "es", codeSplitting: false } } },
      ssr: { noExternal: true, target: "webworker" } });
    const chunk = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === "chunk");
    text = chunk.code;
    inputs = Object.keys(chunk.modules);
  }
  assert.ok(inputs.some(input => /server\/hosted-teams\/oauth\.mjs$/.test(input)), "worker bundles the packaged hosted-teams/oauth entry");
  assert.ok(inputs.some(input => /server\/hosted-authoring\/server\.mjs$/.test(input)), "worker bundles the packaged authoring server");
  for (const input of inputs) assert.ok(!/node:|preact|@takazudo[+/]zfb|vite\/|virtual:|zudo-composer\/src\//.test(input), `Worker graph leak ${input}`);
  return text;
}

class Browser {
  constructor(runtime) { this.runtime = runtime; this.cookie = ""; }
  async request(path, { method = "GET", form, origin = ORIGIN } = {}) {
    const headers = {};
    if (this.cookie) headers.Cookie = this.cookie;
    if (method !== "GET" && origin) headers.Origin = origin;
    let body;
    if (form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(form)) for (const item of [value].flat()) params.append(key, item);
      body = params.toString();
    }
    const response = await this.runtime.fetch(path.startsWith("http") ? path : ORIGIN + path, { method, headers, body });
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(";")[0];
      if (pair.startsWith(`${SESSION_COOKIE}=`)) this.cookie = /Max-Age=0/.test(value) ? "" : pair;
    }
    return response;
  }
}

export async function runOAuthProof({ directory } = {}) {
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), "hosted-oauth-proof-"));
  await rm(root, { recursive: true, force: true });
  const evidence = { checks: [] };
  const check = (name, condition) => { assert.ok(condition, name); evidence.checks.push(name); };
  const mail = createMemoryMailSink();
  const outbound = createRecordingOutbound([]);
  const script = await bundle();
  const env = { AUTH_ORIGIN: ORIGIN, AUTH_SECRET: SECRET, APP_CLIENTS: CLIENTS, BOOTSTRAP_EMAIL: FOUNDER };
  const runtime = new Miniflare({ resourcePersistencePath: join(root, "state"), workers: [{
    config: { name: "hosted-oauth-proof", compatibilityDate: "2026-10-01",
      manifest: { mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm", contents: script } } },
      env: { DB: { type: "d1", id: "hosted-oauth-proof" }, WORKSPACE: { type: "d1", id: "authoring-workspace" },
        LEDGER: { type: "d1", id: "authoring-ledger" },
        MAIL: { type: "fetcher", handler: request => mail.binding.fetch(request) },
        ...Object.fromEntries(Object.entries(env).map(([key, value]) => [key, { type: "text", value }])) } },
    dev: { outboundService: { type: "fetcher", handler: request => outbound.fetch(request) } },
  }] });
  await runtime.ready;
  const responses = [];
  const wrapped = {
    async fetch(input, init) {
      const response = await runtime.dispatchFetch(input, { ...init, redirect: "manual" });
      const text = await response.text();
      responses.push({ path: new URL(input).pathname, status: response.status, headers: [...response.headers].map(([key, value]) => `${key}: ${value}`).join("\n"), body: text });
      return new globalThis.Response(text === "" && [204, 303, 304].includes(response.status) ? null : text, { status: response.status, headers: response.headers });
    },
  };
  const issuedTokens = [];
  try {
    const db = await runtime.getD1Database("DB");
    await applyTeamsMigrations(db);
    await (await runtime.getD1Database("LEDGER")).prepare(AUTHORING_LEDGER_SCHEMA).run();
    const workspace = createD1HostedAuthoringStore(await runtime.getD1Database("WORKSPACE"), { domains: ["content"] });
    await workspace.initialize(async () => ({ content: await contentRecordsFromHostedProvider(createHostedContentConformanceSeed().baselineProviders[0]) }));
    const initialHead = await workspace.head("content");
    const founder = new Browser(wrapped), member = new Browser(wrapped);
    await founder.request("/auth/code", { method: "POST", form: { email: FOUNDER } });
    await founder.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(FOUNDER) } });
    await founder.request("/projects/pinsel/invite", { method: "POST", form: { email: MEMBER } });
    await member.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(MEMBER) } });
    const memberId = (await (await member.request("/me")).json()).userId;
    check("an admin and an invited member are signed in on the project", founder.cookie !== "" && /^[a-f0-9]{32}$/.test(memberId));

    // The MCP client: JSON-RPC over fetch with only a bearer token, never a cookie.
    let rpcId = 0;
    const mcp = (token, method, params = {}, path = "/mcp") => wrapped.fetch(ORIGIN + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-11-25", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
    const tool = async (token, name, args = {}) => { const response = await mcp(token, "tools/call", { name, arguments: args }); assert.equal(response.status, 200, name); return (await response.json()).result.structuredContent; };
    const form = values => new URLSearchParams(values).toString();
    const tokenRequest = values => wrapped.fetch(`${ORIGIN}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form(values) });

    // Discovery from the 401 challenge.
    const anonymous = await mcp(null, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "proof", version: "1" } });
    const challenge = anonymous.headers.get("www-authenticate") ?? "";
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
    check("an unauthenticated MCP request is 401 with an RFC 9728 resource_metadata challenge", anonymous.status === 401 && metadataUrl === `${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
    const resourceMetadata = await (await wrapped.fetch(metadataUrl)).json();
    check("the protected-resource metadata names the resource, the authorization server and its scopes",
      resourceMetadata.resource === `${ORIGIN}/mcp` && resourceMetadata.authorization_servers[0] === ORIGIN && resourceMetadata.scopes_supported.join() === "read,propose");
    const server = await (await wrapped.fetch(`${resourceMetadata.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json();
    check("the authorization-server metadata advertises code + PKCE S256, public clients and revocation",
      server.issuer === ORIGIN && server.code_challenge_methods_supported.join() === "S256" && server.token_endpoint_auth_methods_supported.join() === "none" && server.revocation_endpoint === `${ORIGIN}/oauth/revoke`);

    // PKCE consent with a subset, by a signed-in member.
    async function connect(scopes) {
      const verifier = randomBytes(48).toString("base64url");
      const state = randomBytes(16).toString("base64url");
      const authorize = new URL(server.authorization_endpoint);
      for (const [key, value] of Object.entries({ response_type: "code", client_id: "proof-agent", redirect_uri: CALLBACK, scope: "read propose", resource: resourceMetadata.resource, state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })) authorize.searchParams.set(key, value);
      const page = await member.request(authorize.href);
      const html = await page.text();
      assert.equal(page.status, 200);
      const consented = await member.request(authorize.href, { method: "POST", form: { decision: "allow", scope: scopes } });
      const callback = new URL(consented.headers.get("Location"));
      assert.equal(callback.searchParams.get("state"), state);
      assert.equal(callback.searchParams.get("iss"), ORIGIN);
      const answer = await tokenRequest({ grant_type: "authorization_code", client_id: "proof-agent", redirect_uri: CALLBACK, code: callback.searchParams.get("code"), code_verifier: verifier, resource: resourceMetadata.resource });
      const tokens = await answer.json();
      issuedTokens.push(tokens.access_token, tokens.refresh_token);
      return { html, tokens, status: answer.status, cacheControl: answer.headers.get("cache-control") };
    }
    const first = await connect(["read"]);
    check("the consent page offers read and propose with nothing preselected and no script", first.html.includes('value="read"') && first.html.includes('value="propose"') && !/checked|<script/.test(first.html));
    check("the token answer grants exactly the chosen subset, no-store, 15 minutes", first.status === 200 && first.tokens.scope === "read" && first.tokens.expires_in === 900 && first.cacheControl === "no-store");
    const stored = (await db.prepare("SELECT digest FROM team_oauth_tokens").all()).results.map(row => row.digest);
    check("D1 holds only SHA-256 digests of the issued tokens", stored.length === 2 && stored.every(value => /^[a-f0-9]{64}$/.test(value) && !issuedTokens.includes(value)));

    // Allowed and refused tools.
    const init = await mcp(first.tokens.access_token, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "proof", version: "1" } });
    check("the MCP client initializes with its access token", init.status === 200);
    const listed = (await (await mcp(first.tokens.access_token, "tools/list")).json()).result.tools.map(item => item.name);
    check("a read-only grant lists read tools only", listed.length === 5 && !listed.some(name => name.startsWith("composer_proposal_")));
    const models = await tool(first.tokens.access_token, "composer_models_list");
    check("the read grant calls an allowed tool", models.ok === true && Array.isArray(models.data.items) && models.data.items.length > 0);
    const refused = await tool(first.tokens.access_token, "composer_proposal_get", { proposalId: "abcdefgh-proof" });
    check("a tool outside the grant (propose) is refused", refused.ok === false && refused.error.code === "access_denied");
    const withCookie = await wrapped.fetch(`${ORIGIN}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Cookie: member.cookie },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    check("a session cookie is not an MCP credential", withCookie.status === 401);
    check("a garbage bearer token is 401 invalid_token", (await mcp("zca_" + "x".repeat(43), "tools/list")).headers.get("www-authenticate")?.includes('error="invalid_token"'));

    // Refresh rotation, replay grace and reuse revocation.
    const rotated = await (await tokenRequest({ grant_type: "refresh_token", client_id: "proof-agent", refresh_token: first.tokens.refresh_token })).json();
    issuedTokens.push(rotated.access_token, rotated.refresh_token);
    check("refresh rotates both tokens", rotated.refresh_token !== first.tokens.refresh_token && rotated.access_token !== first.tokens.access_token && rotated.scope === "read");
    const replay = await (await tokenRequest({ grant_type: "refresh_token", client_id: "proof-agent", refresh_token: first.tokens.refresh_token })).json();
    check("replaying the old refresh token within the grace window returns the same successor pair", replay.access_token === rotated.access_token && replay.refresh_token === rotated.refresh_token);
    check("the rotated access token works", (await tool(rotated.access_token, "composer_guide")).ok === true);
    // Test clock: move the rotation outside the one-minute grace window instead of sleeping.
    await db.prepare("UPDATE team_oauth_tokens SET rotated=rotated-? WHERE rotated IS NOT NULL").bind(OAUTH_REPLAY_GRACE_SECONDS + 1).run();
    const reuse = await tokenRequest({ grant_type: "refresh_token", client_id: "proof-agent", refresh_token: first.tokens.refresh_token });
    check("reusing the old refresh token outside the grace window is invalid_grant", reuse.status === 400 && (await reuse.json()).error === "invalid_grant");
    check("reuse revoked the whole connection: the current access and refresh tokens stop working", (await mcp(rotated.access_token, "tools/list")).status === 401
      && (await tokenRequest({ grant_type: "refresh_token", client_id: "proof-agent", refresh_token: rotated.refresh_token })).status === 400);

    // Connected apps: listing and immediate revocation.
    const second = await connect(["read", "propose"]);
    check("a fresh consent with both scopes lists proposal tools", (await (await mcp(second.tokens.access_token, "tools/list")).json()).result.tools.length === 7);
    const page = await member.request("/account/connections");
    const pageHtml = await page.text();
    const grantId = /name="grant" value="([a-f0-9]{32})"/.exec(pageHtml)?.[1];
    check("Connected apps lists the connection with its scopes, last use and expiry", page.status === 200 && pageHtml.includes("proof-agent") && pageHtml.includes("read, propose") && /Last used \d{4}-/.test(pageHtml) && !!grantId);
    check("a cross-origin revocation post is refused", (await member.request("/account/connections", { method: "POST", form: { grant: grantId }, origin: "https://evil.test" })).status === 403);
    check("revoking in Connected apps answers 303", (await member.request("/account/connections", { method: "POST", form: { grant: grantId } })).status === 303);
    check("after grant revocation the access token is refused at once", (await mcp(second.tokens.access_token, "tools/list")).status === 401);

    const authoring = (token, name, args = {}) => mcp(token, "tools/call", { name, arguments: args }, "/mcp/authoring");
    const authoringTokens = [];
    for (const client of authoringClients) {
      const resource = ORIGIN + client.resource;
      const verifier = randomBytes(48).toString("base64url");
      const authorize = new URL(server.authorization_endpoint);
      authorize.search = new URLSearchParams({ client_id: client.id, redirect_uri: client.redirect, resource, state: "synthetic",
        response_type: "code", code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
      const html = await (await member.request(authorize.href)).text();
      check(client.id + " offers only unchecked read by default", html.includes('value="mcp:read"') &&
        html.includes("Trial") && html.includes(new URL(client.redirect).host) && !/checked|value="mcp:(edit|publish)"/.test(html));
      const response = await member.request(authorize.href, { method: "POST", form: { decision: "allow", scope: "mcp:read" } });
      const callback = new URL(response.headers.get("Location"));
      assert.equal(callback.origin + callback.pathname, client.redirect);
      const exchange = { grant_type: "authorization_code", client_id: client.id, resource, redirect_uri: client.redirect,
        code: callback.searchParams.get("code"), code_verifier: verifier };
      check(client.id + " refuses a changed callback", (await tokenRequest({ ...exchange, redirect_uri: client.redirect + "/" })).status === 400);
      const tokens = await (await tokenRequest(exchange)).json();
      assert.equal(tokens.scope, "mcp:read");
      issuedTokens.push(tokens.access_token, tokens.refresh_token);
      check(client.id + " cannot reach legacy MCP", (await mcp(tokens.access_token, "tools/list")).status === 401);
      authoringTokens.push(tokens.access_token);
      const guide = await authoring(tokens.access_token, "composer_guide");
      assert.equal(guide.status, 200);
      const { source } = (await guide.json()).result.structuredContent.data;
      const lesson = await authoring(tokens.access_token, "composer_entry_get", { source, perspective: "saved", modelId: "lesson", recordId: "lesson-entry" });
      check(client.id + " reads the existing workspace with its authoring token", lesson.status === 200 &&
        (await lesson.json()).result.structuredContent.data.values.title === "日本語の講座");
      check(client.id + " cannot call a hidden editor tool", (await authoring(tokens.access_token, "composer_content_apply")).status === 403);
      const apps = await member.request("/account/connections");
      check(client.id + " appears in Connected apps", apps.status === 200 && (await apps.text()).includes(client.id));
    }
    // Member revocation by an admin.
    const third = await connect(["read"]);
    check("legacy tokens cannot reach authoring", (await authoring(third.tokens.access_token, "composer_guide")).status === 401);
    check("a new connection works before the member is revoked", (await tool(third.tokens.access_token, "composer_guide")).ok === true);
    check("the admin revokes the member", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "revoked" } })).status === 303);
    check("after member revocation the access token is refused", (await mcp(third.tokens.access_token, "tools/list")).status === 401);
    for (const token of authoringTokens) assert.equal((await authoring(token, "composer_guide")).status, 401);
    assert.deepEqual(await workspace.head("content"), initialHead);
    check("after member revocation the refresh token is refused", (await tokenRequest({ grant_type: "refresh_token", client_id: "proof-agent", refresh_token: third.tokens.refresh_token })).status === 400);

    const audit = (await db.prepare("SELECT event FROM team_audit WHERE project_id='pinsel' ORDER BY id").all()).results.map(row => row.event);
    check("audit records client grants, refresh reuse, user revocation and member app revocation",
      audit.filter(event => event === "client-grant").length === 3 + authoringClients.length && audit.includes("refresh-reuse-revoked") && audit.includes("token-revoked") && audit.includes("app-grants-revoked"));
  } finally { await runtime.dispose(); }

  const leaked = responses.filter(response => response.path !== "/oauth/token" && issuedTokens.some(token => response.body.includes(token) || response.headers.includes(token)));
  check("no access or refresh token appears in any response except the token endpoint's own answer", leaked.length === 0);
  check("token endpoint answers are no-store", responses.filter(response => response.path === "/oauth/token").every(response => response.headers.includes("cache-control: no-store")));
  check("no outbound request left the process", outbound.blocked.length === 0);
  const report = { runtime: "local workerd through Miniflare, local D1", checks: evidence.checks.length, outboundBlocked: outbound.blocked, list: evidence.checks };
  await writeFile(join(root, "oauth-proof-report.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = await runOAuthProof({ directory: process.argv[2] });
  console.log(`Hosted OAuth proof passed: ${report.checks} checks on ${report.runtime}; ${report.outboundBlocked.length} blocked outbound requests.`);
}
