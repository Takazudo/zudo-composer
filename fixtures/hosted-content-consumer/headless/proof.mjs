// Headless reference host proof on the local Worker runtime (workerd through Miniflare) and local D1:
// published Content read API, remote MCP over Streamable HTTP (transport rules, host-owned auth, read and propose
// profiles) and the journey read → propose → human review → Apply in the authenticated editor → publish → the
// read API serves the new content. Local only: no Cloudflare account, remote binding or deployment.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPublishedContentClient } from "zudo-composer/hosted-content";
import { articleRef } from "../article-cms/article-data.mjs";
import { buildArticleWorker } from "../article-cms/worker-host.mjs";
import { startD1Runtime } from "../d1-runtime.mjs";
import { HEADLESS_ROOT } from "./package.mjs";
import { readPackagedHeadlessWorker, startHeadlessHost } from "./host.mjs";

const digest = token => createHash("sha256").update(token).digest("hex");
const tokens = {
  read: "content-read-token-0001", mcpRead: "mcp-read-token-000000001", mcpPropose: "mcp-propose-token-0000001", mcpTitleOnly: "mcp-title-only-token-0001",
  expired: "mcp-expired-token-000001", otherSite: "mcp-other-site-token-001", editorAsMcp: "editor-session-token-0001",
};
const welcome = articleRef("welcome");
const identities = state => ({ draftRevision: state.draftRevision, baseline: state.baseline, definition: state.definition });

export async function runHeadlessProof({ directory } = {}) {
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), "headless-host-"));
  const evidence = { checks: [] };
  const check = (name, condition) => { assert.ok(condition, name); evidence.checks.push(name); };

  // One configuration: cloudflare.config.ts → Build Output → cf's own validation and the local runtime.
  const { script, name, compatibilityDate, databaseId, output } = await readPackagedHeadlessWorker();
  check("Build Output carries the cloudflare.config.ts Worker: name, compatibility date and one local D1 binding",
    name === "composer-headless-reference" && compatibilityDate === "2026-10-01" && databaseId === "composer-headless-reference" && output.version === "v1");
  // Dry run only: cf builds nothing, sends no API request and needs no credentials.
  const run = spawnSync("pnpm", ["exec", "cf", "deploy", "--prebuilt", "--dry-run"], { cwd: HEADLESS_ROOT, encoding: "utf8", env: { ...process.env, CI: "1" } });
  assert.equal(run.status, 0, `cf dry run failed:\n${run.stdout}${run.stderr}`);
  const dryRun = run.stdout + run.stderr;
  check("cf accepts the Build Output in a prebuilt dry run and lists only the D1 binding", /env\.DB \(composer-headless-reference\)\s+D1 Database/.test(dryRun) && dryRun.includes("--dry-run: exiting now."));
  const bare = await startD1Runtime({ persist: join(root, "config-only"), script, name, compatibilityDate, databaseId });
  try {
    const answers = await Promise.all(["/mcp", "/api/content/v1/site", "/api/state"].map(path => bare.fetch(`http://127.0.0.1${path}`, { method: path === "/mcp" ? "POST" : "GET" }).then(response => response.status)));
    check("the Worker built from cloudflare.config.ts alone refuses every route until the host supplies trusted settings", answers.every(status => status === 503));
  } finally { await bare.dispose(); }
  // buildArticleWorker caches per entry, so this is the same bundle Build Output carries.
  const { inputs } = await buildArticleWorker({ entry: "headless" });
  check("the headless Worker bundle uses the packaged portable MCP core and holds no node:, SQLite, filesystem, child process, hosted-content/node or private Composer module",
    inputs.some(input => input.includes("zudo-composer/server/hosted-content/mcp.mjs")) && !inputs.some(input => /node:|sqlite|child_process|hosted-content\/node|zudo-composer\/src\//.test(input)) && !/from\s*["']node:/.test(script));

  const future = new Date(Date.now() + 3_600_000).toISOString();
  const host = await startHeadlessHost({
    directory: join(root, "data"), ai: "off",
    // An editor bearer session exists only to show that an MCP token is not one, and the reverse.
    sessions: { [tokens.editorAsMcp]: { actorId: "article-editor", role: "write", siteId: "article-cms" } },
    headless: {
      publicRead: false,
      readTokens: { [digest(tokens.read)]: { siteId: "article-cms" } },
      mcpGrants: {
        [digest(tokens.mcpRead)]: { actorId: "article-editor", siteId: "article-cms", profile: "read", clientLabel: "proof reader", expiresAt: future },
        [digest(tokens.mcpPropose)]: { actorId: "article-editor", siteId: "article-cms", profile: "propose", clientLabel: "proof agent", expiresAt: null },
        // A grant may narrow the host's field policy, never widen it: `author` is outside the policy and stays out.
        [digest(tokens.mcpTitleOnly)]: { actorId: "article-editor", siteId: "article-cms", profile: "propose", clientLabel: "title only", expiresAt: null,
          fields: [{ providerId: "articles", modelId: "article", fieldIds: ["title", "author"] }] },
        [digest(tokens.expired)]: { actorId: "article-editor", siteId: "article-cms", profile: "propose", clientLabel: "expired", expiresAt: "2026-01-01T00:00:00.000Z" },
        [digest(tokens.otherSite)]: { actorId: "article-editor", siteId: "another-site", profile: "propose", clientLabel: "other", expiresAt: null },
      },
    },
  });
  try {
    const { url } = host;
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
    check("the read API refuses a request without a read credential", (await content("/site", { token: null })).status === 401);
    check("an MCP credential is not a read credential", (await content("/site", { token: tokens.mcpPropose })).status === 401);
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
    check("no credential is 401 with a Bearer challenge", unauthenticated.status === 401 && /^Bearer /.test(unauthenticated.headers.get("www-authenticate") ?? ""));
    check("expired and other-site grants are 401", (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.expired })).status === 401 &&
      (await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: tokens.otherSite })).status === 401);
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
