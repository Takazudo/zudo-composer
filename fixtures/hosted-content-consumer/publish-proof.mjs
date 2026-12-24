/* global URLSearchParams */
// Remote reviewed publish acceptance on the local Worker runtime (workerd through Miniflare, listening on 127.0.0.1)
// with two local D1 databases (hosted teams and Hosted Content), through public entries only. Two synthetic members
// sign in through the installed `zudo-composer hosted login` (PKCE S256, loopback callback; consent given over HTTP
// with the member's session), plan and publish a reviewed plan with `hosted plan|publish`, and are refused when the
// grant is read-only or the member was revoked. MAIL is an in-memory sink and every other outbound request is
// blocked and recorded. Nothing is deployed. Usage: node publish-proof.mjs [work directory]
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Miniflare } from "miniflare";
import { applyTeamsMigrations } from "zudo-composer/hosted-teams";
import { createMemoryMailSink, createRecordingOutbound } from "zudo-composer/hosted-teams/testing";
import { dumpD1Database, initializeD1Database } from "zudo-composer/hosted-content/d1";
import { createHostedContentConformanceSeed } from "zudo-composer/hosted-content/testing";
import { enrollMember, signIn, teamBrowser } from "./headless/oauth-client.mjs";
import { cliLogin, runCli } from "./composer-cli.mjs";

const PROJECT = "pinsel";
const FOUNDER = "founder@publish.test", MEMBER_A = "a@publish.test", MEMBER_B = "b@publish.test";
const CLIENTS = JSON.stringify([{ id: "composer-cli", project: PROJECT, redirect: "http://127.0.0.1/callback", scopes: ["read", "publish"] }]);

const workerSource = `
import * as teams from "zudo-composer/hosted-teams";
import { authorizePublish, createOAuthServer, recordContentPublished } from "zudo-composer/hosted-teams/oauth";
import { createComposerPublishEndpoint } from "zudo-composer/hosted-content";
import { openExistingD1HostedStorage } from "zudo-composer/hosted-content/d1";
const PROJECT = "pinsel", PUBLISH = "/api/publish";
const OPTIONS = { projectCreation: "bootstrap-only", bootstrapProject: { id: PROJECT, name: "Pinsel" } };
const oauth = createOAuthServer({ signInPath: "/auth/signin", resources: [{ path: PUBLISH, projectId: PROJECT, scopes: ["read", "publish"] }] });
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join("");
async function form(request) {
  if (!/^application\\/x-www-form-urlencoded/.test(request.headers.get("Content-Type") ?? "")) return null;
  return new URLSearchParams(await request.text());
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const handled = await oauth.handle(request, env);
  if (handled) return handled;
  if (path.startsWith(PUBLISH + "/")) {
    const endpoint = createComposerPublishEndpoint({ path: PUBLISH, storage: () => openExistingD1HostedStorage(env.CONTENT_DB), digest,
      createId: () => crypto.randomUUID(), now: () => new Date().toISOString(),
      authorize: (req, action) => authorizePublish(req, env, { projectId: PROJECT, resource: PUBLISH }, action),
      record: ({ digest: planDigest, actorId }) => recordContentPublished(env, PROJECT, actorId, planDigest) });
    return (await endpoint(request)) ?? teams.emptyResponse(404);
  }
  if (request.method === "POST" && !teams.sameOrigin(request, env)) return teams.emptyResponse(403);
  if (path === "/auth/code" && request.method === "POST") { await teams.issueLoginCode(env, (await form(request))?.get("email"), OPTIONS); return teams.seeOther("/auth/signin?sent=1"); }
  if (path === "/auth/verify" && request.method === "POST") {
    const redeemed = await teams.redeemCode(env, (await form(request))?.get("code"));
    return redeemed ? teams.seeOther("/", [redeemed.cookie]) : teams.emptyResponse(400);
  }
  if (path === "/auth/me") { const identity = await teams.resolveIdentity(request, env); return identity ? Response.json({ userId: identity.userId }, { headers: teams.PRIVATE_HEADERS }) : teams.emptyResponse(401); }
  if ((path === "/team/invite" || path === "/team/role") && request.method === "POST") {
    return teams.withProjectMember(request, env, PROJECT, "admin", async actor => {
      const data = await form(request);
      const outcome = path === "/team/invite" ? await teams.invite(env, actor.userId, PROJECT, data?.get("email")) : await teams.changeRole(env, actor.userId, PROJECT, data?.get("user"), data?.get("role"));
      return outcome.ok ? teams.seeOther("/") : teams.emptyResponse(teams.refusalStatus(outcome.reason));
    });
  }
  return teams.emptyResponse(404);
} };
`;

