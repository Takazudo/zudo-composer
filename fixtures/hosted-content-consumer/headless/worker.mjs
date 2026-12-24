/* global Response */
// Headless reference Worker: the Article CMS Worker (restricted editing API + authenticated editor) plus the
// published Content read API and a remote MCP endpoint, all on one local D1 database. Runtime code: public portable
// Composer entries and runtime-neutral host modules only. No node:*, SQLite, filesystem or private Composer module.
//
// Authentication is host-owned. This fixture resolves credentials from a trusted binding (`HEADLESS_HOST`) that
// stores only SHA-256 digests of bearer tokens; a production host replaces `authenticateMcp` / `authorizeRead` with
// its own identity provider (for example Cloudflare Access or OAuth) and keeps the rest unchanged.
import articleWorker from "../article-cms/worker.mjs";
import { articleAccounts, articleContentAiFields, articleDefinitionInput, articleProposalOwner, articleRoute, articleSiteId, createArticleServiceWith } from "../article-cms/article-core.mjs";
import { sha256Hex } from "../article-cms/d1-article.mjs";
import { projectArticles } from "../article-cms/render.mjs";
import { createD1HostedStorage, createD1ProposalStore } from "../d1-storage.mjs";
import { CONTENT_API_PREFIX, createContentReadApi } from "./content-api.mjs";
import { createHostedMcpSession, createStreamableHttpMcpHandler } from "zudo-composer/hosted-content/mcp";

const respond = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body),
  { status, headers: { ...(body === null ? {} : { "content-type": "application/json; charset=utf-8" }), "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
const DIGEST = /^[a-f0-9]{64}$/;
const MCP_PATH = "/mcp";
let definition;

/** The trusted headless configuration. A missing or malformed binding refuses the headless routes. */
function readHeadlessConfig(env) {
  const config = env.HEADLESS_HOST;
  const article = env.ARTICLE_HOST;
  if (!config || !article || article.sessionMode !== "local-fixture" || config.siteId !== articleSiteId || article.siteId !== articleSiteId) return null;
  const grants = Object.entries(config.mcpGrants ?? {});
  const validFields = fields => fields === undefined || (Array.isArray(fields) && fields.every(item => item && typeof item.providerId === "string" &&
    typeof item.modelId === "string" && Array.isArray(item.fieldIds) && item.fieldIds.every(id => typeof id === "string")));
  const validGrant = ([digest, grant]) => DIGEST.test(digest) && grant && Object.hasOwn(articleAccounts, grant.actorId) && ["read", "propose"].includes(grant.profile) &&
    typeof grant.siteId === "string" && (grant.expiresAt === null || typeof grant.expiresAt === "string") && validFields(grant.fields);
  if (!grants.every(validGrant) || !Object.keys(config.readTokens ?? {}).every(digest => DIGEST.test(digest)) || typeof config.publicRead !== "boolean") return null;
  return { ...config, allowedHosts: article.allowedHosts };
}

const bearer = request => /^Bearer ([A-Za-z0-9_-]{16,128})$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;

/** Host-owned MCP authentication: an exact, unexpired grant for this site, or nothing. */
async function authenticateMcp(request, config) {
  const token = bearer(request);
  if (!token) return null;
  const digest = await sha256Hex(token);
  const grant = Object.hasOwn(config.mcpGrants, digest) ? config.mcpGrants[digest] : null;
  if (!grant || grant.siteId !== config.siteId || (grant.expiresAt !== null && Date.parse(grant.expiresAt) <= Date.now())) return null;
  return { ...grant, grantId: digest.slice(0, 16) };
}

/** Host-owned read authorization for the published Content API. */
async function authorizeRead(request, config) {
  if (config.publicRead) return true;
  const token = bearer(request);
  if (!token) return false;
  const entry = config.readTokens[await sha256Hex(token)];
  return !!entry && entry.siteId === config.siteId;
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const headless = url.pathname === MCP_PATH || url.pathname.startsWith(`${CONTENT_API_PREFIX}/`) || url.pathname === CONTENT_API_PREFIX;
    // Everything else is the Article CMS Worker unchanged: its editor, editing API and its own session rules.
    if (!headless) return articleWorker.fetch(request, env, context);
    const config = readHeadlessConfig(env);
    if (!config) return respond(503, { code: "configuration-required", message: "This Worker has no trusted headless configuration." });
    if (!config.allowedHosts.includes(url.host)) return respond(421, { code: "invalid-request", message: "Unexpected Host" });
    definition ??= await sha256Hex(articleDefinitionInput());
    const db = env.DB;
    const storage = createD1HostedStorage(db);
    const reader = createContentReadApi({ siteId: config.siteId, head: () => storage.readHead(), project: projectArticles,
      routes: renderData => [{ routeId: articleRoute, path: `/${articleRoute}/`, entries: renderData.articles.map(article => article.id) }] });

    if (url.pathname === MCP_PATH) {
      // Composer's portable MCP core: the Streamable HTTP transport and the hosted read/propose profiles.
      const handler = createStreamableHttpMcpHandler({
        allowedOrigins: config.allowedHosts.map(host => `http://${host}`),
        authenticate: req => authenticateMcp(req, config),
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
    if (!await authorizeRead(request, config)) return respond(401, { code: "unauthorized", message: "A read credential is required" }, { "www-authenticate": 'Bearer realm="composer-content"' });
    const result = await reader.handle({ method: request.method, path: url.pathname, searchParams: url.searchParams, ifNoneMatch: request.headers.get("if-none-match") });
    // Published content is cacheable by the build; the ETag changes with every activated baseline.
    const cache = { "cache-control": "private, max-age=0, must-revalidate", ...(result.etag ? { etag: result.etag } : {}) };
    return new Response(result.body === null || request.method === "HEAD" ? null : JSON.stringify(result.body),
      { status: result.status, headers: { ...(result.body === null ? {} : { "content-type": "application/json; charset=utf-8" }), "x-content-type-options": "nosniff", ...cache } });
  },
};
