// Hosted teams acceptance on the local Worker runtime (workerd through Miniflare) and local D1, through the public
// entries `zudo-composer/hosted-teams` and `/testing` only. MAIL is an in-memory sink, Google is simulated (real RS256
// ID tokens, PKCE checked), and every other outbound request is blocked and recorded. No Cloudflare account, remote
// binding or deployment is used. Usage: node teams-proof.mjs [work directory]
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Miniflare } from "miniflare";
import { TEAMS_TABLES, applyTeamsCredentialMigrations, readTeamsCredentialMigrationStatus, applyTeamsMigrations, issueLoginCode, readTeamsMigrationStatus, safeReturnPath, teamsReady } from "zudo-composer/hosted-teams";
import { createMemoryMailSink, createRecordingOutbound, createSimulatedGoogle } from "zudo-composer/hosted-teams/testing";

const ORIGIN = "https://cms.teams.test";
const SECRET = "proof-secret-0123456789abcdefghijklmnop";
const GOOGLE = { clientId: "proof-google-client", clientSecret: "proof-google-secret" };
const FOUNDER = "founder@teams.test", MEMBER = "Member.One+cms@teams.test", MEMBER_NORMAL = "member.one+cms@teams.test", THIRD = "third@teams.test";
const CLIENTS = JSON.stringify([
  { id: "claude", project: "pinsel", redirect: "https://claude.example.test/api/mcp/auth_callback", scopes: ["read", "propose"] },
  { id: "composer-cli", project: "pinsel", redirect: "http://127.0.0.1/callback", scopes: ["read", "publish"] },
]);

const workerSource = (options) => `
import * as teams from "zudo-composer/hosted-teams";
import { HostedContentError, createHostedContentService } from "zudo-composer/hosted-content";
import { createHostedContentConformancePolicy, createHostedContentConformanceSeed, createMemoryHostedStorage } from "zudo-composer/hosted-content/testing";
const OPTIONS = ${JSON.stringify(options)};
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { ...teams.PRIVATE_HEADERS, "Content-Type": "application/json" } });
const result = (outcome, location) => outcome.ok ? teams.seeOther(location) : teams.emptyResponse(teams.refusalStatus(outcome.reason));
async function form(request) {
  if (request.headers.get("Content-Type") !== "application/x-www-form-urlencoded") return null;
  return new URLSearchParams(await request.text());
}
function contentService(env, projectId) {
  return createHostedContentService({ siteId: projectId, definition: "definition-v1", policy: createHostedContentConformancePolicy(),
    storage: createMemoryHostedStorage(createHostedContentConformanceSeed()).storage,
    authorize: teams.projectMemberAuthorizer(env, projectId, { refuse: message => new HostedContentError("forbidden", message) }),
    createId: () => crypto.randomUUID(), now: () => new Date().toISOString(),
    digest: async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join(""),
    project: (providers, assets) => ({ providers, assets }), validateSubmission() {} });
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/ready") return teams.readinessResponse(request, env);
  if (path === teams.GOOGLE_CALLBACK_PATH) return teams.googleCallback(request, env);
  if (request.method === "POST" && !teams.sameOrigin(request, env)) return teams.emptyResponse(403);
  if (path === "/auth/code" && request.method === "POST") {
    // Public: identical answer for every outcome.
    await teams.issueLoginCode(env, (await form(request))?.get("email"), OPTIONS);
    return teams.seeOther("/signin?sent=1");
  }
  if (path === "/auth/verify" && request.method === "POST") {
    const redeemed = await teams.redeemCode(env, (await form(request))?.get("code"));
    return redeemed ? teams.seeOther("/", [redeemed.cookie]) : teams.emptyResponse(400);
  }
  if (path === "/auth/signout") return teams.signOut(request, env, "/signin");
  if (path === "/auth/google" && request.method === "POST") {
    const data = await form(request);
    return teams.googleStart(request, env, { connect: data?.get("connect") === "1", confirmation: data?.get("confirmation"), back: data?.get("back") ?? "/" });
  }
  const identity = await teams.resolveIdentity(request, env);
  if (path === "/account/confirm" && identity) return json({ confirmation: await teams.googleConnectionProof(env, identity) });
  if (path === "/me") return identity ? json({ ...identity, sessionId: undefined, projects: await teams.listProjects(env.DB, identity.userId), google: await teams.googleStatus(env, identity.userId) }) : teams.emptyResponse(401);
  if (path === "/account/profile" && request.method === "POST") {
    if (!identity) return teams.emptyResponse(401);
    return result(await teams.updateProfile(env, identity.userId, { name: (await form(request))?.get("name") }), "/me");
  }
  if (path === "/projects" && request.method === "POST") {
    if (!identity) return teams.emptyResponse(401);
    const data = await form(request);
    return result(await teams.createProject(env, identity.userId, { id: data?.get("id"), name: data?.get("name") }), "/me");
  }
  const match = /^\\/projects\\/([^/]+)\\/([a-z-]+)$/.exec(path);
  if (!match) return teams.emptyResponse(404);
  const [, projectId, action] = match;
  if (action === "content-as") {
    // Proof-only: the Hosted Content authorizer alone, for an arbitrary actor id, without the request guard.
    try { await contentService(env, projectId).readState({ id: url.searchParams.get("user") ?? "" }); return json({ ok: true }); }
    catch (error) { return json({ error: error instanceof HostedContentError ? error.code : "other" }, 403); }
  }
  const admin = ["members", "invitations", "audit", "invite", "resend", "cancel", "role"].includes(action);
  return teams.withProjectMember(request, env, projectId, admin ? "admin" : "member", async actor => {
    if (action === "content") return json({ draftRevision: (await contentService(env, projectId).readState({ id: actor.userId })).draftRevision, role: actor.role });
    if (action === "members") { const listed = await teams.listMembers(env, actor.userId, projectId); return listed.ok ? json(listed.value) : teams.emptyResponse(teams.refusalStatus(listed.reason)); }
    if (action === "invitations") { const listed = await teams.listInvitations(env, actor.userId, projectId); return listed.ok ? json(listed.value) : teams.emptyResponse(403); }
    if (action === "audit") { const listed = await teams.readAudit(env, actor.userId, projectId, { limit: 200 }); return listed.ok ? json(listed.value) : teams.emptyResponse(403); }
    const data = request.method === "POST" ? await form(request) : null;
    if (!data) return teams.emptyResponse(405);
    if (action === "invite") return result(await teams.invite(env, actor.userId, projectId, data.get("email")), "/projects/" + projectId + "/invitations");
    if (action === "resend") return result(await teams.resendInvitation(env, actor.userId, projectId, data.get("id"), Number(data.get("generation"))), "/projects/" + projectId + "/invitations");
    if (action === "cancel") return result(await teams.cancelInvitation(env, actor.userId, projectId, data.get("id"), Number(data.get("generation"))), "/projects/" + projectId + "/invitations");
    if (action === "role") return result(await teams.changeRole(env, actor.userId, projectId, data.get("user"), data.get("role")), "/projects/" + projectId + "/members");
    return teams.emptyResponse(404);
  });
} };
`;

