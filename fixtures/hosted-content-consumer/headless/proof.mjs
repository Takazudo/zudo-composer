/* global URLSearchParams */
// Headless reference host proof on the local Worker runtime (workerd through Miniflare) and local D1:
// published Content read API, remote MCP over Streamable HTTP (transport rules, read and propose profiles) behind
// hosted-teams OAuth (synthetic registered clients, consent subsets, refresh rotation, replay grace, reuse, grant and
// member revocation, admin-issued read credentials) and the journey read → propose → human review → Apply in the
// authenticated editor → publish → the read API serves the new content. Local only: no Cloudflare account, remote
// binding or deployment.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPublishedContentClient } from "zudo-composer/hosted-content";
import { createD1HostedStorage } from "zudo-composer/hosted-content/d1";
import { cliLogin, runCli } from "../composer-cli.mjs";
import { articleRef } from "../article-cms/article-data.mjs";
import { buildArticleWorker } from "../article-cms/worker-host.mjs";
import { startD1Runtime } from "../d1-runtime.mjs";
import { HEADLESS_ROOT } from "./package.mjs";
import { HEADLESS_CLIENTS, HEADLESS_FOUNDER, readPackagedHeadlessWorker, startHeadlessHost } from "./host.mjs";
import { connectApp, enrollMember, refreshApp, signIn, teamBrowser } from "./oauth-client.mjs";

const EDITOR = "editor@headless.test";
const client = id => HEADLESS_CLIENTS.find(item => item.id === id);
const tokens = { editorAsMcp: "editor-session-token-0001" };
const welcome = articleRef("welcome");
const identities = state => ({ draftRevision: state.draftRevision, baseline: state.baseline, definition: state.definition });