async function bundle() {
  let text, inputs;
  const esbuild = await import("esbuild").catch(() => null);
  if (esbuild) {
    const output = await esbuild.build({ stdin: { contents: workerSource, resolveDir: import.meta.dirname, sourcefile: "publish-proof-worker.js" },
      bundle: true, platform: "neutral", format: "esm", target: "es2022", write: false, metafile: true, mainFields: ["module", "main"], conditions: ["worker", "browser"] });
    text = output.outputFiles[0].text;
    inputs = Object.keys(output.metafile.inputs);
  } else {
    const { build } = await import("vite");
    const entry = "\0publish-proof-worker.js";
    const result = await build({ configFile: false, root: import.meta.dirname, logLevel: "error",
      plugins: [{ name: "publish-proof-entry", resolveId: id => id === entry ? entry : null, load: id => id === entry ? workerSource : null }],
      build: { write: false, target: "es2022", minify: false, ssr: true, rolldownOptions: { input: entry, output: { format: "es", codeSplitting: false } } },
      ssr: { noExternal: true, target: "webworker" } });
    const chunk = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === "chunk");
    text = chunk.code;
    inputs = Object.keys(chunk.modules);
  }
  assert.ok(inputs.some(input => /server\/hosted-teams\/oauth\.mjs$/.test(input)) && inputs.some(input => /server\/hosted-content\/index\.mjs$/.test(input)), "worker bundles the packaged entries");
  for (const input of inputs) assert.ok(!/node:|preact|@takazudo[+/]zfb|vite\/|virtual:|zudo-composer\/src\//.test(input), `Worker graph leak ${input}`);
  return text;
}

const freePort = () => new Promise((done, fail) => { const server = createServer(); server.once("error", fail); server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => done(port)); }); });