/** Bundle the proof Worker: esbuild in the installed consumer, the repository's own Vite (Rolldown) in place. */
async function bundle(options) {
  const contents = workerSource(options);
  let text, inputs;
  const esbuild = await import("esbuild").catch(() => null);
  if (esbuild) {
    const output = await esbuild.build({ stdin: { contents, resolveDir: import.meta.dirname, sourcefile: "teams-proof-worker.js" },
      bundle: true, platform: "neutral", format: "esm", target: "es2022", write: false, metafile: true });
    text = output.outputFiles[0].text;
    inputs = Object.keys(output.metafile.inputs);
  } else {
    const { build } = await import("vite");
    const entry = "\0teams-proof-worker.js";
    const result = await build({ configFile: false, root: import.meta.dirname, logLevel: "error",
      plugins: [{ name: "teams-proof-entry", resolveId: id => id === entry ? entry : null, load: id => id === entry ? contents : null }],
      build: { write: false, target: "es2022", minify: false, ssr: true, rolldownOptions: { input: entry, output: { format: "es", codeSplitting: false } } },
      ssr: { noExternal: true, target: "webworker" } });
    const chunk = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === "chunk");
    text = chunk.code;
    inputs = Object.keys(chunk.modules);
  }
  assert.ok(inputs.some(input => /server\/hosted-teams\/index\.mjs$/.test(input)), "worker bundles the packaged hosted-teams entry");
  for (const input of inputs) assert.ok(!/node:|preact|zudo-react|@takazudo[+/]zfb|codemirror|vite|virtual:|zudo-composer\/src\//.test(input), `Worker graph leak ${input}`);
  return text;
}

/** One cookie jar per browser. `cookie` is the session cookie pair ("" when signed out). */
const SESSION_COOKIE = "__Host-zc-session";
class Browser {
  constructor(runtime) { this.runtime = runtime; this.jar = new Map(); }
  get cookie() { return this.jar.has(SESSION_COOKIE) ? `${SESSION_COOKIE}=${this.jar.get(SESSION_COOKIE)}` : ""; }
  set cookie(pair) { if (pair) this.jar.set(SESSION_COOKIE, pair.slice(SESSION_COOKIE.length + 1)); else this.jar.delete(SESSION_COOKIE); }
  async request(path, { method = "GET", form, origin = ORIGIN } = {}) {
    const headers = {};
    if (this.jar.size) headers.Cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    if (method !== "GET" && origin) headers.Origin = origin;
    if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
    const response = await this.runtime.fetch(path.startsWith("http") ? path : ORIGIN + path, { method, headers, body: form ? new globalThis.URLSearchParams(form).toString() : undefined });
    for (const value of response.headers.getSetCookie()) {
      const [pair, ...attributes] = value.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index), cookieValue = pair.slice(index + 1);
      if (!cookieValue || attributes.some(attribute => attribute.trim() === "Max-Age=0")) this.jar.delete(name); else this.jar.set(name, cookieValue);
    }
    return response;
  }
  async json(path) { const response = await this.request(path); return { status: response.status, body: response.status === 200 ? await response.json() : null }; }
}