export async function runHeadlessProof({ directory } = {}) {
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), "headless-host-"));
  const evidence = { checks: [] };
  const check = (name, condition) => { assert.ok(condition, name); evidence.checks.push(name); };

  // One configuration: cloudflare.config.ts → Build Output → cf's own validation and the local runtime.
  const { script, name, compatibilityDate, databaseId, teamsDatabaseId, output } = await readPackagedHeadlessWorker();
  check("Build Output carries the cloudflare.config.ts Worker: name, compatibility date and two local D1 bindings (teams and Content)",
    name === "composer-headless-reference" && compatibilityDate === "2026-10-01" && databaseId === "composer-headless-reference" && teamsDatabaseId === "composer-headless-teams" && output.version === "v1");
  // Dry run only: cf builds nothing, sends no API request and needs no credentials.
  const run = spawnSync("pnpm", ["exec", "cf", "deploy", "--prebuilt", "--dry-run"], { cwd: HEADLESS_ROOT, encoding: "utf8", env: { ...process.env, CI: "1" } });
  assert.equal(run.status, 0, `cf dry run failed:\n${run.stdout}${run.stderr}`);
  const dryRun = run.stdout + run.stderr;
  check("cf accepts the Build Output in a prebuilt dry run and lists only the two D1 bindings", /env\.DB \(composer-headless-teams\)\s+D1 Database/.test(dryRun) &&
    /env\.CONTENT_DB \(composer-headless-reference\)\s+D1 Database/.test(dryRun) && dryRun.includes("--dry-run: exiting now."));
  const bare = await startD1Runtime({ persist: join(root, "config-only"), script, name, compatibilityDate, databaseId });
  try {
    const answers = await Promise.all(["/mcp", "/api/content/v1/site", "/api/state", "/.well-known/oauth-authorization-server", "/oauth/token"].map(path => bare.fetch(`http://127.0.0.1${path}`, { method: ["/mcp", "/oauth/token"].includes(path) ? "POST" : "GET" }).then(response => response.status)));
    check("the Worker built from cloudflare.config.ts alone refuses every route until the host supplies trusted settings", answers.every(status => status === 503));
  } finally { await bare.dispose(); }
  // buildArticleWorker caches per entry, so this is the same bundle Build Output carries.
  const { inputs } = await buildArticleWorker({ entry: "headless" });
  check("the headless Worker bundle uses the packaged portable MCP core and holds no node:, SQLite, filesystem, child process, hosted-content/node or private Composer module",
    inputs.some(input => input.includes("zudo-composer/server/hosted-content/mcp.mjs")) && !inputs.some(input => /node:|sqlite|child_process|hosted-content\/node|zudo-composer\/src\//.test(input)) && !/from\s*["']node:/.test(script));

  const host = await startHeadlessHost({
    directory: join(root, "data"), ai: "off",
    // An editor bearer session exists only to show that an MCP token is not one, and the reverse.
    sessions: { [tokens.editorAsMcp]: { actorId: "article-editor", role: "write", siteId: "article-cms" } },
    headless: {
      publicRead: false,
      // Team members and the Article accounts their MCP proposals are reviewed under (the editor keeps its fixture session).
      members: { [EDITOR]: "article-editor", [HEADLESS_FOUNDER]: "second-editor" },
      // A client's grants may narrow the host's field policy, never widen it: `author` is outside the policy and stays out.
      clientFields: { "title-only-agent": [{ providerId: "articles", modelId: "article", fieldIds: ["title", "author"] }] },
    },
  });
  try {
    const { url, mail } = host;
    const teamsDb = await host.database("DB");

    // Hosted teams: bootstrap admin, an invited member, OAuth connections and an admin-issued read credential.
    check("the teams database is migrated and ready for its bootstrap enrollment", (await fetch(`${url}/ready`)).status === 204);
    const founder = await signIn(teamBrowser(url), mail, HEADLESS_FOUNDER);
    const editorBrowser = await enrollMember(url, mail, founder, EDITOR);
    const editorId = (await (await editorBrowser.request("/auth/me")).json()).userId;
    check("the founder administers the Article project and the invited editor is a member", (await founder.request("/team/invite", { method: "POST", form: { email: EDITOR } })).status === 409 && /^[a-f0-9]{32}$/.test(editorId));
    // A signed-out browser opens the authorization URL: sign-in page → email code → verify → back to consent, following each 303 by hand.
    const authorizeQuery = new URLSearchParams({ response_type: "code", client_id: "proof-agent", redirect_uri: client("proof-agent").redirect, scope: "read propose",
      resource: `${url}/mcp`, state: randomBytes(16).toString("base64url"), code_challenge: createHash("sha256").update(randomBytes(48).toString("base64url")).digest("base64url"), code_challenge_method: "S256" });
    const authorizePath = `/oauth/authorize?${authorizeQuery}`;
    const signedOut = teamBrowser(url);
    const toSignIn = await signedOut.request(authorizePath);
    const signInUrl = toSignIn.headers.get("location") ?? "";
    const signInPage = await signedOut.request(signInUrl);
    const signInHtml = await signInPage.text();
    const hiddenBack = html => [...html.matchAll(/name="back" value="([^"]*)"/g)].map(match => match[1].replaceAll("&amp;", "&"));
    check("a signed-out authorization request is sent to a served sign-in page that carries the authorization URL in both forms, without script or inline style",
      toSignIn.status === 303 && signInUrl === `/auth/signin?back=${encodeURIComponent(authorizePath)}` && signInPage.status === 200 &&
      /^text\/html/.test(signInPage.headers.get("content-type") ?? "") && /^default-src 'none';.*form-action 'self'$/.test(signInPage.headers.get("content-security-policy") ?? "") &&
      !/<script|style=/.test(signInHtml) && /action="\/auth\/code"/.test(signInHtml) && /action="\/auth\/verify"/.test(signInHtml) &&
      hiddenBack(signInHtml).length === 2 && hiddenBack(signInHtml).every(back => back === authorizePath));
    const codeSent = await signedOut.request("/auth/code", { method: "POST", form: { email: EDITOR, back: hiddenBack(signInHtml)[0] } });
    const sentPage = await signedOut.request(codeSent.headers.get("location") ?? "/");
    const sentHtml = await sentPage.text();
    check("requesting a code returns to the sign-in page with the same return path", codeSent.status === 303 && sentPage.status === 200 && sentHtml.includes('role="status"') && hiddenBack(sentHtml).every(back => back === authorizePath));
    const verified = await signedOut.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(EDITOR), back: hiddenBack(sentHtml)[1] } });
    const backToConsent = await signedOut.request(verified.headers.get("location") ?? "/");
    const consentHtml = await backToConsent.text();
    check("verifying the code signs the browser in and returns it to the authorization request's consent page",
      verified.status === 303 && verified.headers.get("location") === authorizePath && signedOut.cookie !== "" && backToConsent.status === 200 &&
      consentHtml.includes('value="read"') && consentHtml.includes('value="propose"') && consentHtml.includes('name="decision"'));
    const hostile = await signedOut.request(`/auth/signin?back=${encodeURIComponent("//evil.test/x")}`);
    check("the sign-in page never carries an off-site return path", hiddenBack(await hostile.text()).every(back => back === "/account/connections"));
    const issued = await founder.request("/team/read-credentials", { method: "POST", form: { label: "Static build" } });
    const readCredential = (await issued.json()).token;
    check("an admin issues a read credential for a build machine, shown once", issued.status === 201 && /^zcb_/.test(readCredential) &&
      (await editorBrowser.request("/team/read-credentials", { method: "POST", form: { label: "Not an admin" } })).status === 403);
    tokens.read = readCredential;
    const subset = await connectApp(url, editorBrowser, client("proof-agent"), { scopes: ["read"] });
    check("the consent page offers the client's scopes with nothing preselected; a member grants a subset", subset.scope === "read" &&
      subset.consentHtml.includes('value="propose"') && !/checked|<script/.test(subset.consentHtml));
    tokens.subset = subset.access_token;
    const listWith = async token => (await (await fetch(`${url}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()).result.tools.map(item => item.name);
    check("a read-only subset grant lists no proposal tool", (await listWith(tokens.subset)).every(name => !name.startsWith("composer_proposal_")));
    const agent = await connectApp(url, editorBrowser, client("proof-agent"), { scopes: ["read", "propose"] });
    tokens.mcpPropose = agent.access_token;
    const reader = await connectApp(url, editorBrowser, client("proof-reader"), { scopes: ["read"] });
    tokens.mcpRead = reader.access_token;
    tokens.mcpTitleOnly = (await connectApp(url, editorBrowser, client("title-only-agent"), { scopes: ["read", "propose"] })).access_token;
    const contentReader = await connectApp(url, editorBrowser, client("content-reader"), { scopes: ["read"], resource: "/api/content/v1" });
    tokens.contentApp = contentReader.access_token;
    tokens.expired = (await connectApp(url, founder, client("title-only-agent"), { scopes: ["read"] })).access_token;
    // Test clock: expire the founder's access token instead of waiting fifteen minutes.
    await teamsDb.prepare("UPDATE team_oauth_tokens SET expires=0 WHERE kind='access' AND grant_id IN (SELECT id FROM team_oauth_grants WHERE user_id<>?)").bind(editorId).run();
    const content = (path, { token = tokens.read, headers = {} } = {}) => fetch(`${url}/api/content/v1${path}`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
    const contentJson = async path => { const response = await content(path); assert.equal(response.status, 200, path); return response.json(); };
    let rpcId = 0;
    const mcpRaw = (body, { token = tokens.mcpPropose, headers = {}, method = "POST" } = {}) => fetch(`${url}/mcp`, { method,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined });
    const rpc = async (method, params, options) => {
      const response = await mcpRaw({ jsonrpc: "2.0", id: ++rpcId, method, params }, options);
      assert.equal(response.status, 200, `${method} HTTP status`);
      assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
      return response.json();
    };
    const tool = async (name, args = {}, options) => {
      const reply = await rpc("tools/call", { name, arguments: args }, options);
      assert.ok(reply.result, `${name}: ${JSON.stringify(reply.error)}`);
      return reply.result.structuredContent;
    };
    const editor = async (path, body, token) => {
      const response = await fetch(`${url}${path}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };

    // Published Content read API.
    const anonymousRead = await content("/site", { token: null });
    check("the read API refuses a request without a credential: 401 with its resource_metadata challenge", anonymousRead.status === 401 &&
      anonymousRead.headers.get("www-authenticate") === `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/api/content/v1"`);
    check("a token issued for the MCP resource is not a read API credential", (await content("/site", { token: tokens.mcpPropose })).status === 401);
    check("a member's app connected to the read API with `read` reads it", (await content("/site", { token: tokens.contentApp })).status === 200);
    const site = await contentJson("/site");
    check("the site read returns the activated baseline and the projected routes", site.siteId === "article-cms" && site.baseline.gitSha === "0".repeat(40) &&
      site.routes[0].path === "/journal/" && site.renderData.kind === "article-site-v1" && site.renderData.articles.length === 2);
    const etag = (await content("/site")).headers.get("etag");
    check("an unchanged baseline answers 304 to its ETag", !!etag && (await content("/site", { headers: { "if-none-match": etag } })).status === 304);
    check("models and Entries come from the published baseline", (await contentJson("/models")).items.some(item => item.modelId === "article") &&
      (await contentJson("/entries?providerId=articles&modelId=article")).items.length === 2 &&
      (await contentJson("/entries/articles/article/welcome")).values.title === "Welcome to the journal");
    check("an unknown Entry is 404 and a malformed query is 400", (await content("/entries/articles/article/missing")).status === 404 && (await content("/entries?providerId=articles")).status === 400);
    check("the fixture policy approves no assets", (await contentJson("/assets")).items.length === 0);
    // A static build pins the baseline it starts from; the client refuses any later answer from another baseline.
    const buildClient = createPublishedContentClient({ baseUrl: url, headers: { authorization: `Bearer ${tokens.read}` } });
    const buildSite = await buildClient.site();
    check("the build client pins the activated baseline and approved-asset identity", buildSite.baseline.gitSha === "0".repeat(40) &&
      buildClient.pinned()?.assetsDigest === buildSite.assetsDigest && (await buildClient.entries("articles", "article")).items.length === 2);

    // Transport rules.
    check("GET /mcp offers no stream (405)", (await mcpRaw(undefined, { method: "GET" })).status === 405);
    const unauthenticated = await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: null });
    check("no credential is 401 with the RFC 9728 resource_metadata challenge", unauthenticated.status === 401 &&
      unauthenticated.headers.get("www-authenticate") === `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/mcp"`);
    const expired = await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.expired });
    check("an expired access token and a token for another resource are 401 invalid_token", expired.status === 401 && /error="invalid_token"/.test(expired.headers.get("www-authenticate") ?? "") &&
      (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.contentApp })).status === 401);
    check("a read credential is not an MCP credential", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.read })).status === 401);
    check("a new consent replaces the member's earlier connection of the same client", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.subset })).status === 401);
    check("a session cookie is not an MCP credential", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: null, headers: { cookie: editorBrowser.cookie } })).status === 401);
    check("an editor session token is not an MCP credential", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.editorAsMcp })).status === 401);
    check("a foreign Origin is refused (403)", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { origin: "http://evil.example" } })).status === 403);
    check("an unsupported protocol version is 400", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { "mcp-protocol-version": "1999-01-01" } })).status === 400);
    check("a missing Accept media type is 406", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { accept: "application/json" } })).status === 406);
    check("a batch is refused", (await mcpRaw([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status === 400);
    check("malformed JSON is a parse error", (await (await mcpRaw("{")).json()).error.code === -32700);
    check("a notification is accepted with 202 and no body", (await mcpRaw({ jsonrpc: "2.0", method: "notifications/initialized" })).status === 202);

    // Initialization and discovery.
    const init = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "headless-proof", version: "1" } }, { headers: { "mcp-protocol-version": "2025-03-26" } });
    check("initialize negotiates the requested version and offers tools only", init.result.protocolVersion === "2025-11-25" && init.result.capabilities.tools && !init.result.capabilities.resources);
    const readTools = (await rpc("tools/list", {}, { token: tokens.mcpRead })).result.tools.map(item => item.name);
    const proposeTools = (await rpc("tools/list", {})).result.tools.map(item => item.name);
    check("the read profile lists read tools only", readTools.length === 5 && !readTools.some(name => name.startsWith("composer_proposal_")));
    check("the propose profile adds proposal tools and nothing that approves or publishes", proposeTools.length === 7 && proposeTools.includes("composer_proposal_create") &&
      !proposeTools.some(name => /apply|accept|approve|publish|delete/.test(name)));
    check("an unknown method is -32601", (await rpc("resources/list", {})).error.code === -32601);

    // Journey: read.
    const guide = await tool("composer_guide");
    check("composer_guide reports access, identities and human review", guide.ok && guide.data.access === "propose" && guide.data.reviewPolicy === "human" && guide.data.published.baseline.gitSha === "0".repeat(40));
    const models = await tool("composer_models_list");
    const articleModel = models.data.items.find(item => item.model.modelId === "article");
    check("composer_models_list marks the host policy's text fields as proposable, not the byline", articleModel.fields.filter(field => field.proposable).map(field => field.key).join() === "title,summary,body");
    check("composer_guide lists the field policy and the proposable kinds", JSON.stringify(guide.data.limits.proposableFields) === JSON.stringify([{ providerId: "articles", modelId: "article", fieldIds: ["title", "summary", "body"] }]) &&
      guide.data.limits.proposableKinds.join() === "text,long-text,markdown");
    const narrowed = (await tool("composer_models_list", {}, { token: tokens.mcpTitleOnly })).data.items.find(item => item.model.modelId === "article");
    check("a grant's own field list narrows the policy and cannot add a field", narrowed.fields.filter(field => field.proposable).map(field => field.key).join() === "title");
    check("a read grant has no proposable fields", (await tool("composer_guide", {}, { token: tokens.mcpRead })).data.limits.proposableFields.length === 0);
    const listed = await tool("composer_entries_list", { model: { providerId: "articles", modelId: "article" }, perspective: "published" });
    check("composer_entries_list reads published Entries", listed.ok && listed.data.items.length === 2);
    const routes = await tool("composer_routes_list", {}, { token: tokens.mcpRead });
    check("composer_routes_list returns the same projection as the read API", routes.ok && JSON.stringify(routes.data.renderData) === JSON.stringify(site.renderData));
    const before = await tool("composer_entry_get", { entry: welcome });
    check("composer_entry_get returns values and an opaque precondition", before.ok && typeof before.data.expected === "string" && before.data.values.title === "Welcome to the journal");

    // Journey: refusals before a proposal.
    const proposal = { entry: welcome, expected: before.data.expected, values: { title: "Welcome to our journal", summary: "Why we write here, and how often.", body: "We publish short notes about our work, every week." }, summary: "Warmer title, a clearer summary and a cadence line" };
    check("a read grant cannot propose", (await tool("composer_proposal_create", proposal, { token: tokens.mcpRead })).error.code === "access_denied");
    check("a text field outside the host policy is refused", (await tool("composer_proposal_create", { ...proposal, values: { author: "An agent" } })).error.code === "forbidden_field");
    check("a field outside the grant's narrowed policy is refused", (await tool("composer_proposal_create", { ...proposal, values: { summary: "x" } }, { token: tokens.mcpTitleOnly })).error.code === "forbidden_field");
    const front = await tool("composer_entry_get", { entry: { providerId: "articles", modelId: "front-page", recordId: "front" } });
    check("a reference field is never proposable over MCP", (await tool("composer_proposal_create", { entry: { providerId: "articles", modelId: "front-page", recordId: "front" },
      expected: front.data.expected, values: { articles: "welcome" }, summary: "Reorder" })).error.code === "forbidden_field");
    check("a stale precondition is refused", (await tool("composer_proposal_create", { ...proposal, expected: "stale" })).error.code === "stale_source");
    check("an input outside the schema is refused", (await tool("composer_proposal_create", { ...proposal, actor: "someone" })).error.code === "validation");

    // Journey: propose. Nothing is written to Content.
    const created = await tool("composer_proposal_create", proposal);
    check("a proposal is recorded open with a review link and no Content change", created.ok && created.data.state === "open" &&
      created.data.reviewUrl.startsWith(`${url}/?review=`) && (await tool("composer_entry_get", { entry: welcome })).data.expected === before.data.expected);
    const proposalId = created.data.proposal.id;

    // Journey: review and Apply happen only in the authenticated editor, under the person's own session.
    check("an MCP credential cannot use the editing API", (await editor("/api/state", undefined, tokens.mcpPropose)).status === 401);
    const candidate = await editor(`/api/ai/candidate?id=${encodeURIComponent(proposalId)}`);
    check("the editor renders the exact candidate with the site renderer", candidate.status === 200 && candidate.body.proposalId === proposalId &&
      candidate.body.renderData.articles.find(article => article.id === "welcome").title === proposal.values.title && candidate.body.stale === false);
    const unrendered = await editor("/api/ai", { operation: "content-ai-apply", payload: { proposalId } });
    check("Apply without a completed render is refused", unrendered.body.ok === false);
    const applied = await editor("/api/ai", { operation: "content-ai-apply", payload: { proposalId, renderedCandidate: candidate.body.identity } });
    check("the editor applies the reviewed proposal", applied.body.ok === true && applied.body.value.recovered === false);
    const after = await tool("composer_proposal_get", { proposalId });
    const appliedValues = (await tool("composer_entry_get", { entry: welcome })).data.values;
    check("MCP sees the proposal applied and every proposed field changed", after.data.state === "applied" &&
      appliedValues.title === proposal.values.title && appliedValues.summary === proposal.values.summary && appliedValues.body === proposal.values.body);
    check("the published read API is unchanged until a human publishes", (await contentJson("/entries/articles/article/welcome")).values.title === "Welcome to the journal");

    // Journey: publish in the editor, then the read API serves the new baseline.
    const state = (await editor("/api/state")).body;
    const snapshot = (await editor("/api/execute", { kind: "capture-snapshot", operationKey: "headless-capture-a", expected: identities(state) })).body.snapshot;
    await editor("/api/execute", { kind: "begin-publication", operationKey: "headless-submit-a", expected: identities(state), snapshotId: snapshot.id });
    await host.settled();
    const republished = await contentJson("/site");
    check("after publication the read API serves the new baseline with a new ETag", republished.baseline.gitSha !== "0".repeat(40) &&
      republished.renderData.articles.find(article => article.id === "welcome").title === proposal.values.title && (await content("/site")).headers.get("etag") !== etag);
    let mixed = null;
    try { await buildClient.site(); } catch (error) { mixed = error; }
    check("a build pinned to the old baseline refuses the new one", mixed?.code === "baseline-conflict");
    const stale = await tool("composer_proposal_create", { ...proposal, values: { title: "Another title" } });
    check("a proposal quoting the pre-Apply precondition is stale", stale.error?.code === "stale_source");

    // OAuth lifecycle: refresh rotation, replay grace, reuse revocation, Connected apps and member revocation.
    const rotated = await refreshApp(url, client("proof-reader"), reader.refresh_token);
    check("refresh rotates the reader's access and refresh tokens", rotated.status === 200 && rotated.body.refresh_token !== reader.refresh_token && rotated.body.scope === "read");
    const replayed = await refreshApp(url, client("proof-reader"), reader.refresh_token);
    check("replaying the old refresh token within a minute returns the same successor pair", replayed.body.access_token === rotated.body.access_token && replayed.body.refresh_token === rotated.body.refresh_token);
    check("the successor access token reads over MCP", (await tool("composer_guide", {}, { token: rotated.body.access_token })).ok === true);
    // Test clock: move the rotation outside the one-minute grace window.
    await teamsDb.prepare("UPDATE team_oauth_tokens SET rotated=rotated-61 WHERE rotated IS NOT NULL").run();
    const reused = await refreshApp(url, client("proof-reader"), reader.refresh_token);
    check("reusing an old refresh token later revokes the connection", reused.status === 400 && reused.body.error === "invalid_grant" &&
      (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: rotated.body.access_token })).status === 401 &&
      (await refreshApp(url, client("proof-reader"), rotated.body.refresh_token)).status === 400);
    const connections = await editorBrowser.request("/account/connections");
    const listing = await connections.text();
    const agentGrant = new RegExp(`proof-agent</strong>[\\s\\S]*?name="grant" value="([a-f0-9]{32})"`).exec(listing)?.[1];
    check("Connected apps lists the member's live connections with last use and expiry", connections.status === 200 && !!agentGrant && listing.includes("title-only-agent") && !listing.includes("proof-reader") && /Expires \d{4}-/.test(listing));
    check("revoking a connection in Connected apps stops its token at once", (await editorBrowser.request("/account/connections", { method: "POST", form: { grant: agentGrant } })).status === 303 &&
      (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.mcpPropose })).status === 401);
    const revoked = await fetch(`${url}/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: "not-a-token", client_id: "proof-agent" }) });
    check("the RFC 7009 revocation endpoint answers 200 for an unknown token", revoked.status === 200);
    check("before member revocation the editor's other apps still work", (await tool("composer_guide", {}, { token: tokens.mcpTitleOnly })).ok === true && (await content("/site", { token: tokens.contentApp })).status === 200);
    check("the admin revokes the editor's membership", (await founder.request("/team/role", { method: "POST", form: { user: editorId, role: "revoked" } })).status === 303);
    check("after member revocation every app token of the editor is refused, over MCP and on the read API",
      (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.mcpTitleOnly })).status === 401 && (await content("/site", { token: tokens.contentApp })).status === 401);
    check("the project-owned read credential keeps working for the build machine", (await content("/site")).status === 200);
    const credentialId = (await teamsDb.prepare("SELECT id FROM team_read_credentials").first()).id;
    check("revoking the read credential stops it at once", (await founder.request("/team/read-credentials/revoke", { method: "POST", form: { id: credentialId } })).status === 303 && (await content("/site")).status === 401);
    // Remote reviewed publish through the reference Worker's /api/publish: the admin signs the installed CLI in and
    // publishes a reviewed plan from a workspace copy of the published content; the revoked editor cannot.
    // Credentials must live outside every Git work tree; the proof directory may sit inside the repository checkout.
    const home = await mkdtemp(join(tmpdir(), "headless-cli-home-"));
    const cliEnv = { XDG_CONFIG_HOME: home, HOME: home };
    const login = await cliLogin({ origin: url, browser: founder, env: cliEnv, scopes: ["publish"] });
    check("the admin signs `zudo-composer hosted login` in through the loopback callback for the publish resource", login.code === 0 && login.callbackStatus === 200 &&
      login.authorize.searchParams.get("resource") === `${url}/api/publish` && /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(login.authorize.searchParams.get("redirect_uri") ?? ""));
    const head = await createD1HostedStorage(await host.database("CONTENT_DB")).readHead();
    const workspace = structuredClone(head.baselineProviders);
    const welcomeEntry = workspace.flatMap(provider => provider.entries).find(entry => entry.id === "welcome");
    welcomeEntry.values.title = "Published from a Composer workspace";
    await writeFile(join(root, "publish-source.json"), JSON.stringify({ origin: { kind: "native-workspace", id: "headless-proof", captureDigest: "capture" }, gitSha: "2".repeat(40), definition: head.state.definition, providers: workspace }));
    const planned = await runCli(["hosted", "plan", "--remote", url, "--source", join(root, "publish-source.json"), "--output", join(root, "publish-plan.json")], { env: cliEnv });
    const reviewedPlan = JSON.parse(await readFile(join(root, "publish-plan.json"), "utf8")).plan;
    check("hosted plan reviews one changed Entry against the Worker's own head", planned.code === 0 && reviewedPlan.counts.changed === 1 && reviewedPlan.target.headVersion === head.version);
    const founderId = (await (await founder.request("/auth/me")).json()).userId;
    const remotePublish = await runCli(["hosted", "publish", "--remote", url, "--plan", join(root, "publish-plan.json"), "--approve", reviewedPlan.digest], { env: cliEnv });
    const publishReceipt = JSON.parse(remotePublish.stdout).receipt;
    const publishedHead = await createD1HostedStorage(await host.database("CONTENT_DB")).readHead();
    check("hosted publish applies the reviewed digest as the admin, the store's published baseline holds it and the audit names the publisher",
      remotePublish.code === 0 && publishReceipt.status === "applied" && publishReceipt.publishedBy === founderId && publishedHead.state.baseline.gitSha === "2".repeat(40) &&
      publishedHead.baselineProviders.flatMap(provider => provider.entries).find(entry => entry.id === "welcome").values.title === "Published from a Composer workspace" &&
      JSON.stringify((await teamsDb.prepare("SELECT actor, subject FROM team_audit WHERE event='content-published'").all()).results) === JSON.stringify([{ actor: founderId, subject: reviewedPlan.digest }]));
    const stored = JSON.parse(await readFile(join(home, "zudo-composer/hosted-credentials.json"), "utf8")).credentials[url];
    check("the CLI never prints its tokens", ![login.stdout, login.stderr, planned.stdout, planned.stderr, remotePublish.stdout, remotePublish.stderr].some(text => text.includes(stored.accessToken) || text.includes(stored.refreshToken) || /zca_|zcr_/.test(text)));
    const audit = (await teamsDb.prepare("SELECT event FROM team_audit ORDER BY id").all()).results.map(row => row.event);
    check("hosted teams audits client grants, token and read-credential revocations, refresh reuse and member app revocation",
      ["client-grant", "token-revoked", "refresh-reuse-revoked", "app-grants-revoked", "read-credential-issued", "read-credential-revoked"].every(event => audit.includes(event)));
  } finally {
    await host.close();
  }
  evidence.workerInputs = inputs.filter(input => !input.startsWith("article-ui:")).map(input => input.replace(/^.*node_modules\//, "node_modules/"));
  await writeFile(join(root, "headless-proof-report.json"), JSON.stringify(evidence, null, 2) + "\n");
  return evidence;
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const evidence = await runHeadlessProof({ directory: process.argv[2] });
  console.log(`headless host proof: ${evidence.checks.length} checks passed`);
}
