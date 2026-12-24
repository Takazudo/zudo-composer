/* global Response, URLSearchParams, crypto */
// Headless reference Worker: the Article CMS Worker (restricted editing API + authenticated editor) plus the
// published Content read API and a remote MCP endpoint, protected by hosted teams: members sign in with email codes,
// connect registered app clients through the per-project OAuth 2.1 authorization server, and the MCP and read routes
// accept only bearer tokens rechecked against grant, client, scope and current membership on every call. Runtime code:
// public portable Composer entries and runtime-neutral host modules only. No node:*, SQLite, filesystem or private
// Composer module.
//
// Bindings: `DB` is the hosted-teams database and `CONTENT_DB` the Hosted Content database (Hosted Content's D1
// storage refuses foreign tables, so the two never share a database). `MAIL`, `AUTH_ORIGIN`, `AUTH_SECRET`,
// `BOOTSTRAP_EMAIL` and `APP_CLIENTS` are the hosted-teams operator contract. `ARTICLE_HOST` / `HEADLESS_HOST` are the
// fixture's trusted JSON settings. The Article editor itself keeps its local-fixture session; `HEADLESS_HOST.members`
// maps a team member's address to the Article account their MCP proposals are reviewed under. A real host signs its
// editor in through hosted teams too and uses the member's user id everywhere.
import articleWorker from "../article-cms/worker.mjs";
import { articleAccounts, articleContentAiFields, articleDefinitionInput, createArticlePolicy, articleProposalOwner, articleRoute, articleSiteId, createArticleServiceWith } from "../article-cms/article-core.mjs";
import { sha256Hex } from "../article-cms/d1-article.mjs";
import { projectArticles } from "../article-cms/render.mjs";
import { createD1HostedStorage, createD1ProposalStore } from "zudo-composer/hosted-content/d1";
import { PUBLISHED_CONTENT_PREFIX as CONTENT_API_PREFIX, createComposerPublishEndpoint, createPublishedContentReader, respondPublishedContent } from "zudo-composer/hosted-content";
import { createHostedMcpSession, createStreamableHttpMcpHandler } from "zudo-composer/hosted-content/mcp";
import * as teams from "zudo-composer/hosted-teams";
import { OAUTH_AUTHORIZE_PATH, escapeHtml, OAUTH_RESOURCE_METADATA_PATH, OAUTH_REVOKE_PATH, OAUTH_SERVER_METADATA_PATH, OAUTH_TOKEN_PATH, authorizePublish, bearerChallenge, createOAuthServer, issueReadCredential, recordContentPublished, resolveBearer, revokeReadCredential, withBearer } from "zudo-composer/hosted-teams/oauth";