async function startRuntime({ persist, env, mail, outbound, script }) {
  const runtime = new Miniflare({
    resourcePersistencePath: persist,
    workers: [{
      config: {
        name: "hosted-teams-proof", compatibilityDate: "2026-10-01",
        manifest: { mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm", contents: script } } },
        env: { DB: { type: "d1", id: "hosted-teams-proof" }, MAIL: { type: "fetcher", handler: request => mail.binding.fetch(request) },
          ...Object.fromEntries(Object.entries(env).map(([key, value]) => [key, { type: "text", value }])) },
      },
      dev: { outboundService: { type: "fetcher", handler: request => outbound.fetch(request) } },
    }],
  });
  await runtime.ready;
  const responses = [];
  return {
    runtime, responses,
    db: () => runtime.getD1Database("DB"),
    async fetch(input, init) {
      const response = await runtime.dispatchFetch(input, { ...init, redirect: "manual" });
      const text = await response.text();
      responses.push({ status: response.status, headers: [...response.headers].map(([key, value]) => `${key}: ${value}`).join("\n"), body: text });
      return new globalThis.Response(text === "" && [204, 303, 304].includes(response.status) ? null : text, { status: response.status, headers: response.headers });
    },
    dispose: () => runtime.dispose(),
  };
}

export async function runTeamsProof({ directory } = {}) {
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), "hosted-teams-proof-"));
  await rm(root, { recursive: true, force: true });
  const evidence = { checks: [], runtimes: [] };
  const check = (name, condition) => { assert.ok(condition, name); evidence.checks.push(name); };
  const mail = createMemoryMailSink();
  const google = await createSimulatedGoogle(GOOGLE);
  const outbound = createRecordingOutbound([google]);
  const baseEnv = { AUTH_ORIGIN: ORIGIN, AUTH_SECRET: SECRET, APP_CLIENTS: CLIENTS };
  const allResponses = [];
  let founderCookie;

  // ---- Installation A: policy "founders", fixed project "pinsel", Google configured.
  const scriptA = await bundle({ projectCreation: "founders", bootstrapProject: { id: "pinsel", name: "Pinsel" } });
  const envA = { ...baseEnv, BOOTSTRAP_EMAIL: FOUNDER, GOOGLE_CLIENT_ID: GOOGLE.clientId, GOOGLE_CLIENT_SECRET: GOOGLE.clientSecret };
  let a = await startRuntime({ persist: join(root, "a"), env: envA, mail, outbound, script: scriptA });
  evidence.runtimes.push("A founders");
  try {
    check("readiness is 503 and bodyless before migrations", (await a.fetch(`${ORIGIN}/ready`)).status === 503 && a.responses.at(-1).body === "");
    const db = await a.db();
    // Migrations from Node through the D1 binding proxy: up, full down, up again; then a tampered ledger is refused.
    await applyTeamsMigrations(db);
    check("all migrations apply in one batch with ledger checksums", (await readTeamsMigrationStatus(db)).applied.join() === "0001,0002,0003,0004");
    await applyTeamsCredentialMigrations(db);
    check("the optional credential migration is repeatable and leaves core status unchanged",
      (await applyTeamsCredentialMigrations(db)).applied.length === 0 && (await readTeamsCredentialMigrationStatus(db)).applied.join() === "0001"
      && (await applyTeamsMigrations(db)).applied.length === 0 && (await readTeamsMigrationStatus(db)).applied.join() === "0001,0002,0003,0004");
    check("an old host stays ready with the extension installed", (await a.fetch(`${ORIGIN}/ready`)).status === 204);
    await applyTeamsCredentialMigrations(db, { down: true });
    check("empty credential rollback leaves the base installation ready",
      (await readTeamsCredentialMigrationStatus(db)).pending.join() === "0001" && (await a.fetch(`${ORIGIN}/ready`)).status === 204);
    await applyTeamsMigrations(db, { down: true });
    const remaining = (await db.prepare(`SELECT name FROM sqlite_schema WHERE name IN (${TEAMS_TABLES.map(() => "?").join(",")})`).bind(...TEAMS_TABLES).all()).results;
    check("down migrations remove every table and the ledger rows", remaining.length === 0 && (await readTeamsMigrationStatus(db)).applied.length === 0);
    await applyTeamsMigrations(db);
    await db.prepare("UPDATE team_migrations SET checksum='0' WHERE id='0002'").run();
    await assert.rejects(applyTeamsMigrations(db), /does not match/);
    check("a tampered ledger fails readiness and refuses further migration", (await a.fetch(`${ORIGIN}/ready`)).status === 503);
    const { TEAMS_MIGRATIONS, teamsMigrationChecksum } = await import("zudo-composer/hosted-teams");
    await db.prepare("UPDATE team_migrations SET checksum=? WHERE id='0002'").bind(await teamsMigrationChecksum(TEAMS_MIGRATIONS[1])).run();
    check("ready (204, bodyless) with migrations, secret, MAIL, valid client registry and BOOTSTRAP_EMAIL before enrollment", (await a.fetch(`${ORIGIN}/ready`)).status === 204 && a.responses.at(-1).body === "");
    const nodeEnv = { DB: db, MAIL: mail.binding, ...envA };
    check("readiness refuses a short secret, a missing MAIL binding, an invalid client registry, a non-canonical origin and a missing bootstrap address",
      await teamsReady(nodeEnv) && !await teamsReady({ ...nodeEnv, AUTH_SECRET: "short" }) && !await teamsReady({ ...nodeEnv, MAIL: undefined })
      && !await teamsReady({ ...nodeEnv, APP_CLIENTS: JSON.stringify([{ id: "x", project: "pinsel", redirect: "https://x.test/cb#f", scopes: ["read"] }]) })
      && !await teamsReady({ ...nodeEnv, AUTH_ORIGIN: ORIGIN + "/" }) && !await teamsReady({ ...nodeEnv, BOOTSTRAP_EMAIL: undefined }));

    const founder = new Browser(a), member = new Browser(a), guest = new Browser(a);
    // Sign-in codes: uniform public answer, no membership hints, one-minute resend interval, digests only.
    const unknownAnswer = await guest.request("/auth/code", { method: "POST", form: { email: "stranger@teams.test" } });
    const founderAnswer = await guest.request("/auth/code", { method: "POST", form: { email: FOUNDER } });
    check("unknown and known addresses get the identical public answer; only the bootstrap address is mailed",
      unknownAnswer.status === 303 && founderAnswer.status === 303 && unknownAnswer.headers.get("Location") === founderAnswer.headers.get("Location")
      && mail.messages.length === 1 && mail.messages[0].email === FOUNDER && mail.messages[0].origin === ORIGIN);
    await guest.request("/auth/code", { method: "POST", form: { email: FOUNDER } });
    check("a second request within a minute is suppressed", mail.messages.length === 1);
    const bootstrapCode = mail.latestCode(FOUNDER);
    const stored = await db.prepare("SELECT digest, kind FROM team_codes WHERE email=?").bind(FOUNDER).first();
    check("codes are stored only as SHA-256 digests", stored.kind === "bootstrap" && stored.digest !== bootstrapCode && /^[a-f0-9]{64}$/.test(stored.digest));
    check("a code post without a matching Origin is refused", (await guest.request("/auth/verify", { method: "POST", form: { code: bootstrapCode }, origin: "https://evil.test" })).status === 403
      && (await guest.request("/auth/verify", { method: "POST", form: { code: bootstrapCode }, origin: null })).status === 403);
    const wrong = await guest.request("/auth/verify", { method: "POST", form: { code: "0".repeat(32) } });
    const malformed = await guest.request("/auth/verify", { method: "POST", form: { code: "nope" } });
    check("invalid and malformed codes get the same bodyless 400", wrong.status === 400 && malformed.status === 400 && a.responses.at(-1).body === "" && a.responses.at(-2).body === "");
    const enrolled = await founder.request("/auth/verify", { method: "POST", form: { code: bootstrapCode } });
    const setCookie = enrolled.headers.getSetCookie()[0];
    check("the bootstrap code enrolls the founder with a signed HttpOnly Secure SameSite=Lax host-only 8-hour cookie",
      enrolled.status === 303 && /^__Host-zc-session=[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=28800; HttpOnly; Secure; SameSite=Lax$/.test(setCookie)
      && !/Domain=/i.test(setCookie) && enrolled.headers.get("Cache-Control") === "private, no-store, no-transform");
    check("a consumed code answers exactly like an invalid one", (await guest.request("/auth/verify", { method: "POST", form: { code: bootstrapCode } })).status === 400);
    const sessionRow = await db.prepare("SELECT token FROM session").first();
    check("D1 stores the session token digest, never the cookie token", !founder.cookie.includes(sessionRow.token) && /^[a-f0-9]{64}$/.test(sessionRow.token));
    const me = await founder.json("/me");
    check("the fixed project exists with the founder as its admin", me.status === 200 && me.body.email === FOUNDER && JSON.stringify(me.body.projects) === JSON.stringify([{ id: "pinsel", name: "Pinsel", role: "admin" }]));
    check("the installation records the founder and policy; a second bootstrap is impossible",
      (await db.prepare("SELECT project_creation FROM team_installation").first()).project_creation === "founders"
      && (await db.prepare("SELECT count(*) AS n FROM team_codes WHERE kind='bootstrap' AND consumed IS NULL").first()).n === 0);
    check("ready after enrollment with an active admin", (await a.fetch(`${ORIGIN}/ready`)).status === 204);
    const pending = [], mailedBefore = mail.messages.length;
    const queued = await issueLoginCode(nodeEnv, FOUNDER, undefined, { waitUntil: promise => pending.push(promise) });
    const queuedBeforeHandoff = mail.messages.length === mailedBefore;
    await Promise.all(pending);
    check("with waitUntil the code is handed to MAIL after the answer, so timing gives no membership hint",
      queued === "queued" && queuedBeforeHandoff && pending.length === 1 && mail.messages.length === mailedBefore + 1 && mail.messages.at(-1).email === FOUNDER);
    check("after enrollment the BOOTSTRAP_EMAIL address is an ordinary sign-in, even without bootstrap options",
      await issueLoginCode(nodeEnv, FOUNDER).then(outcome => outcome === "suppressed", () => false));
    check("a dot-segment return path never becomes a network-path redirect",
      ["/.//evil.test", "/a/..//evil.test", "/%2e//evil.test"].every(value => safeReturnPath(value, ORIGIN) === "/"));

    // Project creation under the founders policy: project, admin membership and audit in one statement.
    check("the founder creates a second project", (await founder.request("/projects", { method: "POST", form: { id: "second", name: "Second" } })).status === 303);
    check("a duplicate project id is a conflict and an invalid one is refused", (await founder.request("/projects", { method: "POST", form: { id: "second", name: "Again" } })).status === 409
      && (await founder.request("/projects", { method: "POST", form: { id: "Bad Id", name: "x" } })).status === 400);
    check("project creation writes the admin membership and the audit row atomically",
      (await db.prepare("SELECT count(*) AS n FROM team_project_members WHERE project_id='second' AND role='admin'").first()).n === 1
      && (await db.prepare("SELECT count(*) AS n FROM team_audit WHERE project_id='second' AND event='project-created'").first()).n === 1);

    // Invitations: invite, too-soon, cancel, resend a new generation, stale actions, accept by code.
    check("a guest cannot invite (401), and a cross-origin write is refused (403)", (await guest.request("/projects/pinsel/invite", { method: "POST", form: { email: MEMBER } })).status === 401
      && (await founder.request("/projects/pinsel/invite", { method: "POST", form: { email: MEMBER }, origin: "https://evil.test" })).status === 403);
    check("an invalid address is a validation error", (await founder.request("/projects/pinsel/invite", { method: "POST", form: { email: "nope" } })).status === 400);
    const invited = await founder.request("/projects/pinsel/invite", { method: "POST", form: { email: MEMBER } });
    const firstCode = mail.latestCode(MEMBER_NORMAL);
    let invitations = (await founder.json("/projects/pinsel/invitations")).body;
    check("the admin invites a person; the code goes through MAIL and the provider handoff is recorded",
      invited.status === 303 && firstCode && invitations.length === 1 && invitations[0].email === MEMBER_NORMAL && invitations[0].status === "pending" && invitations[0].generation === 1 && invitations[0].handoff === "accepted");
    check("inviting the same address again within a minute is a 409", (await founder.request("/projects/pinsel/invite", { method: "POST", form: { email: MEMBER } })).status === 409);
    const signInStart = async (browser, back = "/projects/pinsel/content") => (await browser.request("/auth/google", { method: "POST", form: { connect: "0", back } })).headers.get("Location");
    for (const email of [MEMBER_NORMAL, THIRD]) {
      const unknown = new Browser(a);
      const response = await unknown.request(google.consent(await signInStart(unknown), { sub: "google-guest", email }));
      check("neither a pending invitation nor an unknown address grants Google access", !unknown.cookie && response.headers.get("Location") === "/account?google=failed");
    }
    const invitation = invitations[0];
    check("cancelling the exact generation succeeds; repeating it is stale", (await founder.request("/projects/pinsel/cancel", { method: "POST", form: { id: invitation.id, generation: "1" } })).status === 303
      && (await founder.request("/projects/pinsel/cancel", { method: "POST", form: { id: invitation.id, generation: "1" } })).status === 409);
    check("a cancelled invitation's code stops working at once", (await guest.request("/auth/verify", { method: "POST", form: { code: firstCode } })).status === 400);
    // Test clock: move the last issue past the one-minute resend interval instead of sleeping.
    await db.prepare("UPDATE team_invitations SET issued=issued-61").run();
    mail.respondWith("unconfirmed");
    check("an unconfirmed mail handoff answers 503 and is never retried", (await founder.request("/projects/pinsel/resend", { method: "POST", form: { id: invitation.id, generation: "1" } })).status === 503
      && mail.messages.filter(message => message.email === MEMBER_NORMAL).length === 2);
    mail.respondWith("accept");
    await db.prepare("UPDATE team_invitations SET issued=issued-61").run();
    check("a stale generation is refused", (await founder.request("/projects/pinsel/resend", { method: "POST", form: { id: invitation.id, generation: "1" } })).status === 409);
    check("resending the current generation issues generation 3", (await founder.request("/projects/pinsel/resend", { method: "POST", form: { id: invitation.id, generation: "2" } })).status === 303);
    const secondCode = mail.latestCode(MEMBER_NORMAL);
    invitations = (await founder.json("/projects/pinsel/invitations")).body;
    check("the invitation list shows the new pending generation", invitations[0].generation === 3 && invitations[0].status === "pending");
    const accepted = await member.request("/auth/verify", { method: "POST", form: { code: secondCode } });
    check("the invited person accepts by code, is created and signed in", accepted.status === 303 && member.cookie.startsWith("__Host-zc-session="));
    const memberMe = (await member.json("/me")).body;
    check("the new person is a member of the project, with no hint of other projects", JSON.stringify(memberMe.projects) === JSON.stringify([{ id: "pinsel", name: "Pinsel", role: "member" }]) && memberMe.email === MEMBER_NORMAL);
    check("the invitation code is single use", (await guest.request("/auth/verify", { method: "POST", form: { code: secondCode } })).status === 400);
    check("inviting an active member is a 409 conflict", (await (async () => { await db.prepare("UPDATE team_invitations SET issued=issued-61").run(); return founder.request("/projects/pinsel/invite", { method: "POST", form: { email: MEMBER } }); })()).status === 409);

    // Guard: role per project, rechecked on every request; no membership hints.
    const members = await founder.json("/projects/pinsel/members");
    check("listMembers is admin only and includes email addresses", members.status === 200 && members.body.map(row => `${row.email}:${row.role}`).sort().join() === [`${FOUNDER}:admin`, `${MEMBER_NORMAL}:member`].sort().join());
    check("a member is refused admin pages (403); a guest gets 401", (await member.request("/projects/pinsel/members")).status === 403 && (await guest.request("/projects/pinsel/members")).status === 401);
    const otherProject = await member.request("/projects/second/content");
    const missingProject = await member.request("/projects/nowhere/content");
    check("a project the person is not in and a missing project look identical (404)", otherProject.status === 404 && missingProject.status === 404);
    check("the member reads Content through the guard and the Hosted Content authorizer", (await member.json("/projects/pinsel/content")).body.role === "member");
    const memberId = memberMe.userId, founderId = me.body.userId;

    // Roles: promote, demote, last-admin refusal enforced by the database per project.
    check("the founder cannot revoke themselves while the only admin (last-admin 409)", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: founderId, role: "revoked" } })).status === 409);
    check("the founder promotes the member to admin", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "admin" } })).status === 303);
    check("the new admin can now list members", (await member.request("/projects/pinsel/members")).status === 200);
    check("the founder demotes themselves while another admin exists", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: founderId, role: "member" } })).status === 303);
    check("the remaining admin cannot demote themselves (last admin per project)", (await member.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "member" } })).status === 409);
    check("the last-admin rule is per project: the founder is still the admin of the second project", (await founder.request("/projects/second/members")).status === 200);
    await member.request("/projects/pinsel/role", { method: "POST", form: { user: founderId, role: "admin" } });
    check("roles are restored: founder admin, member demoted by the founder", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "member" } })).status === 303
      && (await member.request("/projects/pinsel/members")).status === 403);
    check("an unknown role or user is a validation error", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "owner" } })).status === 400);

    // The member also joins the second project.
    await founder.request("/projects/second/invite", { method: "POST", form: { email: MEMBER } });
    const memberSecond = new Browser(a);
    check("the member joins a second project by a second invitation", (await memberSecond.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(MEMBER_NORMAL) } })).status === 303
      && (await member.json("/me")).body.projects.length === 2);

    // App access rows for the member in both projects (the authorization server writes these; seeded here).
    const now = Math.floor(Date.now() / 1000);
    for (const project of ["pinsel", "second"]) {
      const grant = `grant-${project}`;
      await db.batch([
        db.prepare("INSERT INTO team_oauth_grants(id,project_id,user_id,client_id,scopes,expires) VALUES(?,?,?,?,?,?)").bind(grant, project, memberId, "claude", "read propose", now + 2592000),
        db.prepare("INSERT INTO team_oauth_codes(digest,grant_id,redirect,scopes,challenge,expires) VALUES(?,?,?,?,?,?)").bind(`code-${project}`, grant, "https://claude.example.test/api/mcp/auth_callback", "read", "c", now + 60),
        db.prepare("INSERT INTO team_oauth_tokens(digest,grant_id,kind,family,scopes,expires) VALUES(?,?,?,?,?,?)").bind(`access-${project}`, grant, "access", `family-${project}`, "read", now + 900),
        db.prepare("INSERT INTO team_oauth_tokens(digest,grant_id,kind,family,scopes,expires) VALUES(?,?,?,?,?,?)").bind(`refresh-${project}`, grant, "refresh", `family-${project}`, "read", now + 2592000),
      ]);
    }
    const appRows = async (project) => (await db.prepare(`SELECT
 (SELECT count(*) FROM team_oauth_grants WHERE project_id=?1 AND user_id=?2) AS grants,
 (SELECT count(*) FROM team_oauth_codes c JOIN team_oauth_grants g ON g.id=c.grant_id WHERE g.project_id=?1) AS codes,
 (SELECT count(*) FROM team_oauth_tokens t JOIN team_oauth_grants g ON g.id=t.grant_id WHERE g.project_id=?1) AS tokens`).bind(project, memberId).first());
    check("the authorizer admits the member before revocation", (await a.fetch(`${ORIGIN}/projects/pinsel/content-as?user=${memberId}`)).status === 200);

    // Revocation: project access, grants, codes and tokens end at once; the global session survives elsewhere.
    check("the admin revokes the member from pinsel", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "revoked" } })).status === 303);
    const pinselRows = await appRows("pinsel"), secondRows = await appRows("second");
    check("the member's pinsel grants, codes and tokens are deleted; second's remain", pinselRows.grants === 0 && pinselRows.codes === 0 && pinselRows.tokens === 0
      && secondRows.grants === 1 && secondRows.codes === 1 && secondRows.tokens === 2);
    check("the revoked member's next pinsel request is a 404 with the same session", (await member.request("/projects/pinsel/content")).status === 404);
    check("the same global session still works for the second project", (await member.json("/projects/second/content")).body?.role === "member");
    check("Hosted Content's authorize callback refuses the revoked actor with HostedContentError forbidden", (await a.fetch(`${ORIGIN}/projects/pinsel/content-as?user=${memberId}`)).status === 403
      && JSON.parse(a.responses.at(-1).body).error === "forbidden");
    check("a revoked member cannot be promoted back; only a new invitation restores them", (await founder.request("/projects/pinsel/role", { method: "POST", form: { user: memberId, role: "member" } })).status === 409);

    // Google: connect-then-sign-in. Disabled endpoints answer 404 elsewhere (installation B).
    const secondTab = new Browser(a);
    secondTab.cookie = founder.cookie;
    const { confirmation } = (await founder.json("/account/confirm")).body;
    const concurrent = await secondTab.request("/auth/google", { method: "POST", form: { connect: "1", confirmation } });
    const connectStart = await founder.request("/auth/google", { method: "POST", form: { connect: "1", confirmation } });
    const authorization = connectStart.headers.get("Location");
    const authorizationUrl = new URL(authorization);
    check("connecting starts Authorization Code + PKCE S256 with openid email only and the exact callback", connectStart.status === 303
      && authorizationUrl.origin === "https://accounts.google.com" && authorizationUrl.searchParams.get("scope") === "openid email"
      && authorizationUrl.searchParams.get("code_challenge_method") === "S256" && authorizationUrl.searchParams.get("redirect_uri") === `${ORIGIN}/api/auth/callback/google`);
    const account = { sub: "google-founder", email: "Founder@Teams.test" };
    const connected = await Promise.all([
      founder.request(google.consent(authorization, account)),
      secondTab.request(google.consent(concurrent.headers.get("Location"), account)),
    ]);
    check("concurrent verified connections with case-insensitive email match link exactly once",
      connected.every(response => response.status === 303) && connected.map(response => response.headers.get("Location")).sort().join() === "/account,/account?google=failed"
      && (await founder.json("/me")).body.google === "connected"
      && (await db.prepare("SELECT count(*) AS n FROM account WHERE providerId='google' AND userId=?").bind(founderId).first()).n === 1);
    const expired = new Browser(a);
    const expiredStart = await signInStart(expired);
    await db.prepare("UPDATE verification SET expiresAt=datetime('now','-1 minute') WHERE identifier LIKE 'google-state:%'").run();
    const expiredResult = await expired.request(google.consent(expiredStart, account));
    check("expired Google state cannot start a session", !expired.cookie && expiredResult.headers.get("Location") === "/account?google=failed");
    const googleBrowser = new Browser(a);
    const signedIn = await googleBrowser.request(google.consent(await signInStart(googleBrowser), { sub: "google-founder", email: FOUNDER }));
    check("a later visit signs in with Google and lands on the requested same-origin path", signedIn.status === 303 && signedIn.headers.get("Location") === "/projects/pinsel/content"
      && googleBrowser.cookie.startsWith("__Host-zc-session=") && (await googleBrowser.json("/me")).body.email === FOUNDER && !googleBrowser.jar.has("__Host-zc-google"));
    const redirectBrowser = new Browser(a);
    const signedInUser = (await googleBrowser.json("/me")).body;
    check("Google keeps the same user and project roles", signedInUser.userId === founderId
      && JSON.stringify(signedInUser.projects) === JSON.stringify((await founder.json("/me")).body.projects));
    const openRedirect = await redirectBrowser.request(google.consent(await signInStart(redirectBrowser, "https://evil.test/x"), { sub: "google-founder", email: FOUNDER }));
    check("a hostile return path never becomes an open redirect", openRedirect.status === 303 && openRedirect.headers.get("Location") === "/");
    const attempt = async (account, cancel = false) => {
      const browser = new Browser(a);
      const location = await signInStart(browser);
      const binding = browser.jar.get("__Host-zc-google");
      const response = await browser.request(cancel ? google.cancel(location) : google.consent(location, account));
      return { response, browser, location, binding };
    };
    const starter = new Browser(a), victim = new Browser(a);
    const handedOver = google.consent(await signInStart(starter), { sub: "google-founder", email: FOUNDER });
    const csrf = await victim.request(handedOver);
    check("a callback URL opened in another browser (login CSRF) cannot start a session", victim.cookie === "" && csrf.headers.get("Location") === "/account?google=failed");
    const otherAccount = await attempt({ sub: "google-someone-else", email: FOUNDER });
    check("a different Google account (subject mismatch) cannot start a session", otherAccount.response.headers.get("Location") === "/account?google=failed" && otherAccount.browser.cookie === "");
    const otherEmail = await attempt({ sub: "google-founder", email: "other@teams.test" });
    check("the connected subject with a different email cannot start a session", otherEmail.browser.cookie === "" && otherEmail.response.headers.get("Location") === "/account?google=failed");
    const unverified = await attempt({ sub: "google-founder", email: FOUNDER, emailVerified: false });
    check("an unverified Google email cannot start a session", unverified.browser.cookie === "");
    const cancelled = await attempt(null, true);
    check("a cancelled prompt cannot start a session", cancelled.response.headers.get("Location") === "/account?google=failed" && cancelled.browser.cookie === "");
    // Even with the original browser binding restored, the consumed state of the cancelled flow cannot be reused.
    cancelled.browser.jar.set("__Host-zc-google", cancelled.binding);
    await cancelled.browser.request(google.consent(cancelled.location, { sub: "google-founder", email: FOUNDER }));
    check("the cancelled flow's state cannot be replayed", cancelled.browser.cookie === "");
    check("starting a Google sign-in while signed in is refused", (await founder.request("/auth/google", { method: "POST", form: { connect: "0" } })).headers.get("Location") === "/account?google=failed");

    // A revoked member cannot start a session by Google or by code.
    check("neither a client flag nor another member's confirmation can start a connection",
      (await member.request("/auth/google", { method: "POST", form: { connect: "1" } })).headers.get("Location") === "/account?google=failed"
      && (await member.request("/auth/google", { method: "POST", form: { connect: "1", confirmation } })).headers.get("Location") === "/account?google=failed");
    const memberConfirmation = (await member.json("/account/confirm")).body.confirmation;
    const memberConnect = (await member.request("/auth/google", { method: "POST", form: { connect: "1", confirmation: memberConfirmation } })).headers.get("Location");
    await member.request(google.consent(memberConnect, { sub: "google-member", email: MEMBER_NORMAL }));
    check("the member (still active in the second project) connects Google", (await member.json("/me")).body.google === "connected");
    await founder.request("/projects/second/role", { method: "POST", form: { user: memberId, role: "revoked" } });
    check("revoked everywhere, the member's sessions are deleted", (await member.request("/me")).status === 401 && (await memberSecond.request("/me")).status === 401);
    const revokedGoogle = await attempt({ sub: "google-member", email: MEMBER_NORMAL });
    check("a revoked member cannot start a session with Google", revokedGoogle.browser.cookie === "" && revokedGoogle.response.headers.get("Location") === "/account?google=failed");
    const before = mail.messages.length;
    await guest.request("/auth/code", { method: "POST", form: { email: MEMBER } });
    check("a revoked member gets no sign-in code, behind the same public answer", mail.messages.length === before && a.responses.at(-1).status === 303);

    // Profile and sign-out.
    check("profile update validates and saves the display name", (await founder.request("/account/profile", { method: "POST", form: { name: "  Founding Admin " } })).status === 303
      && (await founder.json("/me")).body.name === "Founding Admin" && (await founder.request("/account/profile", { method: "POST", form: { name: "" } })).status === 400);
    const signedOut = await googleBrowser.request("/auth/signout", { method: "POST" });
    check("sign-out deletes the session and clears the cookie", signedOut.status === 303 && /Max-Age=0/.test(signedOut.headers.getSetCookie()[0]) && googleBrowser.cookie === "");
    const forged = new Browser(a);
    forged.cookie = founder.cookie.replace(/\.[A-Za-z0-9_-]+$/, "." + "A".repeat(43));
    check("a cookie with a forged signature is refused", (await forged.request("/me")).status === 401);

    // Audit rows: actor, subject, project, event, time.
    const audit = (await founder.json("/projects/pinsel/audit")).body;
    const events = new Set(audit.map(row => row.event));
    for (const event of ["project-created", "invitation-issued", "invitation-cancelled", "invitation-resent", "invitation-accepted", "role-admin", "role-member", "role-revoked", "app-grants-revoked"])
      check(`audit records ${event} for the project`, events.has(event));
    const global = new Set((await db.prepare("SELECT event FROM team_audit WHERE project_id IS NULL").all()).results.map(row => row.event));
    for (const event of ["installation-bootstrap", "login-code", "login-google", "google-connected"]) check(`audit records ${event}`, global.has(event));
    check("every audit row names actor, subject, event and time", audit.every(row => row.actor && row.subject && row.event && Number.isInteger(row.recorded) && row.projectId === "pinsel"));
    const revokedRow = audit.find(row => row.event === "role-revoked");
    check("the revocation row names the admin as actor and the member as subject", revokedRow.actor === founderId && revokedRow.subject === memberId);
    founderCookie = founder.cookie;
    allResponses.push(...a.responses);
  } finally { await a.dispose(); }

  // Rotating AUTH_SECRET signs everyone out (same D1 state, new secret); BOOTSTRAP_EMAIL is gone after enrollment.
  const enrolledEnv = { ...envA };
  delete enrolledEnv.BOOTSTRAP_EMAIL;
  a = await startRuntime({ persist: join(root, "a"), env: { ...enrolledEnv, AUTH_SECRET: SECRET.replace("proof", "rotate") }, mail, outbound, script: scriptA });
  try {
    const browser = new Browser(a);
    browser.cookie = founderCookie;
    check("rotating AUTH_SECRET signs everyone out", (await browser.request("/me")).status === 401);
    check("after enrollment the installation is ready without BOOTSTRAP_EMAIL", (await a.fetch(`${ORIGIN}/ready`)).status === 204);
    allResponses.push(...a.responses);
  } finally { await a.dispose(); }

  // ---- Installation B: Pinsel's configuration — bootstrap-only, Google not configured.
  const scriptB = await bundle({ projectCreation: "bootstrap-only", bootstrapProject: { id: "pinsel", name: "Pinsel" } });
  const b = await startRuntime({ persist: join(root, "b"), env: { ...baseEnv, BOOTSTRAP_EMAIL: FOUNDER }, mail, outbound, script: scriptB });
  evidence.runtimes.push("B bootstrap-only");
  try {
    await applyTeamsMigrations(await b.db());
    const founder = new Browser(b);
    await founder.request("/auth/code", { method: "POST", form: { email: FOUNDER } });
    await founder.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(FOUNDER) } });
    check("bootstrap-only: the founder is admin of the single fixed project", JSON.stringify((await founder.json("/me")).body.projects) === JSON.stringify([{ id: "pinsel", name: "Pinsel", role: "admin" }]));
    check("bootstrap-only: nobody can create another project", (await founder.request("/projects", { method: "POST", form: { id: "extra", name: "Extra" } })).status === 403);
    check("without GOOGLE_CLIENT_ID/SECRET the Google endpoints answer 404 and codes keep working",
      (await founder.request("/auth/google", { method: "POST", form: { connect: "1" } })).status === 404 && (await b.fetch(`${ORIGIN}/api/auth/callback/google?state=x&code=y`)).status === 404
      && (await founder.json("/me")).body.google === "disabled");
    allResponses.push(...b.responses);
  } finally { await b.dispose(); }

  // ---- Installation C: any-verified-user, no bootstrap project.
  const scriptC = await bundle({ projectCreation: "any-verified-user" });
  const c = await startRuntime({ persist: join(root, "c"), env: { ...baseEnv, BOOTSTRAP_EMAIL: FOUNDER }, mail, outbound, script: scriptC });
  evidence.runtimes.push("C any-verified-user");
  try {
    await applyTeamsMigrations(await c.db());
    const founder = new Browser(c), third = new Browser(c);
    await founder.request("/auth/code", { method: "POST", form: { email: FOUNDER } });
    await founder.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(FOUNDER) } });
    check("an installation without a bootstrap project is ready with only its founder", (await founder.json("/me")).body.projects.length === 0 && (await c.fetch(`${ORIGIN}/ready`)).status === 204);
    check("the founder creates a project", (await founder.request("/projects", { method: "POST", form: { id: "alpha", name: "Alpha" } })).status === 303);
    await founder.request("/projects/alpha/invite", { method: "POST", form: { email: THIRD } });
    await third.request("/auth/verify", { method: "POST", form: { code: mail.latestCode(THIRD) } });
    check("any verified member may create a project and becomes its admin", (await third.request("/projects", { method: "POST", form: { id: "beta", name: "Beta" } })).status === 303
      && (await third.json("/me")).body.projects.find(project => project.id === "beta")?.role === "admin");
    allResponses.push(...c.responses);
  } finally { await c.dispose(); }

  // No code, token or secret ever appears in a response, and nothing left the process except the simulated Google.
  const codes = mail.messages.map(message => message.code);
  const leaked = allResponses.filter(response => codes.some(code => response.body.includes(code) || response.headers.includes(code)) || response.body.includes(SECRET) || response.body.includes(GOOGLE.clientSecret));
  check("no code, secret or client secret appears in any response body or header", leaked.length === 0);
  check("every protected or redirect response is private and no-store", allResponses.filter(response => response.status === 303 || response.status === 401 || response.status === 403).every(response => response.headers.includes("cache-control: private, no-store, no-transform")));
  check("no outbound request other than the simulated Google token and key endpoints was attempted", outbound.blocked.length === 0
    && google.requests.every(request => ["https://oauth2.googleapis.com/token", "https://www.googleapis.com/oauth2/v3/certs"].includes(request.url)) && google.requests.length > 0);
  const report = { runtime: "local workerd through Miniflare, local D1", runtimes: evidence.runtimes, checks: evidence.checks.length, outboundBlocked: outbound.blocked, googleRequests: google.requests.length, mailMessages: mail.messages.length, list: evidence.checks };
  await writeFile(join(root, "teams-proof-report.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = await runTeamsProof({ directory: process.argv[2] });
  console.log(`Hosted teams proof passed: ${report.checks} checks on ${report.runtime} (${report.runtimes.join("; ")}); ${report.googleRequests} simulated Google requests; ${report.outboundBlocked.length} blocked outbound requests.`);
}