export async function runPublishProof({ directory } = {}) {
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), "hosted-publish-proof-"));
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  const evidence = { checks: [] };
  const check = (name, condition) => { assert.ok(condition, name); evidence.checks.push(name); };
  const mail = createMemoryMailSink();
  const outbound = createRecordingOutbound([]);
  const script = await bundle();
  const port = await freePort();
  const ORIGIN = `http://127.0.0.1:${port}`;
  const env = { AUTH_ORIGIN: ORIGIN, AUTH_SECRET: "publish-proof-secret-0123456789abcdefghij", APP_CLIENTS: CLIENTS, BOOTSTRAP_EMAIL: FOUNDER };
  const runtime = new Miniflare({ host: "127.0.0.1", port, resourcePersistencePath: join(root, "state"), workers: [{
    config: { name: "hosted-publish-proof", compatibilityDate: "2026-10-01",
      manifest: { mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm", contents: script } } },
      env: { DB: { type: "d1", id: "hosted-publish-teams" }, CONTENT_DB: { type: "d1", id: "hosted-publish-content" },
        MAIL: { type: "fetcher", handler: request => mail.binding.fetch(request) },
        ...Object.fromEntries(Object.entries(env).map(([key, value]) => [key, { type: "text", value }])) } },
    dev: { outboundService: { type: "fetcher", handler: request => outbound.fetch(request) } },
  }] });
  const cliOutput = [];
  const cli = async (args, home) => { const result = await runCli(args, { env: { XDG_CONFIG_HOME: home, HOME: home } }); cliOutput.push(result.stdout, result.stderr); return result; };
  const tokensSeen = new Set();
  const credentialOf = async home => {
    const file = JSON.parse(await readFile(join(home, "zudo-composer/hosted-credentials.json"), "utf8")).credentials[ORIGIN];
    if (file) { tokensSeen.add(file.accessToken); tokensSeen.add(file.refreshToken); }
    return file;
  };
  try {
    const url = (await runtime.ready).href.replace(/\/$/, "");
    check("the local Worker runtime listens only on the loopback origin", url === ORIGIN);
    const teamsDb = await runtime.getD1Database("DB");
    const contentDb = await runtime.getD1Database("CONTENT_DB");
    await applyTeamsMigrations(teamsDb);
    const seed = createHostedContentConformanceSeed();
    await initializeD1Database(contentDb, seed);

    const founder = await signIn(teamBrowser(ORIGIN), mail, FOUNDER);
    const memberA = await enrollMember(ORIGIN, mail, founder, MEMBER_A);
    const memberB = await enrollMember(ORIGIN, mail, founder, MEMBER_B);
    const idOf = async browser => (await (await browser.request("/auth/me")).json()).userId;
    const [idA, idB] = [await idOf(memberA), await idOf(memberB)];
    check("the founder administers the project and members A and B are enrolled", /^[a-f0-9]{32}$/.test(idA) && /^[a-f0-9]{32}$/.test(idB) && idA !== idB);

    // Member A signs in through the CLI: discovery, PKCE S256, loopback callback, consent with A's session.
    // Credentials must live outside every Git work tree; the proof directory may sit inside the repository checkout.
    const homeA = await mkdtemp(join(tmpdir(), "publish-cli-home-a-")), homeB = await mkdtemp(join(tmpdir(), "publish-cli-home-b-"));
    const loginA = await cliLogin({ origin: ORIGIN, browser: memberA, env: { XDG_CONFIG_HOME: homeA, HOME: homeA }, scopes: ["publish"], extra: ["--project", PROJECT] });
    cliOutput.push(loginA.stdout, loginA.stderr);
    const redirect = loginA.authorize.searchParams.get("redirect_uri") ?? "";
    check("hosted login asks for PKCE S256 with state, the publish resource and an exact loopback callback with its port",
      loginA.authorize.searchParams.get("code_challenge_method") === "S256" && /^[A-Za-z0-9_-]{43}$/.test(loginA.authorize.searchParams.get("code_challenge") ?? "") &&
      (loginA.authorize.searchParams.get("state") ?? "").length >= 43 && loginA.authorize.searchParams.get("resource") === `${ORIGIN}/api/publish` &&
      /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(redirect) && loginA.authorize.searchParams.get("client_id") === "composer-cli");
    check("the consent page offers read and publish with nothing preselected", loginA.consentStatus === 200 && loginA.consentHtml.includes('value="publish"') && !/checked/.test(loginA.consentHtml));
    check("consent redirects to the CLI's loopback callback, which answers once and the login succeeds",
      loginA.consentedStatus === 303 && loginA.location.startsWith(`${redirect}?`) && loginA.callbackStatus === 200 && loginA.code === 0 && JSON.parse(loginA.stdout).ok === true);
    check("the loopback listener is closed after the callback", await fetch(loginA.location).then(() => false, () => true));
    const fileA = join(homeA, "zudo-composer/hosted-credentials.json");
    check("the credential file is mode 0600 in a 0700 directory", ((await stat(fileA)).mode & 0o777) === 0o600 && ((await stat(join(homeA, "zudo-composer"))).mode & 0o777) === 0o700);
    const credentialA = await credentialOf(homeA);
    check("the stored credential holds an access and a refresh token for the publish resource", /^zca_/.test(credentialA.accessToken) && /^zcr_/.test(credentialA.refreshToken) && credentialA.resource === "/api/publish" && credentialA.scope === "publish");

    // Member A plans and publishes a reviewed plan.
    const providers = structuredClone(seed.baselineProviders);
    providers[0].entries.find(item => item.id === "lesson-entry").values.title = "Published remotely by A";
    const source = { origin: { kind: "native-workspace", id: "proof", captureDigest: "capture-a" }, gitSha: "1".repeat(40), definition: seed.state.definition, providers };
    await writeFile(join(root, "source-a.json"), JSON.stringify(source));
    const planned = await cli(["hosted", "plan", "--remote", ORIGIN, "--source", join(root, "source-a.json"), "--output", join(root, "reviewed-a.json")], homeA);
    const reviewed = JSON.parse(await readFile(join(root, "reviewed-a.json"), "utf8"));
    check("hosted plan writes the reviewed plan against the remote head: one changed Entry", planned.code === 0 && reviewed.plan.counts.changed === 1 && reviewed.plan.entries[0].entry.recordId === "lesson-entry" && /^[a-f0-9]{64}$/.test(reviewed.plan.digest));
    const beforeApply = await dumpD1Database(contentDb);
    check("planning wrote nothing to the store", beforeApply.state.baseline.gitSha === seed.state.baseline.gitSha);
    const wrong = await cli(["hosted", "publish", "--remote", ORIGIN, "--plan", join(root, "reviewed-a.json"), "--approve", "f".repeat(64)], homeA);
    check("a digest other than the reviewed one is refused before sending", wrong.code === 2 && /nothing was sent/.test(wrong.stderr));
    const published = await cli(["hosted", "publish", "--remote", ORIGIN, "--plan", join(root, "reviewed-a.json"), "--approve", reviewed.plan.digest], homeA);
    const receipt = JSON.parse(published.stdout).receipt;
    check("hosted publish applies the reviewed digest and the receipt names member A", published.code === 0 && receipt.status === "applied" && receipt.digest === reviewed.plan.digest && receipt.publishedBy === idA && receipt.baseline.gitSha === "1".repeat(40));
    const afterApply = await dumpD1Database(contentDb);
    check("the store holds the published content and its revision names member A", afterApply.baselineProviders[0].entries.find(item => item.id === "lesson-entry").values.title === "Published remotely by A" &&
      afterApply.revisions.some(item => item.operation.kind === "composer-publish" && item.operation.key === reviewed.plan.digest && item.actor?.id === idA));
    const auditRows = async () => (await teamsDb.prepare("SELECT actor, subject, project_id AS projectId FROM team_audit WHERE event='content-published'").all()).results;
    check("one content-published audit row names member A, the project and the digest", JSON.stringify(await auditRows()) === JSON.stringify([{ actor: idA, subject: reviewed.plan.digest, projectId: PROJECT }]));
    const retried = await cli(["hosted", "publish", "--remote", ORIGIN, "--plan", join(root, "reviewed-a.json"), "--approve", reviewed.plan.digest], homeA);
    check("a retry answers already-applied, still naming A, with no second audit row", retried.code === 0 && JSON.parse(retried.stdout).receipt.status === "already-applied" && JSON.parse(retried.stdout).receipt.publishedBy === idA && (await auditRows()).length === 1);

    // Member B with a read-only grant: may plan, may not publish.
    const loginB = await cliLogin({ origin: ORIGIN, browser: memberB, env: { XDG_CONFIG_HOME: homeB, HOME: homeB }, scopes: ["read"] });
    cliOutput.push(loginB.stdout, loginB.stderr);
    const readOnly = await credentialOf(homeB);
    check("member B connects the CLI with a read-only consent subset", loginB.code === 0 && readOnly.scope === "read");
    providers[0].entries.find(item => item.id === "lesson-entry").values.title = "Published remotely by B";
    await writeFile(join(root, "source-b.json"), JSON.stringify({ ...source, origin: { ...source.origin, captureDigest: "capture-b" }, providers }));
    const planB = await cli(["hosted", "plan", "--remote", ORIGIN, "--source", join(root, "source-b.json"), "--output", join(root, "reviewed-b.json")], homeB);
    const reviewedB = JSON.parse(await readFile(join(root, "reviewed-b.json"), "utf8"));
    check("a read grant may plan", planB.code === 0 && reviewedB.plan.counts.changed === 1);
    const refusedB = await cli(["hosted", "publish", "--remote", ORIGIN, "--plan", join(root, "reviewed-b.json"), "--approve", reviewedB.plan.digest], homeB);
    const raw = await fetch(`${ORIGIN}/api/publish/apply`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${readOnly.accessToken}` }, body: JSON.stringify({ source: reviewedB.source, digest: reviewedB.plan.digest }) });
    check("a read-only grant is refused publishing: 403 insufficient_scope, nothing written", refusedB.code === 2 && /403 insufficient_scope/.test(refusedB.stderr) &&
      raw.status === 403 && (await raw.json()).error === "insufficient_scope" && /error="insufficient_scope"/.test(raw.headers.get("www-authenticate") ?? "") &&
      (await dumpD1Database(contentDb)).state.baseline.gitSha === afterApply.state.baseline.gitSha && (await auditRows()).length === 1);
    const cookieOnly = await fetch(`${ORIGIN}/api/publish/plan`, { method: "POST", headers: { "content-type": "application/json", cookie: memberB.cookie }, body: JSON.stringify({ source }) });
    check("a session cookie is not a publish credential (401)", cookieOnly.status === 401);

    // Member B with publish, then revoked by the admin before applying.
    const loginB2 = await cliLogin({ origin: ORIGIN, browser: memberB, env: { XDG_CONFIG_HOME: homeB, HOME: homeB }, scopes: ["publish"] });
    cliOutput.push(loginB2.stdout, loginB2.stderr);
    const publishB = await credentialOf(homeB);
    check("member B reconnects with publish", loginB2.code === 0 && publishB.scope === "publish");
    const retriedByB = await cli(["hosted", "publish", "--remote", ORIGIN, "--plan", join(root, "reviewed-a.json"), "--approve", reviewed.plan.digest], homeB);
    check("B retrying A's digest answers already-applied, naming A as publisher, with no second audit row", retriedByB.code === 0 && JSON.parse(retriedByB.stdout).status === "already-applied" &&
      JSON.parse(retriedByB.stdout).publishedBy === idA && retriedByB.stderr.includes(`already-applied (published by ${idA})`) && JSON.stringify(await auditRows()) === JSON.stringify([{ actor: idA, subject: reviewed.plan.digest, projectId: PROJECT }]));
    check("the admin revokes member B", (await founder.request("/team/role", { method: "POST", form: { user: idB, role: "revoked" } })).status === 303);
    const revoked = await cli(["hosted", "publish", "--remote", ORIGIN, "--plan", join(root, "reviewed-b.json"), "--approve", reviewedB.plan.digest], homeB);
    const rawRevoked = await fetch(`${ORIGIN}/api/publish/apply`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${publishB.accessToken}` }, body: JSON.stringify({ source: reviewedB.source, digest: reviewedB.plan.digest }) });
    check("after revocation B's token is refused (401) and the CLI deletes the dead credential", revoked.code === 2 && /has ended/.test(revoked.stderr) && rawRevoked.status === 401 &&
      (await credentialOf(homeB)) === undefined && (await dumpD1Database(contentDb)).state.baseline.gitSha === afterApply.state.baseline.gitSha && (await auditRows()).length === 1);

    // Member A logs out: the connection is revoked server-side and the credential deleted.
    const loggedOut = await cli(["hosted", "logout", "--origin", ORIGIN], homeA);
    const refreshAfter = await fetch(`${ORIGIN}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: "composer-cli", refresh_token: credentialA.refreshToken }) });
    check("hosted logout revokes the connection and deletes the stored credential", loggedOut.code === 0 && JSON.parse(loggedOut.stdout).revoked === true && (await credentialOf(homeA)) === undefined && refreshAfter.status === 400);
  } finally { await runtime.dispose(); }

  const printed = cliOutput.join("\n");
  check("no access or refresh token appears in any CLI stdout or stderr", tokensSeen.size >= 6 && [...tokensSeen].every(token => !printed.includes(token)) && !/zca_|zcr_/.test(printed));
  check("no outbound request left the process", outbound.blocked.length === 0);
  const report = { runtime: "local workerd through Miniflare on 127.0.0.1, two local D1 databases", checks: evidence.checks.length, outboundBlocked: outbound.blocked, list: evidence.checks };
  await writeFile(join(root, "publish-proof-report.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = await runPublishProof({ directory: process.argv[2] });
  console.log(`Hosted remote publish proof passed: ${report.checks} checks on ${report.runtime}; ${report.outboundBlocked.length} blocked outbound requests.`);
}
