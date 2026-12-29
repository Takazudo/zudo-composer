// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { applyTeamsCredentialMigrations, applyTeamsMigrations } from "../migrations";
import { createMemoryMailSink, createSimulatedGoogle, type SimulatedGoogleAccount } from "../testing";
import type { HostedTeamsEnv, TeamsD1Database, TeamsD1Statement } from "../types";
import { pkceChallenge, randomToken } from "../crypto";
import { createOAuthServer } from "../oauth";
import { CONSOLE_CSP, CONSOLE_CSP_GOOGLE, createTeamsConsole, html, teamViews, teamsConsoleLabels, type ConsoleViewContext, type TeamsConsoleOptions } from "../console/index";

const ORIGIN = "https://cms.console.test";
const SECRET = "console-test-secret-0123456789abcdefghij";
const FOUNDER = "founder@console.test";
const MEMBER = "member@console.test";
const HOSTILE = `<img src=x onerror="alert(1)">'&\``;

/** A D1-shaped adapter over node:sqlite: enough of the binding for the console's statements, batches atomic. */
function sqliteD1(): TeamsD1Database {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  type Bound = TeamsD1Statement & { sql: string; params: unknown[] };
  const exec = (sql: string, params: unknown[]) => {
    // Cloudflare D1 refuses more than 100 bound parameters in one statement.
    if (params.length > 100) throw new Error("D1_ERROR: too many SQL variables");
    const statement = db.prepare(sql);
    const values = params.map(value => value === undefined ? null : value) as (string | number | null)[];
    if (statement.columns().length) {
      const rows = statement.all(...values) as Record<string, unknown>[];
      return { rows: rows.map(row => ({ ...row })), changes: Number((db.prepare("SELECT changes() AS c").get() as { c: number }).c) };
    }
    return { rows: [], changes: Number(statement.run(...values).changes) };
  };
  const make = (sql: string, params: unknown[] = []): Bound => ({
    sql, params,
    bind: (...values: unknown[]) => make(sql, values),
    first: async <T>() => (exec(sql, params).rows[0] ?? null) as T | null,
    all: async <T>() => ({ results: exec(sql, params).rows as T[] }),
    run: async () => ({ meta: { changes: exec(sql, params).changes } }),
  });
  return {
    prepare: sql => make(sql),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = (statements as Bound[]).map(statement => { const result = exec(statement.sql, statement.params); return { results: result.rows, meta: { changes: result.changes } }; });
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function setup(options: TeamsConsoleOptions = {}) {
  const mail = createMemoryMailSink();
  const DB = sqliteD1();
  await applyTeamsMigrations(DB);
  const env: HostedTeamsEnv = { DB, MAIL: mail.binding, AUTH_ORIGIN: ORIGIN, AUTH_SECRET: SECRET, BOOTSTRAP_EMAIL: FOUNDER };
  const console = createTeamsConsole({ bootstrapProject: { id: "pinsel", name: "Pinsel" }, ...options });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
  async function request(path: string, init: { method?: string; form?: Record<string, string>; cookie?: string; origin?: string | null; timeZone?: string } = {}) {
    const headers: Record<string, string> = {};
    if (init.cookie) headers.Cookie = init.cookie;
    if (init.form) headers["Content-Type"] = "application/x-www-form-urlencoded";
    if ((init.method ?? "GET") !== "GET" && init.origin !== null) headers.Origin = init.origin ?? ORIGIN;
    const sent = new Request(ORIGIN + path, { method: init.method ?? "GET", headers, body: init.form ? new URLSearchParams(init.form).toString() : undefined });
    // Cloudflare tells a Worker where the reader is.
    if (init.timeZone) Object.assign(sent, { cf: { timezone: init.timeZone } });
    const response = await console.fetch(sent, env, ctx);
    return { response, text: await response.text() };
  }
  const post = (path: string, form: Record<string, string>, cookie?: string) => request(path, { method: "POST", form, cookie });
  async function signIn(email: string) {
    await post("/signin/code", { email });
    await Promise.all(pending.splice(0));
    const code = mail.latestCode(email);
    const { response } = await post("/signin/verify", { code: code ?? "" });
    return { response, cookie: response.headers.getSetCookie()[0]?.split(";")[0] ?? "" };
  }
  return { env, mail, console, request, post, signIn, pending };
}

const account = { sub: "a-stable-subject", email: FOUNDER.toUpperCase() };
async function linkFixture(options: TeamsConsoleOptions = {}) {
  const provider = await createSimulatedGoogle({ clientId: "client", clientSecret: "secret" });
  const t = await setup({ ...options, fetch: request => provider.fetch(request) });
  Object.assign(t.env, { GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" });
  const founder = await t.signIn(FOUNDER);
  const snapshot = async () => Promise.all(["user", "account", "session", "team_project_members", "team_invitations", "team_audit"]
    .map(table => t.env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
  async function start(identity: SimulatedGoogleAccount | null = account, back = "/settings", session?: string) {
    const settings = session && (await t.request("/settings", { cookie: session })).text;
    const confirmation = settings && /name="confirmation" value="([^"]+)"/.exec(settings)?.[1];
    const { response } = await t.post(session ? "/settings/google" : "/signin/google", { back, action: "connect", confirmation: confirmation ?? "" }, session);
    const binding = response.headers.getSetCookie()[0].split(";")[0];
    const target = response.headers.get("Location")!;
    const callback = identity ? provider.consent(target, identity) : provider.cancel(target);
    const result = await t.request(new URL(callback).pathname + new URL(callback).search, { cookie: [binding, session].filter(Boolean).join("; ") });
    return result.response;
  }
  async function candidate(identity = account, back = "/settings") {
    const response = await start(identity, back);
    expect(response.headers.get("Location")).toBe("/signin/link");
    expect(response.headers.getSetCookie().some(value => value.startsWith("__Host-zc-session="))).toBe(false);
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("__Host-zc-link="))!.split(";")[0];
    const page = await t.request("/signin/link", { cookie });
    const attempt = /name="attempt" value="([a-f0-9]{32})"/.exec(page.text)![1];
    const post = (action: string, code = "", extra = {}) => t.post("/signin/link", { attempt, action, code, ...extra }, cookie);
    const send = async () => {
      const result = await post("send");
      expect(result.response.headers.get("Location")).toBe("/signin/link?sent=1");
      await Promise.all(t.pending.splice(0));
    };
    return { cookie, attempt, page, post, send };
  }
  return { ...t, founder, snapshot, start, candidate, provider };
}

describe("hosted provider linking", () => {
  it.each(["en", "ja"] as const)("marks only Google connection mail in the %s console", async locale => {
    const t = await linkFixture({ locale });
    await t.signIn(FOUNDER);
    await t.post("/projects/pinsel/invite", { email: MEMBER }, t.founder.cookie);
    const flow = await t.candidate();
    await flow.send();
    const ordinary = { email: FOUNDER, code: expect.stringMatching(/^[a-f0-9]{32}$/), origin: ORIGIN };
    expect(t.mail.messages).toStrictEqual([
      ordinary, ordinary, { ...ordinary, email: MEMBER }, { ...ordinary, purpose: "google-link" },
    ]);
  });

  it("requires the matching browser, a fresh scoped code and explicit consent, then signs in once", async () => {
    const t = await linkFixture({ locale: "ja" });
    const before = await t.snapshot();
    const flow = await t.candidate(account, "/content?tab=recent");
    expect(flow.page.text).toContain("登録済みのアカウントにGoogleを接続しますか");
    expect(flow.page.text).not.toContain(account.sub);
    expect(flow.page.response.headers.get("Cache-Control")).toContain("no-store");
    expect(flow.page.response.headers.get("Content-Security-Policy")).toBe(CONSOLE_CSP);
    expect((await t.request("/signin/link", { method: "POST", form: { action: "send", attempt: flow.attempt }, cookie: flow.cookie, origin: null })).response.status).toBe(403);
    expect((await flow.post("send", "", { attempt: "other" })).response.status).toBe(400);
    expect(t.mail.messages).toHaveLength(1);
    await flow.send();
    await flow.send();
    expect(t.mail.messages).toHaveLength(2);
    const code = t.mail.latestCode(FOUNDER)!;
    expect((await t.post("/signin/verify", { code })).response.status).toBe(400);
    expect((await flow.post("confirm", "a".repeat(32))).response.status).toBe(400);
    expect((await t.post("/signin/link", { attempt: flow.attempt, action: "confirm", code })).response.headers.get("Location")).toBe("/signin?google=expired");
    expect((await t.request("/signin/link", { cookie: flow.cookie + "; " + flow.cookie })).response.headers.get("Location")).toBe("/signin?google=expired");
    expect(await t.snapshot()).toEqual(before);
    const results = await Promise.all([flow.post("confirm", code), flow.post("confirm", code)]);
    expect(results.filter(result => result.response.headers.get("Location") === "/content?tab=recent")).toHaveLength(1);
    const after = await t.snapshot();
    expect(after[0]).toEqual(before[0]);
    expect(after[1].results).toMatchObject([{ userId: (before[0].results![0] as { id: string }).id, accountId: account.sub, providerId: "google" }]);
    expect(after[2].results).toHaveLength(2);
    expect(after.slice(3, 5)).toEqual(before.slice(3, 5));
    expect(after[5].results!.slice(-2)).toMatchObject([{ event: "google-connected" }, { event: "login-code" }]);
    expect((await flow.post("confirm", code)).response.headers.get("Location")).toBe("/signin?google=expired");
    expect(await t.snapshot()).toEqual(after);
    expect((await t.start()).headers.get("Location")).toBe("/settings");
    expect(t.mail.messages).toHaveLength(2);
  });

  it("rejects other attempts, cancellation, expired state and ordinary login codes", async () => {
    const t = await linkFixture();
    const before = await t.snapshot();
    const first = await t.candidate();
    await first.send();
    const proof = t.mail.latestCode(FOUNDER)!;
    const second = await t.candidate({ ...account, sub: "other" }, "https://elsewhere.test/");
    expect((await second.post("confirm", proof)).response.status).toBe(400);
    expect((await second.post("cancel")).response.headers.get("Location")).toBe("/signin?back=%2F");
    expect((await first.post("cancel")).response.headers.get("Location")).toBe("/signin?back=%2Fsettings");
    expect((await first.post("confirm", proof)).response.headers.get("Location")).toBe("/signin?google=expired");
    await t.env.DB.prepare("UPDATE team_codes SET expires=unixepoch()-1").run();
    const third = await t.candidate();
    await t.post("/signin/code", { email: FOUNDER });
    await Promise.all(t.pending);
    const ordinary = t.mail.latestCode(FOUNDER)!;
    expect((await third.post("confirm", ordinary)).response.status).toBe(400);
    await t.env.DB.prepare("UPDATE verification SET expiresAt=datetime('now','-1 second')").run();
    expect((await third.post("send")).response.headers.get("Location")).toBe("/signin?google=expired");
    expect(await t.snapshot()).toEqual(before);
    expect((await t.post("/signin/verify", { code: ordinary })).response.status).toBe(303);
  });

  it("rechecks the member and verification lifetime after sending the code", async () => {
    const t = await linkFixture();
    const flow = await t.candidate();
    await flow.send();
    const code = t.mail.latestCode(FOUNDER)!;
    await t.env.DB.prepare("UPDATE user SET emailVerified=0").run();
    const changed = await t.snapshot();
    expect((await flow.post("confirm", code)).response.status).toBe(400);
    expect(await t.snapshot()).toEqual(changed);
    await t.env.DB.prepare("UPDATE user SET emailVerified=1").run();
    await t.env.DB.prepare("UPDATE team_codes SET expires=unixepoch()-1").run();
    const expired = await t.snapshot();
    expect((await flow.post("confirm", code)).response.status).toBe(400);
    expect(await t.snapshot()).toEqual(expired);
  });

  it("keeps invitations, unknown addresses, changed claims and conflicting links private", async () => {
    const t = await linkFixture();
    await t.post("/projects/pinsel/invite", { email: MEMBER }, t.founder.cookie);
    const before = await t.snapshot();
    const invited = await t.candidate({ ...account, email: MEMBER });
    await invited.send();
    expect((await invited.post("confirm", t.mail.latestCode(MEMBER)!)).response.status).toBe(400);
    const unknown = await t.candidate({ ...account, email: "unknown@console.test" });
    await unknown.send();
    expect(t.mail.messages).toHaveLength(2);
    expect(await t.snapshot()).toEqual(before);
    const pending = await t.candidate();
    await pending.send();
    const proof = t.mail.latestCode(FOUNDER)!;
    expect((await t.start({ ...account, sub: "another" }, "/", t.founder.cookie)).headers.get("Location")).toContain("notice=google-connected");
    const linked = await t.snapshot();
    expect((await pending.post("confirm", proof)).response.status).toBe(400);
    const conflict = await t.candidate();
    await conflict.send();
    expect((await conflict.post("confirm", proof)).response.status).toBe(400);
    const changedEmail = await t.candidate({ sub: "another", email: MEMBER });
    await changedEmail.send();
    expect(t.mail.messages).toHaveLength(3);
    expect(await t.snapshot()).toEqual(linked);
  });

  it("rejects denied or unverifiable callbacks and distinguishes a Settings failure", async () => {
    const t = await linkFixture();
    const before = await t.snapshot();
    for (const identity of [null, { ...account, emailVerified: false }, { ...account, email: "" }, { ...account, sub: "" }]) {
      const response = await t.start(identity);
      expect(response.headers.get("Location")).toBe("/google-failed?back=%2Fsettings");
      expect(response.headers.getSetCookie()).toHaveLength(1);
    }
    const settings = await t.start({ ...account, email: MEMBER }, "/", t.founder.cookie);
    expect(settings.headers.get("Location")).toBe("/google-failed");
    expect((await t.request("/settings?google=failed", { cookie: t.founder.cookie })).text).toContain(teamsConsoleLabels.googleConnectFailed);
    expect((await t.request("/signin?google=failed")).text).toContain(teamsConsoleLabels.googleFailed);
    expect(await t.snapshot()).toEqual(before);
  });
});

describe("teams console html", () => {
  it("escapes every interpolation and never double-escapes nested markup", () => {
    const inner = html`<b>${HOSTILE}</b>`;
    const out = html`<p title="${HOSTILE}">${inner}${[HOSTILE, null, false, 3]}</p>`.toString();
    expect(out).toBe(`<p title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;&#96;"><b>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;&#96;</b>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;&#96;3</p>`);
  });

  it("renders every default view without scripts, style elements, style attributes or unescaped input", () => {
    const context: ConsoleViewContext = { labels: teamsConsoleLabels, locale: "en", href: path => path, stylesheetHref: "/console.css" };
    const viewer = { userId: "a".repeat(32), email: "x@y.test", name: HOSTILE, sessionId: "s" };
    const project = { id: "pinsel", name: HOSTILE, role: "admin" as const };
    const member = { userId: "b".repeat(32), name: HOSTILE, email: HOSTILE, role: "member" as const, google: true };
    const errors = [{ message: HOSTILE, field: "email" }];
    const bodies = [
      teamViews.signIn({ sent: true, google: true, errors, notice: HOSTILE, values: { email: HOSTILE } }, context),
      teamViews.dashboard({ viewer, projects: [{ ...project, editorHref: "/editor" }], canCreateProject: true, errors, notice: null, values: { id: HOSTILE, name: HOSTILE } }, context),
      teamViews.settings({ viewer, google: "available", connectedApps: [{ id: "c", name: HOSTILE, projectId: "pinsel", scopes: [HOSTILE], lastUsed: 0, expires: null, revokeAction: "/apps/c/revoke" }], errors, notice: null, values: {} }, context),
      teamViews.members({ viewer, project, members: [member], invitations: [{ id: "c".repeat(32), email: HOSTILE, generation: 1, issuerName: HOSTILE, expires: 0, status: "pending", handoff: "accepted" }], errors, notice: null, values: { email: HOSTILE } }, context),
      teamViews.confirmRevoke({ viewer, project, member }, context),
      teamViews.audit({ viewer, project, entries: [{ id: 1, recorded: 0, event: HOSTILE, actor: HOSTILE, subject: HOSTILE }], olderHref: "/x?before=1", newestHref: null }, context),
      teamViews.refusal({ viewer, status: 403 }, context),
      teamViews.consent({ action: "/oauth/authorize?x=1", clientId: HOSTILE, project, person: { name: HOSTILE, email: HOSTILE }, resource: HOSTILE, scopes: [{ scope: HOSTILE, description: HOSTILE }], message: HOSTILE }, context),
      teamViews.oauthMessage({ title: HOSTILE, message: HOSTILE }, context),
      teamViews.connections({ person: { name: HOSTILE, email: HOSTILE }, connectedApps: [{ id: HOSTILE, name: HOSTILE, projectId: "pinsel", projectName: HOSTILE, scopes: ["read"], lastUsed: null, expires: 0, revokeAction: "/settings/apps" }], revoked: true }, context),
    ];
    for (const body of bodies) {
      const page = teamViews.document({ title: HOSTILE, body, viewer, nav: "projects" }, context).toString();
      expect(page).not.toContain("<img");
      expect(page).not.toMatch(/<script|<style/i);
      // An attribute named style or on* anywhere, skipping quoted values (which hold the escaped hostile text).
      expect(page).not.toMatch(/<[a-z]+(?:\s+[a-z-]+(?:="[^"]*")?)*\s+(?:style|on[a-z]+)=/i);
      expect(page).toContain("&lt;img src=x");
    }
    expect(bodies[0].toString()).toMatch(/<h2 id="error-summary-title"[^>]*tabindex="-1" autofocus>/);
    expect(bodies[0].toString()).toContain(`href="#email"`);
  });

  it("refuses a hostile connected-app revoke target", () => {
    const context: ConsoleViewContext = { labels: teamsConsoleLabels, locale: "en", href: path => path, stylesheetHref: "/console.css" };
    const viewer = { userId: "a".repeat(32), email: "x@y.test", name: "X", sessionId: "s" };
    const out = teamViews.settings({ viewer, google: "disabled", connectedApps: [{ id: "c", name: "App", projectId: "p", scopes: ["read"], lastUsed: null, expires: null, revokeAction: "//evil.test/x" }], errors: [], notice: null, values: {} }, context).toString();
    expect(out).not.toContain("evil.test");
    expect(out).not.toContain(teamsConsoleLabels.googleTitle);
  });
});

describe("teams console routes", () => {
  it("serves private, CSP-protected pages and answers sign-in requests uniformly", async () => {
    const t = await setup();
    const { response, text } = await t.request("/signin");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toBe(CONSOLE_CSP);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store, no-transform");
    // PRIVATE_HEADERS' policy: no-referrer would make browsers send `Origin: null` on form posts, which the write check refuses.
    expect(response.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(text).not.toContain(`name="referrer"`);
    expect(text).toContain(`<link rel="stylesheet" href="/console.css">`);
    expect(text).not.toContain(teamsConsoleLabels.signInWithGoogle);
    expect(text).not.toContain("google-setup");
    expect((await t.request("/signin/code", { method: "POST", form: { email: FOUNDER }, origin: null })).response.status).toBe(403);
    expect((await t.request("/signin/code", { method: "POST", form: { email: FOUNDER }, origin: "https://evil.test" })).response.status).toBe(403);
    const stranger = await t.post("/signin/code", { email: "stranger@console.test" });
    const founder = await t.post("/signin/code", { email: FOUNDER });
    expect([stranger.response.status, founder.response.status]).toEqual([303, 303]);
    expect(stranger.response.headers.get("Location")).toBe(founder.response.headers.get("Location"));
    // Only the bootstrap address gets a code, and its mail handoff runs through waitUntil, not the response.
    expect(t.pending).toHaveLength(1);
    await Promise.all(t.pending.splice(0));
    expect(t.mail.messages.map(message => message.email)).toEqual([FOUNDER]);
    const invalid = await t.post("/signin/code", { email: "not-an-address" });
    expect(invalid.response.status).toBe(400);
    expect(invalid.text).toContain(`href="#email"`);
    const wrong = await t.post("/signin/verify", { code: "0".repeat(32) });
    expect(wrong.response.status).toBe(400);
    expect(wrong.text).toContain(`aria-invalid="true"`);
    expect(wrong.text).toContain(teamsConsoleLabels.codeInvalid);
    expect((await t.request("/")).response.headers.get("Location")).toBe("/signin");
    Object.assign(t.env, { GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" });
    const withGoogle = await t.request("/signin");
    expect(withGoogle.text).toContain(teamsConsoleLabels.signInWithGoogle);
    expect(withGoogle.response.headers.get("Content-Security-Policy")).toBe(CONSOLE_CSP_GOOGLE);
    expect(CONSOLE_CSP_GOOGLE).toContain("form-action 'self' https://accounts.google.com;");
  });

  it("bootstraps, invites, accepts, changes roles, revokes and audits with the right status codes", async () => {
    const t = await setup();
    const founder = await t.signIn(FOUNDER);
    expect(founder.response.status).toBe(303);
    expect(founder.response.headers.get("Location")).toBe("/?notice=project-created");
    const dashboard = await t.request("/", { cookie: founder.cookie });
    expect(dashboard.text).toContain("Pinsel");
    expect(dashboard.text).toContain(teamsConsoleLabels.roleAdmin);
    expect(dashboard.text).not.toContain(teamsConsoleLabels.createProjectTitle);
    expect((await t.request("/signin", { cookie: founder.cookie })).response.headers.get("Location")).toBe("/");

    expect((await t.post("/projects/pinsel/invite", { email: "nope" }, founder.cookie)).response.status).toBe(400);
    const invited = await t.post("/projects/pinsel/invite", { email: MEMBER }, founder.cookie);
    expect(invited.response.status).toBe(303);
    expect(invited.response.headers.get("Location")).toBe("/projects/pinsel/members?notice=invited#invitations");
    const again = await t.post("/projects/pinsel/invite", { email: MEMBER }, founder.cookie);
    expect(again.response.status).toBe(409);
    expect(again.text).toContain(teamsConsoleLabels.tooSoon);
    const members = await t.request("/projects/pinsel/members", { cookie: founder.cookie });
    expect(members.text).toContain(MEMBER);
    expect(members.text).toContain(`name="generation" value="1"`);

    const code = t.mail.latestCode(MEMBER)!;
    const accepted = await t.post("/signin/verify", { code });
    expect(accepted.response.headers.get("Location")).toBe("/?notice=joined");
    const memberCookie = accepted.response.headers.getSetCookie()[0].split(";")[0];
    expect((await t.request("/", { cookie: memberCookie })).text).toContain(teamsConsoleLabels.roleMember);
    expect((await t.request("/projects/pinsel/members", { cookie: memberCookie })).response.status).toBe(403);
    expect((await t.request("/projects/pinsel/audit", { cookie: memberCookie })).response.status).toBe(403);
    expect((await t.request("/projects/other/members", { cookie: founder.cookie })).response.status).toBe(404);

    const userId = (await t.env.DB.prepare("SELECT id FROM user WHERE email=?").bind(MEMBER).first<{ id: string }>())!.id;
    expect((await t.request("/projects/pinsel/members", { cookie: founder.cookie })).text).toContain(`value="${userId}"`);
    const founderId = (await t.env.DB.prepare("SELECT id FROM user WHERE email=?").bind(FOUNDER).first<{ id: string }>())!.id;
    const lastAdmin = await t.post("/projects/pinsel/role", { user: founderId, role: "member" }, founder.cookie);
    expect(lastAdmin.response.status).toBe(409);
    expect(lastAdmin.text).toContain(teamsConsoleLabels.lastAdmin);
    expect((await t.post("/projects/pinsel/role", { user: userId, role: "revoked" }, founder.cookie)).response.status).toBe(400);
    const promoted = await t.post("/projects/pinsel/role", { user: userId, role: "admin" }, founder.cookie);
    expect(promoted.response.status).toBe(303);
    expect((await t.post("/projects/pinsel/role", { user: userId, role: "member" }, founder.cookie)).response.status).toBe(303);

    const confirm = await t.request(`/projects/pinsel/members/${userId}/revoke`, { cookie: founder.cookie });
    expect(confirm.response.status).toBe(200);
    expect(confirm.text).toContain(`action="/projects/pinsel/revoke"`);
    expect((await t.request(`/projects/pinsel/members/${userId}/revoke`, { method: "POST", form: {}, cookie: founder.cookie })).response.status).toBe(405);
    const revoked = await t.post("/projects/pinsel/revoke", { user: userId }, founder.cookie);
    expect(revoked.response.status).toBe(303);
    expect((await t.request("/", { cookie: memberCookie })).response.headers.get("Location")).toBe("/signin");

    const audit = await t.request("/projects/pinsel/audit", { cookie: founder.cookie });
    expect(audit.text).toContain(`founder (${FOUNDER})`);
    expect(audit.text).toContain(`member (${MEMBER})`);
    for (const event of ["project-created", "invitation-issued", "invitation-accepted", "role-admin", "role-revoked"]) expect(audit.text).toContain(teamsConsoleLabels.events[event]);

    const signedOut = await t.request("/signout", { method: "POST", cookie: founder.cookie });
    expect(signedOut.response.status).toBe(303);
    expect(signedOut.response.headers.get("Location")).toBe("/signin");
    expect((await t.request("/settings", { cookie: founder.cookie })).response.status).toBe(303);
  });

  for (const locale of ["en", "ja"] as const) for (const enabled of [false, true]) {
    it(`keeps Settings readable but fences stale profile and app mutations in ${locale} (passwords ${enabled})`, async () => {
      let calls = 0;
      const t = await setup({
        basePath: "/team", locale,
        passwords: enabled ? { mailPurpose: "password-set", hash: async () => "", verify: async () => false } : undefined,
        revokeConnectedApp: async () => { calls++; return false; },
      });
      if (enabled) await applyTeamsCredentialMigrations(t.env.DB);
      await t.post("/team/signin/code", { email: FOUNDER });
      await Promise.all(t.pending);
      const signed = await t.post("/team/signin/verify", { code: t.mail.latestCode(FOUNDER)! });
      const cookie = signed.response.headers.getSetCookie()[0].split(";")[0];
      const save = (name: string) => t.post("/team/settings/profile", { name }, cookie);
      const revoke = () => t.post("/team/settings/apps/revoke", { grant: "f".repeat(32) }, cookie);
      expect((await save("First")).response.status).toBe(303);
      expect((await revoke()).response.status).toBe(409);
      await t.env.DB.prepare("UPDATE session SET createdAt=datetime('now','-301 seconds')").run();
      const read = await t.request("/team/settings", { cookie });
      expect(read.response.status).toBe(200);
      expect(read.text).toContain("First");
      expect(read.text).not.toContain('action="/team/settings/profile"');
      expect((await save("Later")).response.status).toBe(403);
      expect((await revoke()).response.status).toBe(403);
      expect(calls).toBe(1);
      expect(await t.env.DB.prepare("SELECT name FROM user").first()).toEqual({ name: "First" });
      await t.env.DB.prepare("UPDATE session SET expiresAt=datetime('now','-1 second')").run();
      expect((await save("Expired")).response.headers.get("Location")).toBe("/team/signin");
      expect((await revoke()).response.headers.get("Location")).toBe("/team/signin");
      expect(calls).toBe(1);
    });
  }

  it("rechecks the same session in the profile update when sign-out races a save", async () => {
    const t = await setup();
    const { cookie } = await t.signIn(FOUNDER);
    const db = t.env.DB;
    const before = await db.prepare("SELECT name FROM user").first();
    t.env.DB = {
      prepare: sql => db.prepare(sql),
      async batch(statements) {
        await db.prepare("DELETE FROM session").run();
        return db.batch(statements);
      },
    };
    expect((await t.post("/settings/profile", { name: "Too late" }, cookie)).response.status).toBe(403);
    expect(await db.prepare("SELECT name FROM user").first()).toEqual(before);
    expect(await db.prepare("SELECT 1 FROM session").first()).toBeNull();
  });

  it("maps delivery failures to 503 and keeps profile validation on the page", async () => {
    const t = await setup();
    const founder = await t.signIn(FOUNDER);
    t.mail.respondWith("reject");
    const rejected = await t.post("/projects/pinsel/invite", { email: MEMBER }, founder.cookie);
    expect(rejected.response.status).toBe(503);
    expect(rejected.text).toContain(teamsConsoleLabels.deliveryRejected);
    expect((await t.post("/settings/profile", { name: " " }, founder.cookie)).response.status).toBe(400);
    const saved = await t.post("/settings/profile", { name: "Founder Name" }, founder.cookie);
    expect(saved.response.headers.get("Location")).toBe("/settings?notice=profile-saved");
    const settings = await t.request("/settings?notice=profile-saved", { cookie: founder.cookie });
    expect(settings.text).toContain(`value="Founder Name"`);
    expect(settings.text).toContain(teamsConsoleLabels.profileSaved);
    expect(settings.text).toContain(teamsConsoleLabels.connectedAppsEmpty);
  });

  it("supports a base path, Japanese labels, connected apps and a served stylesheet", async () => {
    const css = readFileSync(new URL("../console/console.css", import.meta.url), "utf8");
    const t = await setup({
      basePath: "/account", locale: "ja", stylesheet: css,
      projectCreation: "founders",
      connectedApps: async () => [{ id: "claude", name: "Claude", projectId: "pinsel", scopes: ["read", "propose"], lastUsed: null, expires: 1_800_000_000, revokeAction: "/oauth/connections/claude/revoke" }],
    });
    const signin = await t.request("/account/signin");
    expect(signin.text).toContain(`<html lang="ja">`);
    expect(signin.text).toContain("サインイン");
    expect(signin.text).toContain(`action="/account/signin/code"`);
    const sheet = await t.request("/account/console.css");
    expect(sheet.response.headers.get("Content-Type")).toBe("text/css; charset=utf-8");
    expect(sheet.text).toBe(css);
    expect((await t.request("/elsewhere")).response.status).toBe(404);
    expect(await t.console.handle(new Request(`${ORIGIN}/elsewhere`), t.env)).toBeNull();
    await t.post("/account/signin/code", { email: FOUNDER });
    await Promise.all(t.pending.splice(0));
    const verified = await t.post("/account/signin/verify", { code: t.mail.latestCode(FOUNDER)! });
    expect(verified.response.headers.get("Location")).toBe("/account?notice=project-created");
    const cookie = verified.response.headers.getSetCookie()[0].split(";")[0];
    const dashboard = await t.request("/account", { cookie });
    expect(dashboard.text).toContain("プロジェクトを作成");
    expect((await t.post("/account/projects", { id: "Bad Id", name: "x" }, cookie)).response.status).toBe(400);
    expect((await t.post("/account/projects", { id: "pinsel", name: "Again" }, cookie)).response.status).toBe(409);
    expect((await t.post("/account/projects", { id: "second", name: "Second" }, cookie)).response.headers.get("Location")).toBe("/account?notice=project-created");
    const settings = await t.request("/account/settings", { cookie });
    expect(settings.text).toContain(`action="/oauth/connections/claude/revoke"`);
    expect(settings.text).toContain("2027-01-15");
  });

  it("sends links and redirects for the project list to homePath when the host serves something else at the root", async () => {
    expect(() => createTeamsConsole({ homePath: "/Team" })).toThrow("homePath");
    const t = await setup({ homePath: "/team" });
    await t.post("/signin/code", { email: FOUNDER });
    await Promise.all(t.pending.splice(0));
    const verified = await t.post("/signin/verify", { code: t.mail.latestCode(FOUNDER)! });
    expect(verified.response.headers.get("Location")).toBe("/team?notice=project-created");
    const cookie = verified.response.headers.getSetCookie()[0].split(";")[0];
    const settings = await t.request("/settings", { cookie });
    expect(settings.text).toContain(`href="/team"`);
    expect(settings.text).not.toContain(`href="/"`);
  });

  it("shows the host's project links after Members and Audit log, same-origin paths only", async () => {
    const t = await setup({ projectLinks: (projectId, role) => role === "admin"
      ? [{ label: "Read credentials", href: `/projects/${projectId}/read-credentials` }, { label: "Elsewhere", href: "https://evil.test/" }, { label: "Protocol", href: "//evil.test" }]
      : [] });
    await t.post("/signin/code", { email: FOUNDER });
    await Promise.all(t.pending.splice(0));
    const verified = await t.post("/signin/verify", { code: t.mail.latestCode(FOUNDER)! });
    const cookie = verified.response.headers.getSetCookie()[0].split(";")[0];
    for (const path of ["/projects/pinsel/members", "/projects/pinsel/audit"]) {
      const text = (await t.request(path, { cookie })).text;
      expect(text).toContain(`<a class="zc-teams-tabs__link" href="/projects/pinsel/read-credentials">Read credentials</a>`);
      expect(text).not.toContain("evil.test");
    }
  });

  it("draws a page the host routes itself under the project's name and tabs, for those who may see it", async () => {
    const href = "/projects/pinsel/read-credentials";
    const t = await setup({ editorHref: () => "/editor", projectLinks: () => [{ label: "Read credentials", href }] });
    const { cookie } = await t.signIn(FOUNDER);
    await t.post("/projects/pinsel/invite", { email: MEMBER }, cookie);
    const joined = await t.post("/signin/verify", { code: t.mail.latestCode(MEMBER)! });
    const memberCookie = joined.response.headers.getSetCookie()[0].split(";")[0];
    const show = async (Cookie: string, page: { projectId?: string; minRole?: "admin" | "member"; status?: number; origin?: string } = {}) => {
      const response = await t.console.hostPage(new Request((page.origin ?? ORIGIN) + `${href}?a=1`, { headers: { Cookie } }), t.env, {
        title: "Read credentials", projectId: page.projectId ?? "pinsel", minRole: page.minRole ?? "admin", href, status: page.status,
        body: async (context, viewer) => html`<h1>${context.labels.signOut} ${viewer.email} ${HOSTILE}</h1>`,
      });
      return { response, text: await response.text() };
    };
    const { response, text } = await show(`${cookie}; zudo-composer-theme=dark`, { status: 409 });
    expect(response.status).toBe(409);
    expect(response.headers.get("Content-Security-Policy")).toBe(CONSOLE_CSP);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store, no-transform");
    expect(text).toContain("<title>Read credentials · Pinsel · ");
    expect(text).toContain(`data-theme="dark"`);
    expect(text).toContain(`<a class="zc-teams-tabs__link" href="${href}" aria-current="page">Read credentials</a>`);
    expect(text).toContain(`<a class="zc-teams-tabs__link" href="/projects/pinsel/members">${teamsConsoleLabels.members}</a>`);
    expect(text).toContain(`href="/editor"`);
    expect(text).toContain(`<h1>${teamsConsoleLabels.signOut} ${FOUNDER} &lt;img src=x`);

    expect((await show(cookie, { projectId: "elsewhere" })).response.status).toBe(404);
    expect((await show(cookie, { origin: "https://other.test" })).response.status).toBe(403);
    const refused = await show(memberCookie);
    expect([refused.response.status, refused.text.includes(teamsConsoleLabels.forbiddenTitle), refused.text.includes(MEMBER)]).toEqual([403, true, false]);
    const member = await show(memberCookie, { minRole: "member" });
    expect(member.response.status).toBe(200);
    expect(member.text).toContain(`<a class="zc-teams-tabs__link" href="${href}" aria-current="page">Read credentials</a>`);
    // Members and Audit log would only turn a member away.
    expect(member.text).not.toMatch(/projects\/pinsel\/(?:members|audit)/);
    const guest = await show("");
    expect([guest.response.status, guest.response.headers.get("Location")]).toEqual([303, `/signin?back=${encodeURIComponent(`${href}?a=1`)}`]);
  });

  it("leads a guest to the page they opened once they have signed in", async () => {
    const t = await setup({ basePath: "/account" });
    const wanted = "/account/projects/pinsel/audit?before=9";
    const guest = await t.request(wanted);
    expect(guest.response.headers.get("Location")).toBe(`/account/signin?back=${encodeURIComponent(wanted)}`);
    expect((await t.request("/account")).response.headers.get("Location")).toBe("/account/signin");
    expect((await t.post("/account/settings/profile", { name: "x" })).response.headers.get("Location")).toBe("/account/signin");
    await t.post("/account/signin/code", { email: FOUNDER, back: wanted });
    await Promise.all(t.pending.splice(0));
    const verified = await t.post("/account/signin/verify", { code: t.mail.latestCode(FOUNDER)!, back: wanted });
    expect(verified.response.headers.get("Location")).toBe(wanted);
  });

  it("follows the appearance chosen in the editor, and tells times in the reader's own zone", async () => {
    const t = await setup();
    const { cookie } = await t.signIn(FOUNDER);
    const look = async (theme?: string) => (await t.request("/signin", { cookie: theme && `other=1; zudo-composer-theme=${theme}` })).text;
    for (const undecided of [undefined, "system", `"><script>`]) {
      const text = await look(undecided);
      expect(text).toContain(`<html lang="en">`);
      expect(text).toContain(`<meta name="color-scheme" content="light dark">`);
    }
    for (const theme of ["light", "dark"]) {
      const text = await look(theme);
      expect(text).toContain(`<html lang="en" data-theme="${theme}">`);
      expect(text).toContain(`<meta name="color-scheme" content="${theme}">`);
    }
    await t.env.DB.prepare("UPDATE team_audit SET recorded=1798231582").run();
    const time = async (timeZone?: string) => /<time datetime="([^"]+)">(.*?)<\/time>/.exec((await t.request("/projects/pinsel/audit", { cookie, timeZone })).text)!.slice(1);
    expect(await time()).toEqual(["2026-12-25T20:46:22.000Z", "<span>2026-12-25</span> <span>20:46 UTC</span>"]);
    expect(await time("Asia/Tokyo")).toEqual(["2026-12-25T20:46:22.000Z", "<span>2026-12-26</span> <span>05:46 GMT+9</span>"]);
    expect(await time("Nowhere/At all")).toEqual(await time());
  });

  it("puts the code first for someone who asked for one or mistyped it", async () => {
    const t = await setup();
    const order = (text: string) => [...text.matchAll(/<input class="zc-teams-input" id="(\w+)"/g)].map(match => match[1]);
    const focused = (text: string) => /id="(\w+)"[^>]* autofocus/.exec(text.slice(text.indexOf("<main")))?.[1];
    const first = (await t.request("/signin")).text;
    expect([order(first), focused(first)]).toEqual([["email", "code"], undefined]);
    const sent = (await t.request("/signin?sent=1")).text;
    expect([order(sent), focused(sent)]).toEqual([["code", "email"], "code"]);
    expect(sent).toContain(teamsConsoleLabels.codeSent);
    const wrong = (await t.post("/signin/verify", { code: "nope" })).text;
    expect(order(wrong)).toEqual(["code", "email"]);
    // The summary of what is wrong takes the focus instead.
    expect(wrong).toMatch(/<h2 id="error-summary-title"[^>]* autofocus>/);
    expect(wrong.match(/ autofocus/g)).toHaveLength(1);
  });

  it("names a publish in the audit log and shows only the start of its digest", async () => {
    const t = await setup({ locale: "ja" });
    const { cookie } = await t.signIn(FOUNDER);
    const digest = "1dfeac27489614e8".repeat(4);
    await t.env.DB.prepare("INSERT INTO team_audit(actor,subject,project_id,event) VALUES (?,?,?,?)").bind("system", digest, "pinsel", "content-published").run();
    const { text } = await t.request("/projects/pinsel/audit", { cookie });
    expect(text).toContain("コンテンツの公開");
    expect(text).toContain(`title="${digest}">1dfeac274896</span>`);
  });

  it("signs in back to an OAuth request, renders consent in the console look and lists and disconnects real app grants", async () => {
    const callback = "https://agent.console.test/callback";
    const t = await setup();
    t.env.APP_CLIENTS = JSON.stringify([{ id: "desk-agent", project: "pinsel", redirect: callback, scopes: ["read", "propose"] }]);
    const oauth = createOAuthServer({ resources: [{ path: "/mcp", projectId: "pinsel", scopes: ["read", "propose"] }], ...t.console.oauthPages });
    const call = async (path: string, init: { method?: string; body?: string; cookie?: string } = {}) => {
      const headers: Record<string, string> = {};
      if (init.cookie) headers.Cookie = init.cookie;
      if (init.method === "POST") Object.assign(headers, { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" });
      const response = (await oauth.handle(new Request(ORIGIN + path, { method: init.method ?? "GET", headers, body: init.body }), t.env))!;
      return { response, text: await response.text() };
    };
    const verifier = randomToken(48);
    const authorize = `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: "desk-agent", redirect_uri: callback, scope: "read propose",
      resource: `${ORIGIN}/mcp`, state: "s-1", code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256" })}`;

    const signedOut = await call(authorize);
    const signInLocation = signedOut.response.headers.get("Location")!;
    expect(signInLocation).toBe(`/signin?back=${encodeURIComponent(authorize)}`);
    const signInPage = await t.request(signInLocation);
    expect(signInPage.text.match(/<input type="hidden" name="back" value="[^"]+">/g)).toHaveLength(2);
    expect((await t.request("/signin?back=%2F%2Fevil.test")).text).not.toContain(`name="back"`);
    const requested = await t.post("/signin/code", { email: FOUNDER, back: authorize });
    expect(requested.response.headers.get("Location")).toBe(`/signin?sent=1&back=${encodeURIComponent(authorize)}`);
    await Promise.all(t.pending.splice(0));
    const verified = await t.post("/signin/verify", { code: t.mail.latestCode(FOUNDER)!, back: authorize });
    expect(verified.response.headers.get("Location")).toBe(authorize);
    const cookie = verified.response.headers.getSetCookie()[0].split(";")[0];
    expect((await t.request(`/signin?back=${encodeURIComponent(authorize)}`, { cookie })).response.headers.get("Location")).toBe(authorize);

    const consent = await call(authorize, { cookie });
    expect(consent.response.status).toBe(200);
    expect(consent.response.headers.get("Content-Security-Policy")).toContain("form-action 'self' https://agent.console.test");
    expect(consent.text).toContain(`<link rel="stylesheet" href="/console.css">`);
    expect(consent.text).toContain(`<body class="zc-teams">`);
    expect(consent.text).toContain(teamsConsoleLabels.consentAllow);
    expect(consent.text).not.toMatch(/checked/);
    const empty = await call(authorize, { method: "POST", cookie, body: "decision=allow" });
    expect(empty.response.status).toBe(400);
    expect(empty.text).toContain(teamsConsoleLabels.consentNothingSelected);
    expect(empty.text).toContain(`href="#scope-read"`);
    const allowed = await call(authorize, { method: "POST", cookie, body: "decision=allow&scope=read" });
    const redirect = new URL(allowed.response.headers.get("Location")!);
    expect(redirect.origin + redirect.pathname).toBe(callback);
    const token = await call("/oauth/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", client_id: "desk-agent", redirect_uri: callback,
      code: redirect.searchParams.get("code")!, code_verifier: verifier, resource: `${ORIGIN}/mcp` }).toString() });
    expect(token.response.status).toBe(200);

    const settings = await t.request("/settings", { cookie });
    expect(settings.text).toContain("desk-agent");
    expect(settings.text).toContain(`action="/settings/apps/revoke"`);
    const grant = /name="grant" value="([a-f0-9]{32})"/.exec(settings.text)![1];
    expect((await call("/settings/apps", { cookie })).text).toContain(`<body class="zc-teams">`);
    expect((await t.post("/settings/apps/revoke", { grant: "f".repeat(32) }, cookie)).response.status).toBe(409);
    await t.env.DB.prepare("UPDATE session SET createdAt=datetime('now','-301 seconds')").run();
    expect((await call("/settings/apps", { cookie })).response.status).toBe(200);
    const disconnect = (cookie: string) => call("/settings/apps", { method: "POST", cookie, body: new URLSearchParams({ grant }).toString() });
    expect((await disconnect(cookie)).response.status).toBe(401);
    expect((await t.post("/settings/apps/revoke", { grant }, cookie)).response.status).toBe(403);
    expect((await t.request("/settings", { cookie })).text).toContain("desk-agent");
    expect(await t.env.DB.prepare("SELECT count(*) AS n FROM team_audit WHERE event='token-revoked'").first()).toEqual({ n: 0 });
    await t.env.DB.prepare("UPDATE session SET createdAt=datetime('now')").run();
    await t.post("/projects/pinsel/invite", { email: MEMBER }, cookie);
    await Promise.all(t.pending);
    const joined = await t.post("/signin/verify", { code: t.mail.latestCode(MEMBER)! });
    const other = joined.response.headers.getSetCookie()[0].split(";")[0];
    expect((await disconnect(other)).response.status).toBe(404);
    expect((await t.post("/settings/apps/revoke", { grant }, other)).response.status).toBe(409);
    await t.env.DB.prepare("UPDATE team_project_members SET role='revoked' WHERE user_id=(SELECT id FROM user WHERE email=?)").bind(MEMBER).run();
    expect((await t.post("/settings/profile", { name: "Revoked" }, other)).response.headers.get("Location")).toBe("/signin");
    expect((await disconnect(other)).response.status).toBe(401);
    const revoked = await t.post("/settings/apps/revoke", { grant }, cookie);
    expect(revoked.response.headers.get("Location")).toBe("/settings?notice=app-revoked#apps");
    const after = await t.request("/settings", { cookie });
    expect(after.text).toContain(teamsConsoleLabels.connectedAppsEmpty);
    const audit = await t.request("/projects/pinsel/audit", { cookie });
    expect(audit.text).toContain(teamsConsoleLabels.events["client-grant"]);
    expect(audit.text).toContain(teamsConsoleLabels.events["token-revoked"]);
  });

describe("teams console review fixes", () => {
  it("names a full audit page of distinct people within D1's bound-parameter limit", async () => {
    const t = await setup();
    const founder = await t.signIn(FOUNDER);
    const insert = t.env.DB.prepare("INSERT INTO team_audit(actor,subject,project_id,event) VALUES (?,?,?,?)");
    const rows = Array.from({ length: 50 }, (_, index) => insert.bind(`actor${String(index).padStart(27, "0")}`, `subject${String(index).padStart(25, "0")}`, "pinsel", "role-changed"));
    await t.env.DB.batch(rows);
    const { response } = await t.request("/projects/pinsel/audit", { cookie: founder.cookie });
    expect(response.status).toBe(200);
  });

  it("drops an editor link that is not a same-origin path or an https URL", async () => {
    for (const [value, shown] of [["javascript:alert(1)", false], ["//evil.test/x", false], ["/editor", true], ["https://editor.test/p", true]] as const) {
      const t = await setup({ editorHref: () => value });
      const founder = await t.signIn(FOUNDER);
      const { text } = await t.request("/", { cookie: founder.cookie });
      expect(text.includes(`href="${value}"`)).toBe(shown);
    }
  });

  it("refuses an oversized form before reading it", async () => {
    const t = await setup();
    const big = new Request(ORIGIN + "/signin/code", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded", "Content-Length": "9000000" }, body: "email=" + "a".repeat(20000) });
    const response = await t.console.fetch(big, t.env);
    expect(response.status).toBe(400);
    expect(t.mail.messages.length).toBe(0);
  });

  it("hands the sign-in mail off after the answer even without an execution context", async () => {
    const t = await setup();
    let called = 0;
    const env = { ...t.env, MAIL: { fetch: () => { called += 1; return new Promise<Response>(() => undefined); } } };
    const answer = await t.console.fetch(new Request(ORIGIN + "/signin/code", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" }, body: `email=${encodeURIComponent(FOUNDER)}` }), env);
    expect(answer.status).toBe(303);
    expect(called).toBe(1);
  });
});
});

describe("Settings authentication for Google", () => {
  const fieldValue = (page: string, name: string) => new RegExp('name="' + name + '" value="([^"]+)"').exec(page)?.[1] ?? "";
  it.each(["en", "ja"] as const)("requires fresh confirmation, rotates stale sessions and rejects changed tabs in %s", async locale => {
    const t = await linkFixture({ locale });
    const original = t.founder.cookie;
    const settings = async (cookie: string) => (await t.request("/settings", { cookie })).text;
    const confirmation = fieldValue(await settings(original), "confirmation");
    expect(!!confirmation).toBe(true);
    const connect = (cookie: string) => t.post("/settings/google", { action: "connect", confirmation }, cookie);
    const start = (await connect(original)).response;
    expect(new URL(start.headers.get("Location")!).origin).toBe("https://accounts.google.com");
    const bindingCookie = start.headers.getSetCookie()[0].split(";")[0];
    await t.env.DB.prepare("UPDATE session SET createdAt=datetime('now','-301 seconds')").run();
    expect((await connect(original)).response.headers.get("Location")).toBe("/google-failed");
    expect(fieldValue(await settings(original), "confirmation")).toBe("");
    const refresh = await t.request("/settings/google", { cookie: original });
    const binding = fieldValue(refresh.text, "binding");
    expect(!!binding).toBe(true);
    expect((await t.post("/settings/google", { action: "send" }, original)).response.status).toBe(403);
    await t.post("/settings/google", { action: "send", binding }, original);
    await Promise.all(t.pending);
    const code = t.mail.latestCode(FOUNDER)!;
    expect((await t.post("/signin/verify", { code })).response.status).toBe(400);
    const verify = (value: string) => t.post("/settings/google", { action: "verify", code: value, binding }, original);
    expect((await verify("wrong")).text).toContain('aria-invalid="true"');
    const results = await Promise.all([verify(code), verify(code)]);
    const issued = results.flatMap(result => result.response.headers.getSetCookie());
    expect(issued.length).toBe(1);
    const next = issued[0].split(";")[0];
    expect((await t.request("/settings", { cookie: original })).response.status).toBe(303);
    expect((await connect(next)).response.headers.get("Location")).toBe("/google-failed");
    expect(!!fieldValue(await settings(next), "confirmation")).toBe(true);
    const callback = new URL(t.provider.consent(start.headers.get("Location")!, account));
    const changed = await t.request(callback.pathname + callback.search, { cookie: next + "; " + bindingCookie });
    expect(changed.response.headers.get("Location")).toBe("/google-failed");
    expect((await t.start(account, "/", next)).headers.get("Location")).toBe("/settings?notice=google-connected");
  });

  it("ends the original Google link proof after five failed guesses", async () => {
    const t = await linkFixture();
    const link = await t.candidate();
    await link.send();
    const proof = t.mail.latestCode(FOUNDER)!;
    for (let i = 0; i < 5; i++) expect((await link.post("confirm", "invalid")).response.status).toBe(400);
    expect((await link.post("confirm", proof)).response.status).toBe(400);
    expect(await t.env.DB.prepare("SELECT 1 FROM account").first()).toBeNull();
  });

  it("rejects a session becoming stale before callback or during the provider exchange", async () => {
    for (const during of [false, true]) {
      const provider = await createSimulatedGoogle({ clientId: "client", clientSecret: "secret" });
      const t = await setup({ fetch: async request => {
        if (during) await age();
        return provider.fetch(request);
      } });
      const age = () => t.env.DB.prepare("UPDATE session SET createdAt=datetime('now','-301 seconds')").run();
      Object.assign(t.env, { GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" });
      const { cookie } = await t.signIn(FOUNDER);
      const confirmation = fieldValue((await t.request("/settings", { cookie })).text, "confirmation");
      const { response } = await t.post("/settings/google", { action: "connect", confirmation }, cookie);
      const callback = new URL(provider.consent(response.headers.get("Location")!, account));
      if (!during) await age();
      const answer = await t.request(callback.pathname + callback.search, { cookie: cookie + "; " + response.headers.getSetCookie()[0].split(";")[0] });
      expect(answer.response.headers.get("Location")).toBe("/google-failed");
      expect(await t.env.DB.prepare("SELECT 1 FROM account").first()).toBeNull();
    }
  });
});
