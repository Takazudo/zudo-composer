/* global Response */
// The hosted authoring server on local workerd with its own D1 database, an R2 bucket and a second D1 database holding
// the hosted Content store it publishes to. Proves: seed once (a restart never reseeds), per-domain compare-and-swap over
// HTTP, the app's own providers (Save draft through the editorial boundary), the host's value rules and publish refusals told
// to the editor, content-addressed uploads served without running, preview from the current records, a reviewed publish into
// the hosted store, and host-owned sign-in. Only the loopback origin is used; nothing leaves the machine.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { WORKSPACE_CONTENT_PROVIDER_ID, AUTHORING_LEDGER_SCHEMA } from "zudo-composer/hosted-authoring/server";

const WORKER = `
import { WORKSPACE_CONTENT_PROVIDER_ID, createHostedAuthoringMcpHandler, createD1HostedAuthoringStore, existingAuthoringWorkspace, createD1AuthoringLedger, createHostedAuthoringServer, contentRecordsFromHostedProvider, hostedProviderFromContentRecords } from "zudo-composer/hosted-authoring/server";
import { HostedContentError } from "zudo-composer/hosted-content";
import { createD1HostedStorage, initializeD1Database } from "zudo-composer/hosted-content/d1";
import { createHostedContentConformanceSeed } from "zudo-composer/hosted-content/testing";
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const digest = async value => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
let seeds = 0;
const validateContentField = ({ field, value }) => field.key === "title" && value === "TODO" ? [{ code: "todo", message: "Write the title." }] : [];
export default { async fetch(request, env) {
  const storage = createD1HostedStorage(env.CONTENT_DB);
  async function readPublished() {
    const { version, baselineProviders: [provider] } = await storage.readHead();
    // Translate the fixture's model targets and entry references without seeding or writing either store.
    const { models, entries } = JSON.parse(JSON.stringify(provider, (key, value) =>
      key === "providerId" && value === provider.providerId ? WORKSPACE_CONTENT_PROVIDER_ID : value));
    return { models, entries, release: version, active: true, integration: "cms-only" };
  }
  if (new URL(request.url).pathname === "/mcp/authoring") {
    const issuer = "http://127.0.0.1";
    const target = { issuer, resource: issuer + "/mcp/authoring", projectId: "proof", workspaceId: "proof-workspace", environment: "fixture" };
    const workspace = existingAuthoringWorkspace(createD1HostedAuthoringStore(env.AUTHORING_DB, { domains: ["content"] }), target.workspaceId);
    const scopes = ["mcp:read", "mcp:edit"];
    return createHostedAuthoringMcpHandler({
      target, allowedOrigins: [], workspace, ledger: createD1AuthoringLedger(env.LEDGER), validateContentField, published: readPublished,
      async resolve(req) {
        return req.headers.get("authorization") === "Bearer synthetic" ?
          { ...target, userId: "editor", role: "member", kind: "app", grantId: "fixture", clientId: "public", scopes } : null;
      },
      async policy() { return { scopes, revision: "1", model: () => true, entry: () => true, field: () => true, path: () => false }; },
    })(request);
  }
  await initializeD1Database(env.CONTENT_DB, createHostedContentConformanceSeed()).catch(error => { if (!/already|current/i.test(String(error?.message))) throw error; });
  const published = async () => (await storage.readHead()).baselineProviders[0];
  const server = createHostedAuthoringServer({
    db: env.AUTHORING_DB, bucket: env.ASSETS, basePath: "/projects/proof/api/authoring",
    providers: { workspaceId: "proof-workspace", readPublished, validateContentField },
    async seed() { seeds++; return { content: await contentRecordsFromHostedProvider(await published()) }; },
    async authorize(request, action) {
      const actor = request.headers.get("x-proof-actor");
      if (!actor) return new Response("Sign in", { status: 401 });
      if (action === "publish" && actor !== "admin") return new Response("Admins publish", { status: 403 });
      return { actorId: actor };
    },
    async pages({ pathname, entries, read }) {
      const records = await read("content");
      const lesson = entries.find(({ record }) => record.id === "lesson-entry")?.record ?? JSON.parse(records.find(record => record.id === "entry-lesson-entry").json);
      return "<h1>" + lesson.values.title + "</h1><p>" + pathname + "</p>";
    },
    publish: {
      storage, digest, createId: () => crypto.randomUUID(), now: () => new Date().toISOString(),
      validate(providers) {
        if (providers[0].entries.some(entry => entry.values.title === "Members only")) throw new HostedContentError("invalid-value", "Lesson “Members only” · Title: Visitors would see this.");
      },
      async source(read) {
        const head = await storage.readHead();
        return { origin: { kind: "hosted-authoring", id: "proof", captureDigest: "-" }, gitSha: "2".repeat(40), definition: head.state.definition, basedOn: head.state.baseline,
          providers: [await hostedProviderFromContentRecords(await read("content"), head.baselineProviders[0].providerId)] };
      },
    },
  });
  if (new URL(request.url).pathname === "/proof/seeds") return Response.json({ seeds });
  return (await server.handle(request)) ?? (await server.serveAsset(request)) ?? new Response("Not here", { status: 404 });
} };
`;