const respond = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body),
  { status, headers: { ...(body === null ? {} : { "content-type": "application/json; charset=utf-8" }), "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
const MCP_PATH = "/mcp";
// The remote reviewed publish: `zudo-composer hosted plan|publish` posts to <PUBLISH_PATH>/plan and /apply.
const PUBLISH_PATH = "/api/publish";
const CONNECTIONS_PATH = "/account/connections";
const SIGNIN_PATH = "/auth/signin";
const TEAM_PATHS = new Set(["/ready", SIGNIN_PATH, "/auth/code", "/auth/verify", "/auth/me", "/auth/signout", "/team/invite", "/team/role", "/team/read-credentials", "/team/read-credentials/revoke"]);
const OAUTH_PATHS = new Set([OAUTH_SERVER_METADATA_PATH, OAUTH_AUTHORIZE_PATH, OAUTH_TOKEN_PATH, OAUTH_REVOKE_PATH, CONNECTIONS_PATH]);
// The project is the Article site: one Site Project, one team.
const oauth = createOAuthServer({ connectionsPath: CONNECTIONS_PATH, signInPath: SIGNIN_PATH, resources: [
  { path: MCP_PATH, projectId: articleSiteId, scopes: ["read", "propose"] },
  { path: CONTENT_API_PREFIX, projectId: articleSiteId, scopes: ["read"] },
  // Planning needs read or publish; applying needs publish (authorizePublish).
  { path: PUBLISH_PATH, projectId: articleSiteId, scopes: ["read", "publish"] },
] });
const TEAMS_OPTIONS = { projectCreation: "bootstrap-only", bootstrapProject: { id: articleSiteId, name: "Article CMS" } };
let definition;

/** The trusted headless configuration. A missing or malformed binding refuses the headless routes. */
function readHeadlessConfig(env) {
  const config = env.HEADLESS_HOST;
  const article = env.ARTICLE_HOST;
  if (!config || !article || article.sessionMode !== "local-fixture" || config.siteId !== articleSiteId || article.siteId !== articleSiteId) return null;
  if (!env.DB || !env.CONTENT_DB || !teams.validAuthOrigin(env.AUTH_ORIGIN) || typeof config.publicRead !== "boolean") return null;
  const members = Object.entries(config.members ?? {});
  if (!members.every(([email, account]) => teams.normalizeEmail(email) === email && Object.hasOwn(articleAccounts, account))) return null;
  const validFields = fields => Array.isArray(fields) && fields.every(item => item && typeof item.providerId === "string" &&
    typeof item.modelId === "string" && Array.isArray(item.fieldIds) && item.fieldIds.every(id => typeof id === "string"));
  if (!Object.values(config.clientFields ?? {}).every(validFields)) return null;
  return { ...config, members: config.members ?? {}, clientFields: config.clientFields ?? {}, allowedHosts: article.allowedHosts };
}

async function form(request) {
  if (!/^application\/x-www-form-urlencoded\b/.test(request.headers.get("content-type") ?? "")) return null;
  return new URLSearchParams(await request.text());
}

/** Where a signed-in person goes next: a same-origin path only, Connected apps by default. */
const returnPath = (back, env) => teams.safeReturnPath(back, env.AUTH_ORIGIN, CONNECTIONS_PATH);
const signInLocation = (back, env, sent) => `${SIGNIN_PATH}?${new URLSearchParams({ ...(sent ? { sent: "1" } : {}), back: returnPath(back, env) })}`;
/** The minimal sign-in page: request a code by email, then enter it. No script, no inline style, same CSP as the OAuth pages. */
function signInPage(url, env) {
  const back = escapeHtml(returnPath(url.searchParams.get("back"), env));
  const sent = url.searchParams.get("sent") === "1" ? '<p role="status">If the address may sign in, a code is on its way.</p>' : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in</title></head><body><main class="zc-oauth"><h1>Sign in</h1>${sent}
<form method="post" action="/auth/code"><input type="hidden" name="back" value="${back}"><p><label>Email <input type="email" name="email" autocomplete="email" required></label></p><p><button type="submit">Send code</button></p></form>
<form method="post" action="/auth/verify"><input type="hidden" name="back" value="${back}"><p><label>Code <input type="text" name="code" autocomplete="one-time-code" required></label></p><p><button type="submit">Sign in</button></p></form></main></body></html>`;
  return new Response(html, { status: 200, headers: { ...teams.PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" } });
}

/** Minimal hosted-teams routes for the fixture: email-code sign-in and the admin actions its proofs use. */
async function teamRoute(request, env, url) {
  if (url.pathname === "/ready") return teams.readinessResponse(request, env);
  if (url.pathname === SIGNIN_PATH) return request.method === "GET" || request.method === "HEAD" ? signInPage(url, env) : teams.emptyResponse(405, { Allow: "GET, HEAD" });
  if (request.method === "POST" && !teams.sameOrigin(request, env)) return teams.emptyResponse(403);
  if (url.pathname === "/auth/code" && request.method === "POST") {
    // Public: identical answer for every outcome.
    const data = await form(request);
    await teams.issueLoginCode(env, data?.get("email"), TEAMS_OPTIONS);
    return teams.seeOther(signInLocation(data?.get("back"), env, true));
  }
  if (url.pathname === "/auth/verify" && request.method === "POST") {
    const data = await form(request);
    const redeemed = await teams.redeemCode(env, data?.get("code"));
    return redeemed ? teams.seeOther(returnPath(data?.get("back"), env), [redeemed.cookie]) : teams.emptyResponse(400);
  }
  if (url.pathname === "/auth/signout") return teams.signOut(request, env, SIGNIN_PATH);
  if (url.pathname === "/auth/me") {
    const identity = await teams.resolveIdentity(request, env);
    return identity ? respond(200, { userId: identity.userId, email: identity.email }, teams.PRIVATE_HEADERS) : teams.emptyResponse(401);
  }
  if (request.method !== "POST") return teams.emptyResponse(405, { Allow: "POST" });
  return teams.withProjectMember(request, env, articleSiteId, "admin", async actor => {
    const data = await form(request);
    if (!data) return teams.emptyResponse(400);
    const outcome = url.pathname === "/team/invite" ? await teams.invite(env, actor.userId, articleSiteId, data.get("email"))
      : url.pathname === "/team/role" ? await teams.changeRole(env, actor.userId, articleSiteId, data.get("user"), data.get("role"))
      : url.pathname === "/team/read-credentials/revoke" ? await revokeReadCredential(env, actor.userId, articleSiteId, data.get("id"))
      : await issueReadCredential(env, actor.userId, articleSiteId, { label: data.get("label") });
    if (!outcome.ok) return teams.emptyResponse(teams.refusalStatus(outcome.reason));
    // The read credential is shown once, to the admin who issued it.
    return url.pathname === "/team/read-credentials" ? respond(201, { id: outcome.value.id, token: outcome.value.token }, teams.PRIVATE_HEADERS) : teams.seeOther("/");
  });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const isContent = url.pathname === CONTENT_API_PREFIX || url.pathname.startsWith(`${CONTENT_API_PREFIX}/`);
    const isPublish = url.pathname.startsWith(`${PUBLISH_PATH}/`);
    const headless = url.pathname === MCP_PATH || isContent || isPublish || TEAM_PATHS.has(url.pathname) || OAUTH_PATHS.has(url.pathname) || url.pathname.startsWith(`${OAUTH_RESOURCE_METADATA_PATH}/`);
    // Everything else is the Article CMS Worker unchanged, on the Content database: its editor, editing API and its own session rules.
    if (!headless) return articleWorker.fetch(request, { ...env, DB: env.CONTENT_DB }, context);
    const config = readHeadlessConfig(env);
    if (!config) return respond(503, { code: "configuration-required", message: "This Worker has no trusted headless configuration." });
    if (!config.allowedHosts.includes(url.host)) return respond(421, { code: "invalid-request", message: "Unexpected Host" });
    if (TEAM_PATHS.has(url.pathname)) return teamRoute(request, env, url);
    const handled = await oauth.handle(request, env);
    if (handled) return handled;
    definition ??= await sha256Hex(articleDefinitionInput());
    const db = env.CONTENT_DB;
    const storage = createD1HostedStorage(db);
    // Composer's published read API: activated baseline only, managed assets limited to the approved versions in use.
    const reader = createPublishedContentReader({ siteId: config.siteId, head: () => storage.readHead(), project: projectArticles,
      assets: createArticlePolicy().assets, digest: sha256Hex,
      routes: renderData => [{ routeId: articleRoute, path: `/${articleRoute}/`, entries: renderData.articles.map(article => article.id) }] });

    if (isPublish) {
      // Reviewed publish from a member's Composer workspace: bearer only (cookies are never read), current membership
      // rechecked per request, re-planned against this store's own head, published as the member and audited once.
      const endpoint = createComposerPublishEndpoint({
        path: PUBLISH_PATH, storage: () => storage, digest: sha256Hex, createId: () => crypto.randomUUID(), now: () => new Date().toISOString(),
        authorize: (req, action) => authorizePublish(req, env, { projectId: articleSiteId, resource: PUBLISH_PATH }, action),
        record: ({ digest, actorId }) => recordContentPublished(env, articleSiteId, actorId, digest),
      });
      return await endpoint(request) ?? respond(404, { code: "not-found", message: "Not found" });
    }
    if (url.pathname === MCP_PATH) {
      // Composer's portable MCP core: the Streamable HTTP transport and the hosted read/propose profiles. Cookies are
      // never read here; the bearer token is verified again on every request, so each tool call sees current access.
      const handler = createStreamableHttpMcpHandler({
        allowedOrigins: config.allowedHosts.map(host => `http://${host}`),
        challenge: refused => bearerChallenge(env, MCP_PATH, refused.headers.has("authorization") ? "invalid_token" : undefined),
        async authenticate(req) {
          const resolved = await resolveBearer(req, env, { projectId: articleSiteId, scope: ["read", "propose"], resource: MCP_PATH });
          if (!resolved.ok || resolved.principal.kind !== "app") return null;
          const account = Object.hasOwn(config.members, resolved.principal.email) ? config.members[resolved.principal.email] : null;
          if (!account) return null;
          const scopes = resolved.principal.scopes.filter(scope => scope === "read" || scope === "propose");
          const fields = config.clientFields[resolved.principal.clientId];
          return { actorId: account, profile: scopes.includes("propose") ? "propose" : "read", scopes, clientLabel: resolved.principal.clientId, ...(fields ? { fields } : {}) };
        },
        instructions: "Read with composer_guide first. Proposals need human review in the site's authenticated editor; there is no approval or publication tool.",
        session: grant => createHostedMcpSession({
          grant,
          // Read-only for MCP: a `propose` grant writes proposals, never Content.
          serviceFor: source => createArticleServiceWith(storage, { definition, digest: sha256Hex, source, role: "propose" }),
          published: () => reader.published(),
          store: createD1ProposalStore(db, { owner: articleProposalOwner(config.siteId) }),
          owner: articleProposalOwner(config.siteId),
          reviewOrigin: config.reviewOrigin,
          // The editor applies under this same policy, so whatever MCP may propose a person can review and Apply.
          contentFields: articleContentAiFields,
        }),
      });
      return handler(request);
    }
    if (config.publicRead) return respondPublishedContent(reader, request);
    // A member's app with `read`, or an admin-issued read credential for a build machine.
    return withBearer(request, env, { projectId: articleSiteId, scope: "read", resource: CONTENT_API_PREFIX, readCredentials: true }, () => respondPublishedContent(reader, request));
  },
};