const directory = resolve(process.argv[2] ?? await mkdtemp(join(tmpdir(), "hosted-authoring-proof-")));
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
const bundled = await build({ stdin: { contents: WORKER, resolveDir: process.cwd(), sourcefile: "authoring-worker.js" }, bundle: true, platform: "neutral", format: "esm", target: "es2022", write: false, metafile: true, mainFields: ["module", "main"], conditions: ["worker", "browser"] });
for (const input of Object.keys(bundled.metafile.inputs)) assert.ok(!/node:|preact|zudo-react|codemirror|vite|virtual:/.test(input), `Worker graph leak ${input}`);
const script = bundled.outputFiles[0].text;
const blocked = [];
const runtime = () => new Miniflare({ resourcePersistencePath: join(directory, "state"), workers: [{
  config: { name: "hosted-authoring-proof", compatibilityDate: "2026-10-01",
    manifest: { mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm", contents: script } } },
    env: { LEDGER: { type: "d1", id: "private-mcp-ledger" }, AUTHORING_DB: { type: "d1", id: "hosted-authoring-workspace" }, CONTENT_DB: { type: "d1", id: "hosted-authoring-content" }, ASSETS: { type: "r2", name: "hosted-authoring-assets" } } },
  dev: { outboundService: { type: "fetcher", handler: request => { blocked.push(request.url); return new Response("blocked", { status: 599 }); } } },
}] });

const checks = [];
const check = (name, condition) => { assert.ok(condition, name); checks.push(name); };
const BASE = "/projects/proof/api/authoring";
let worker = runtime();
const call = (path, { actor = "editor", ...init } = {}) => worker.dispatchFetch(`http://127.0.0.1${path}`, { ...init, headers: { ...(actor ? { "x-proof-actor": actor } : {}), ...init.headers } });
const json = (path, body, actor = "editor") => call(path, { actor, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const mcp = async (name, args = {}) => {
  const result = await call("/mcp/authoring", { method: "POST", actor: null,
    headers: { authorization: "Bearer synthetic", accept: "application/json, text/event-stream", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "composer_" + name, arguments: args } }) });
  assert.equal(result.status, 200);
  const envelope = (await result.json()).result;
  assert.deepEqual(envelope.structuredContent, JSON.parse(envelope.content[0].text));
  return envelope.structuredContent;
};
try {
  await (await worker.getD1Database("LEDGER")).prepare(AUTHORING_LEDGER_SCHEMA).run();
  check("authoring MCP cannot initialize an empty workspace", (await mcp("guide")).error.code === "configuration_required");
  check("a signed-out request is answered by the host's sign-in", (await call(`${BASE}/domains/content`, { actor: null })).status === 401);
  const seeded = await (await call(`${BASE}/domains/content`)).json();
  check("the workspace is seeded from the hosted store's published Content", seeded.records.some(record => record.id === "entry-lesson-entry"));
  check("the seed runs once", (await (await call("/proof/seeds")).json()).seeds === 1);

  const head = await (await call(`${BASE}/domains/mapping/head`)).json();
  const first = await json(`${BASE}/domains/mapping/commit`, { expectedMutationToken: head.mutationToken, upserts: [{ id: "binding-a", json: "{\"field\":\"title\"}" }], deletes: [] });
  check("a commit on top of the current token is accepted", first.status === 200);
  const stale = await json(`${BASE}/domains/mapping/commit`, { expectedMutationToken: head.mutationToken, upserts: [{ id: "binding-b", json: "{}" }], deletes: [] });
  check("a commit on a stale token is refused with 409 and writes nothing", stale.status === 409
    && JSON.stringify((await (await call(`${BASE}/domains/mapping`)).json()).records) === JSON.stringify([{ id: "binding-a", json: "{\"field\":\"title\"}" }]));
  check("a form post cannot commit", (await call(`${BASE}/domains/mapping/commit`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status === 400);

  const content = await (await call(`${BASE}/domains/content`)).json();
  const lesson = content.records.find(record => record.id === "entry-lesson-entry");
  const edited = JSON.parse(lesson.json); edited.values.title = "Workerd title";
  const saved = await json(`${BASE}/domains/content/commit`, { expectedMutationToken: content.mutationToken, upserts: [{ id: lesson.id, json: JSON.stringify(edited) }], deletes: [] });
  check("a Content record is saved to the workspace", saved.status === 200);
  const page = async (body = {}) => (await (await json(`${BASE}/pages`, { pathname: "/lessons/one", entries: [], without: [], ...body })).json()).html;
  check("the preview page renders the saved, unpublished value", await page() === "<h1>Workerd title</h1><p>/lessons/one</p>");

  // The app's own providers, over the file-provider protocol the dev server speaks.
  const provider = (domain, operation, payload, actor = "editor") => call(`${BASE}/providers/${domain}`, { actor, method: "POST", body: payload === undefined ? "" : JSON.stringify(payload),
    headers: { "content-type": "application/json", "x-zudo-composer-operation": operation, "x-zudo-composer-workspace": "proof-workspace" } });
  const all = await (await provider("content", "read-all")).json();
  check("the app's Content provider reads the workspace records", all.ok && all.result.entries.find(entry => entry.id === "lesson-entry").values.title === "Workerd title");
  const ref = { providerId: WORKSPACE_CONTENT_PROVIDER_ID, modelId: "lesson", recordId: "lesson-entry" };
  const view = await (await provider("content", "editorial-read", { entry: ref, perspective: "working" })).json();
  const draft = await (await provider("content", "editorial-save", { entry: ref, expected: view.result.value.expected, values: { title: "Provider title" }, clear: [], operationKey: "proof-save" })).json();
  check("Save draft through the editorial boundary appends one revision", draft.ok && draft.result.ok && typeof draft.result.value.revisionId === "string");
  const revision = await (await provider("content", "editorial-revision", { entry: ref, revisionId: draft.result.value.revisionId })).json();
  check("the revision records the signed-in member", revision.result.value.actor?.id === "editor" && revision.result.value.source === "hosted-authoring");
  const staleSave = await (await provider("content", "editorial-save", { entry: ref, expected: view.result.value.expected, values: { title: "Stale" }, clear: [], operationKey: "proof-stale" })).json();
  check("a save on a stale view of the same Entry is refused", staleSave.ok && staleSave.result.ok === false && staleSave.result.error.code === "revision-conflict");
  const checked = await (await provider("content", "editorial-check", { entry: ref, values: { ...all.result.entries.find(entry => entry.id === "lesson-entry").values, title: "TODO" } })).json();
  check("the host's value rules answer for a value nobody saved yet", JSON.stringify(checked.result.value) === JSON.stringify([{ fieldId: "title", code: "invalid-value", message: "Write the title." }]));
  const saveTitle = async (title, operationKey) => {
    const { result } = await (await provider("content", "editorial-read", { entry: ref, perspective: "working" })).json();
    return (await (await provider("content", "editorial-save", { entry: ref, expected: result.value.expected, values: { title }, clear: [], operationKey })).json()).result;
  };
  const ruled = await saveTitle("TODO", "proof-ruled");
  check("a save the host's value rules refuse names the field", ruled.ok === false && ruled.error.code === "invalid-value" && JSON.stringify(ruled.error.diagnostics) === JSON.stringify(checked.result.value));
  check("structure writes are refused: models, Mapping and Sitemap stay code-owned", (await provider("content", "put-model", {})).status === 403 && (await provider("mapping", "put", {})).status === 403);
  check("a request naming another workspace is refused", (await call(`${BASE}/providers/content`, { method: "POST", body: "", headers: { "content-type": "application/json", "x-zudo-composer-operation": "read-all", "x-zudo-composer-workspace": "other" } })).status === 400);
  check("the provider routes are behind the host's sign-in", (await provider("content", "read-all", undefined, null)).status === 401);
  check("the preview page renders the draft saved through the provider", await page() === "<h1>Provider title</h1><p>/lessons/one</p>");
  const published = await (await call(`${BASE}/published-content`)).json();
  check("the editor reads the published Content in the workspace's naming", published.content?.[0]?.id === WORKSPACE_CONTENT_PROVIDER_ID && published.content[0].entries.length > 0);
  const { release } = published, again = await (await call(`${BASE}/published-content?known=${encodeURIComponent(release)}`)).json();
  check("an editor that holds the published Content is only told that it still is", release !== undefined && JSON.stringify(again) === JSON.stringify({ release }));

  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
  const assets = (operation, init = {}) => call(`${BASE}/providers/assets`, { method: "POST", ...init, headers: { "x-zudo-composer-asset-operation": operation, ...init.headers } });
  const upload = await (await assets("upload", { headers: { "content-type": "image/png", "x-zudo-composer-asset-file-name": "proof.png" }, body: png })).json();
  const checksum = createHash("sha256").update(png).digest("hex");
  check("an upload is stored in R2 under its SHA-256 and named in the Assets catalog", upload.ok && upload.result.document.versions[0].checksum === checksum && upload.result.document.fileName === "proof.png");
  const listed = await (await assets("list", { headers: { "content-type": "application/json" }, body: "{}" })).json();
  check("the Assets library lists the upload", listed.ok && listed.result.length === 1 && listed.result[0].id === upload.result.id);
  const served = await call(`/uploaded-assets/sha256-${checksum}.png`);
  check("an upload is served back byte-exact, sandboxed and immutable", served.status === 200 && Buffer.from(await served.arrayBuffer()).equals(Buffer.from(png))
    && served.headers.get("content-security-policy") === "default-src 'none'; sandbox" && /immutable/.test(served.headers.get("cache-control")));
  const reference = await call(`/uploaded-assets/asset-${upload.result.id}`, { redirect: "manual" });
  check("an Entry's asset reference redirects to its current version", reference.status === 307 && reference.headers.get("location") === `/uploaded-assets/sha256-${checksum}.png`);
  const refused = await (await assets("upload", { headers: { "content-type": "text/html", "x-zudo-composer-asset-file-name": "x.html" }, body: "<script></script>" })).json();
  check("bytes that are not a supported type are refused", refused.ok === false && refused.error.code === "validation");

  await saveTitle("Members only", "proof-unpublishable");
  const unpublishable = await json(`${BASE}/publish/plan`, {});
  check("the host's reason not to publish reaches the editor", unpublishable.status === 422 && JSON.stringify(await unpublishable.json()) === JSON.stringify({ code: "invalid-value", message: "Lesson “Members only” · Title: Visitors would see this." }));
  await saveTitle("Provider title", "proof-publishable");
  const plan = await (await json(`${BASE}/publish/plan`, {})).json();
  check("the publish plan lists exactly the edited field", JSON.stringify(plan.entries.map(item => [item.entry.recordId, item.fields])) === JSON.stringify([["lesson-entry", ["title"]]]));
  check("a member who may not publish is refused", (await json(`${BASE}/publish/apply`, { digest: plan.digest })).status === 403);
  const applied = await (await json(`${BASE}/publish/apply`, { digest: plan.digest }, "admin")).json();
  check("an admin applies the reviewed plan into the hosted D1 store", applied.status === "applied" && applied.publishedBy === "admin");
  check("the same digest is recognized as already applied", (await (await json(`${BASE}/publish/apply`, { digest: plan.digest }, "admin")).json()).status === "already-applied");

  await worker.dispose();
  worker = runtime();
  const reopened = await (await call(`${BASE}/domains/content`)).json();
  check("after a restart the workspace keeps its saved records", JSON.parse(reopened.records.find(record => record.id === "entry-lesson-entry").json).values.title === "Provider title");
  check("a restart never reseeds the workspace", (await (await call("/proof/seeds")).json()).seeds === 0);
  check("after a restart the hosted store's next plan has no Entry change", (await (await json(`${BASE}/publish/plan`, {})).json()).entries.length === 0);
  const { source: mcpRevision } = (await mcp("guide")).data;
  const selected = { modelId: "lesson", recordId: "lesson-entry", source: mcpRevision, perspective: "saved" };
  const savedEntry = (await mcp("entry_get", selected)).data;
  check("MCP reads the editor's saved record after restart", savedEntry.values.title === "Provider title");
  const publishedEntry = (await mcp("entry_get", { ...selected, perspective: "published" })).data;
  check("published and saved references use the same workspace identity", publishedEntry.values.faqs?.[0]?.providerId === WORKSPACE_CONTENT_PROVIDER_ID &&
    publishedEntry.values.faqs[0].recordId === "faq-initial" && savedEntry.values.faqs[0].providerId === WORKSPACE_CONTENT_PROVIDER_ID);
  const planTitle = title => mcp("content_plan", { source: mcpRevision, selection: { kind: "operations", operations: [{
    kind: "set-fields", modelId: selected.modelId, recordId: selected.recordId, generation: savedEntry.generation, values: { title },
  }] } });
  check("MCP refuses the same title the editor rejected", (await planTitle("TODO")).ok === false);
  const intent = await planTitle("Private draft");
  const apply = { operationId: intent.data.operationId, digest: intent.data.digest, idempotencyKey: "fixture-save" };
  const receipt = await mcp("content_apply", apply);
  check("the editor reads the MCP draft through its own Content provider", receipt.data.outcome === "saved" &&
    (await (await provider("content", "editorial-read", { entry: ref, perspective: "working" })).json()).result.value.values.title === "Private draft");
  check("replay returns the same receipt", JSON.stringify(await mcp("content_apply", apply)) === JSON.stringify(receipt));
  check("the prior source is stale", (await mcp("entry_get", selected)).error.code === "stale_source");
  const freshSource = (await mcp("guide")).data.source;
  const stillPublished = (await mcp("entry_get", { ...selected, source: freshSource, perspective: "published" })).data;
  assert.deepEqual(stillPublished, { ...publishedEntry, source: freshSource });
  check("MCP draft changes leave the published lesson intact", stillPublished.values.title === "Provider title");
  check("private receipts cannot be read through domain routes", (await call(BASE + "/domains/_mcp")).status === 404);
  check("no request left the machine", blocked.length === 0);
} finally { await worker.dispose(); }
await writeFile(join(directory, "authoring-proof-report.json"), JSON.stringify({ checks }, null, 2));
console.log(`Hosted authoring proof passed: ${checks.length} checks on local workerd through Miniflare, D1 workspace + D1 hosted store + R2 uploads; 0 outbound requests.`);
