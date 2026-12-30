// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { pkceChallenge, randomToken } from "../crypto";
import { applyTeamsMigrations } from "../migrations";
import {
  OAUTH_REPLAY_GRACE_SECONDS, createOAuthServer, issueReadCredential, listConnections, revokeConnection, revokeReadCredential, withBearer,
} from "../oauth";
import { changeRole } from "../projects";
import { prepareSession } from "../session";
import type { HostedTeamsEnv } from "../types";
import { sqliteD1 } from "./sqlite-d1";

const ORIGIN = "https://cms.oauth.test";
const CALLBACK = "https://agent.example.test/callback";
const clients = [
  { id: "agent", project: "pinsel", redirect: CALLBACK, scopes: ["read", "propose"] },
  { id: "cli", project: "pinsel", redirect: "http://127.0.0.1/callback", scopes: ["read", "publish"] },
];
const server = createOAuthServer({ resources: [{ path: "/mcp", projectId: "pinsel", scopes: ["read", "propose"] }, { path: "/api/content/v1", projectId: "pinsel", scopes: ["read"] }] });
let db: ReturnType<typeof sqliteD1>;
let env: HostedTeamsEnv;
const ids = { admin: "a".repeat(32), member: "b".repeat(32) };

async function cookieFor(userId: string): Promise<string> {
  const session = await prepareSession(env, { from: "user", where: "id=?", userColumn: "id", params: [userId] });
  await db.batch([session.statement]);
  return session.cookie.split(";")[0]!;
}
const call = async (path: string, init: RequestInit = {}) => (await server.handle(new Request(ORIGIN + path, init), env))!;
const form = (values: Record<string, string | string[]>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) for (const item of [value].flat()) params.append(key, item);
  return params.toString();
};

async function authorizeUrl(overrides: Record<string, string> = {}) {
  const verifier = randomToken(48);
  const params = new URLSearchParams({ response_type: "code", client_id: "agent", redirect_uri: CALLBACK, scope: "read propose", resource: `${ORIGIN}/mcp`,
    state: "state-1", code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256", ...overrides });
  return { url: `/oauth/authorize?${params}`, verifier };
}
async function consent(cookie: string, scopes: string[], overrides: Record<string, string> = {}) {
  const { url, verifier } = await authorizeUrl(overrides);
  const response = await call(url, { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" }, body: form({ decision: "allow", scope: scopes }) });
  return { response, verifier, location: new URL(response.headers.get("Location") ?? "about:blank") };
}
const tokenRequest = (values: Record<string, string>) => call("/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form(values) });
async function connect(cookie: string, scopes: string[]) {
  const { location, verifier } = await consent(cookie, scopes);
  const answer = await tokenRequest({ grant_type: "authorization_code", client_id: "agent", redirect_uri: CALLBACK, code: location.searchParams.get("code")!, code_verifier: verifier, resource: `${ORIGIN}/mcp` });
  expect(answer.status).toBe(200);
  return await answer.json() as { access_token: string; refresh_token: string; scope: string; expires_in: number };
}
const guarded = (token: string, scope: "read" | "propose", resource = "/mcp") => withBearer(new Request(ORIGIN + resource, { headers: { Authorization: `Bearer ${token}` } }), env,
  { projectId: "pinsel", scope, resource, readCredentials: resource === "/api/content/v1" }, principal => Response.json(principal));

beforeEach(async () => {
  db = sqliteD1();
  env = { DB: db, MAIL: { fetch: async () => new Response(null) }, AUTH_ORIGIN: ORIGIN, AUTH_SECRET: "unit-secret-0123456789abcdefghijklmnop", APP_CLIENTS: JSON.stringify(clients) };
  await applyTeamsMigrations(db);
  db.raw.exec(`INSERT INTO user VALUES('${ids.admin}','Admin','admin@oauth.test',1,NULL,datetime('now'),datetime('now'));
INSERT INTO user VALUES('${ids.member}','Member','member@oauth.test',1,NULL,datetime('now'),datetime('now'));
INSERT INTO team_installation(singleton,founder,project_creation) VALUES(1,'${ids.admin}','bootstrap-only');
INSERT INTO team_projects(id,name,created_by) VALUES('pinsel','Pinsel','${ids.admin}');
INSERT INTO team_project_members(project_id,user_id,role,changed_by) VALUES('pinsel','${ids.member}','member','${ids.admin}');`);
});

describe("discovery", () => {
  it("publishes RFC 8414 and RFC 9728 documents", async () => {
    const metadata = await (await call("/.well-known/oauth-authorization-server")).json() as Record<string, unknown>;
    expect(metadata).toMatchObject({ issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/oauth/authorize`, token_endpoint: `${ORIGIN}/oauth/token`, revocation_endpoint: `${ORIGIN}/oauth/revoke`,
      code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], grant_types_supported: ["authorization_code", "refresh_token"] });
    expect(await (await call("/.well-known/oauth-protected-resource/mcp")).json()).toEqual({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN], scopes_supported: ["read", "propose"], bearer_methods_supported: ["header"] });
    expect((await call("/.well-known/oauth-protected-resource/other")).status).toBe(404);
    expect(await server.handle(new Request(`${ORIGIN}/elsewhere`), env)).toBeNull();
  });
  it("refuses invalid resource configuration", () => {
    expect(() => createOAuthServer({ resources: [] })).toThrow();
    expect(() => createOAuthServer({ resources: [{ path: "/a/../b", projectId: "pinsel", scopes: ["read"] }] })).toThrow();
    expect(() => createOAuthServer({ resources: [{ path: "/a", projectId: "pinsel", scopes: ["read", "bogus" as never] }] })).toThrow();
  });
});

describe("authorization endpoint", () => {
  it("never redirects before the client and callback are validated", async () => {
    for (const overrides of [{ client_id: "unknown" }, { redirect_uri: "https://evil.test/callback" }, { redirect_uri: `${CALLBACK}?x=1` }] as Record<string, string>[]) {
      const response = await call((await authorizeUrl(overrides)).url);
      expect(response.status).toBe(400);
      expect(response.headers.get("Location")).toBeNull();
      expect(response.headers.get("Content-Security-Policy")).toMatch(/^default-src 'none'/);
    }
  });
  it("reports later problems to the validated callback with state and issuer", async () => {
    const plain = new URL((await call((await authorizeUrl({ code_challenge_method: "plain" })).url)).headers.get("Location")!);
    expect([plain.origin + plain.pathname, plain.searchParams.get("error"), plain.searchParams.get("state"), plain.searchParams.get("iss")]).toEqual([CALLBACK, "invalid_request", "state-1", ORIGIN]);
    const scope = new URL((await call((await authorizeUrl({ scope: "read publish" })).url)).headers.get("Location")!);
    expect(scope.searchParams.get("error")).toBe("invalid_scope");
    const target = new URL((await call((await authorizeUrl({ resource: `${ORIGIN}/elsewhere` })).url)).headers.get("Location")!);
    expect(target.searchParams.get("error")).toBe("invalid_target");
  });
  it("sends a signed-out person to sign in and shows a consent form with nothing preselected", async () => {
    const { url } = await authorizeUrl();
    const signedOut = await call(url);
    expect(signedOut.status).toBe(303);
    expect(signedOut.headers.get("Location")).toBe(`/signin?back=${encodeURIComponent(url)}`);
    const page = await call(url, { headers: { Cookie: await cookieFor(ids.member) } });
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain('value="read"');
    expect(html).toContain('value="propose"');
    expect(html).not.toMatch(/checked|<script|style=/);
    expect(page.headers.get("Content-Security-Policy")).toContain("form-action 'self' https://agent.example.test");
  });
  it("requires a same-origin post, at least one listed scope, and passes state through", async () => {
    const cookie = await cookieFor(ids.member);
    const { url } = await authorizeUrl();
    expect((await call(url, { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.test", "Content-Type": "application/x-www-form-urlencoded" }, body: form({ decision: "allow", scope: "read" }) })).status).toBe(403);
    expect((await consent(cookie, [])).response.status).toBe(400);
    expect((await consent(cookie, ["publish"])).response.status).toBe(400);
    const denied = await call(url, { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" }, body: form({ decision: "deny" }) });
    expect(new URL(denied.headers.get("Location")!).searchParams.get("error")).toBe("access_denied");
    const { location } = await consent(cookie, ["read"]);
    expect(location.searchParams.get("state")).toBe("state-1");
    expect(location.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = db.raw.prepare("SELECT digest FROM team_oauth_codes").all() as { digest: string }[];
    expect(stored.map(row => row.digest)).not.toContain(location.searchParams.get("code"));
    expect(db.raw.prepare("SELECT event, subject FROM team_audit WHERE event='client-grant'").all()).toEqual([{ event: "client-grant", subject: "agent" }]);
  });
  it("refuses a signed-in person who is not a member of the client's project", async () => {
    await changeRole(env, ids.admin, "pinsel", ids.member, "revoked");
    db.raw.exec(`INSERT INTO team_projects(id,name,created_by) VALUES('other','Other','${ids.member}')`);
    const response = await call((await authorizeUrl()).url, { headers: { Cookie: await cookieFor(ids.member) } });
    expect(response.status).toBe(403);
  });
});

describe("token endpoint", () => {
  it("exchanges a code once with PKCE S256, the exact callback and the bound resource", async () => {
    const cookie = await cookieFor(ids.member);
    const first = await consent(cookie, ["read"]);
    const code = first.location.searchParams.get("code")!;
    const base = { grant_type: "authorization_code", client_id: "agent", redirect_uri: CALLBACK, code, code_verifier: first.verifier, resource: `${ORIGIN}/mcp` };
    const wrongVerifier = await tokenRequest({ ...base, code_verifier: randomToken(48) });
    expect([wrongVerifier.status, (await wrongVerifier.json() as { error: string }).error]).toEqual([400, "invalid_grant"]);
    // A presentation that fails a check does not consume the code: the owner's exchange still succeeds.
    expect((await tokenRequest({ ...base, redirect_uri: "http://127.0.0.1/callback" })).status).toBe(400);
    expect(await (await tokenRequest({ ...base, resource: `${ORIGIN}/api/content/v1` })).json()).toEqual({ error: "invalid_target" });
    expect(db.raw.prepare("SELECT consumed FROM team_oauth_codes").get()).toEqual({ consumed: null });
    expect((await tokenRequest(base)).status).toBe(200);
    expect(db.raw.prepare("SELECT count(*) AS n FROM team_audit WHERE event='code-reuse-revoked'").get()).toEqual({ n: 0 });
    // Only a second exchange that passes every check is reuse: it ends the connection.
    expect((await tokenRequest({ ...base, code_verifier: randomToken(48) })).status).toBe(400);
    expect(db.raw.prepare("SELECT count(*) AS n FROM team_oauth_grants").get()).toEqual({ n: 1 });
    expect((await tokenRequest(base)).status).toBe(400);
    expect(db.raw.prepare("SELECT count(*) AS n FROM team_oauth_grants").get()).toEqual({ n: 0 });
    expect(db.raw.prepare("SELECT count(*) AS n FROM team_audit WHERE event='code-reuse-revoked'").get()).toEqual({ n: 1 });
    const second = await consent(cookie, ["read"]);
    const ok = await tokenRequest({ ...base, code: second.location.searchParams.get("code")!, code_verifier: second.verifier });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    const body = await ok.json() as Record<string, unknown>;
    expect(body).toMatchObject({ token_type: "Bearer", expires_in: 900, scope: "read" });
    const rows = db.raw.prepare("SELECT digest FROM team_oauth_tokens").all() as { digest: string }[];
    expect(rows.every(row => /^[a-f0-9]{64}$/.test(row.digest) && row.digest !== body.access_token && row.digest !== body.refresh_token)).toBe(true);
    const third = await consent(cookie, ["read"]);
    expect(await (await tokenRequest({ ...base, code: third.location.searchParams.get("code")!, code_verifier: third.verifier, resource: `${ORIGIN}/api/content/v1` })).json()).toEqual({ error: "invalid_target" });
    expect((await call("/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: "Basic eDp5" }, body: form(base) })).status).toBe(401);
  });

  it("rotates refresh tokens, repeats the same successor within the grace window and revokes on later reuse", async () => {
    const cookie = await cookieFor(ids.member);
    const initial = await connect(cookie, ["read", "propose"]);
    const refresh = (token: string) => tokenRequest({ grant_type: "refresh_token", client_id: "agent", refresh_token: token });
    const rotated = await (await refresh(initial.refresh_token)).json() as typeof initial;
    expect(rotated.refresh_token).not.toBe(initial.refresh_token);
    expect(rotated.access_token).not.toBe(initial.access_token);
    const replay = await (await refresh(initial.refresh_token)).json() as typeof initial;
    expect([replay.access_token, replay.refresh_token]).toEqual([rotated.access_token, rotated.refresh_token]);
    expect((await guarded(rotated.access_token, "propose")).status).toBe(200);
    db.raw.exec(`UPDATE team_oauth_tokens SET rotated=rotated-${OAUTH_REPLAY_GRACE_SECONDS + 1} WHERE rotated IS NOT NULL`);
    expect(await (await refresh(initial.refresh_token)).json()).toEqual({ error: "invalid_grant" });
    expect((await guarded(rotated.access_token, "read")).status).toBe(401);
    expect(db.raw.prepare("SELECT event FROM team_audit WHERE event='refresh-reuse-revoked'").all()).toHaveLength(1);
  });

  const refreshWith = (token: string) => tokenRequest({ grant_type: "refresh_token", client_id: "agent", refresh_token: token });
  const reuseAudits = () => (db.raw.prepare("SELECT count(*) AS n FROM team_audit WHERE event='refresh-reuse-revoked'").get() as { n: number }).n;
  it("repeats the successor pair within the grace window only while neither successor token was used", async () => {
    const cookie = await cookieFor(ids.member);
    const usedAccess = await connect(cookie, ["read"]);
    const first = await (await refreshWith(usedAccess.refresh_token)).json() as typeof usedAccess;
    expect((await guarded(first.access_token, "read")).status).toBe(200);
    expect(await (await refreshWith(usedAccess.refresh_token)).json()).toEqual({ error: "invalid_grant" });
    expect(reuseAudits()).toBe(1);
    expect((await guarded(first.access_token, "read")).status).toBe(401);

    const usedRefresh = await connect(cookie, ["read"]);
    const second = await (await refreshWith(usedRefresh.refresh_token)).json() as typeof usedRefresh;
    expect((await refreshWith(second.refresh_token)).status).toBe(200);
    expect(await (await refreshWith(usedRefresh.refresh_token)).json()).toEqual({ error: "invalid_grant" });
    expect(reuseAudits()).toBe(2);
    expect(await listConnections(env, ids.member)).toEqual([]);
  });

  it("answers ordinary refresh failures with invalid_grant and no theft audit", async () => {
    const cookie = await cookieFor(ids.member);
    // The successor access token is revoked over RFC 7009 within the grace window.
    const revokedSuccessor = await connect(cookie, ["read"]);
    const rotated = await (await refreshWith(revokedSuccessor.refresh_token)).json() as typeof revokedSuccessor;
    await call("/oauth/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ token: rotated.access_token, client_id: "agent" }) });
    expect(await (await refreshWith(revokedSuccessor.refresh_token)).json()).toEqual({ error: "invalid_grant" });
    expect(reuseAudits()).toBe(0);
    expect((await refreshWith(rotated.refresh_token)).status).toBe(200);

    // The member leaves the project after the grant was read but before the rotation batch runs.
    const raced = await connect(cookie, ["read"]);
    const batch = db.batch;
    db.batch = async statements => {
      db.batch = batch;
      db.raw.exec(`DELETE FROM team_project_members WHERE user_id='${ids.member}'`);
      return batch(statements);
    };
    expect(await (await refreshWith(raced.refresh_token)).json()).toEqual({ error: "invalid_grant" });
    expect(reuseAudits()).toBe(0);
    expect(db.raw.prepare("SELECT count(*) AS n FROM team_oauth_grants").get()).toEqual({ n: 1 });
  });

  it("bounds form bodies at 16 KiB, by Content-Length and while streaming", async () => {
    const declared = await call("/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": "16385" }, body: "grant_type=refresh_token" });
    expect([declared.status, await declared.json()]).toEqual([413, { error: "invalid_request" }]);
    let pulled = 0, cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) { pulled++; controller.enqueue(new TextEncoder().encode("a=" + "b".repeat(4094))); },
      cancel() { cancelled = true; },
    });
    const streamed = await call("/oauth/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: endless, duplex: "half" } as RequestInit);
    expect(streamed.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(10);
    const small = await tokenRequest({ grant_type: "unknown" });
    expect(await small.json()).toEqual({ error: "unsupported_grant_type" });
  });
});

describe("bearer guard and connections", () => {
  it("enforces scope, resource and current membership on every call", async () => {
    const tokens = await connect(await cookieFor(ids.member), ["read"]);
    const missing = await withBearer(new Request(`${ORIGIN}/mcp`), env, { projectId: "pinsel", scope: "read", resource: "/mcp" }, () => new Response("no"));
    expect(missing.status).toBe(401);
    expect(missing.headers.get("WWW-Authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    const allowed = await guarded(tokens.access_token, "read");
    expect(await allowed.json()).toMatchObject({ kind: "app", userId: ids.member, clientId: "agent", scopes: ["read"] });
    const insufficient = await guarded(tokens.access_token, "propose");
    expect(insufficient.status).toBe(403);
    expect(insufficient.headers.get("WWW-Authenticate")).toContain('error="insufficient_scope"');
    expect((await guarded(tokens.access_token, "read", "/api/content/v1")).status).toBe(401);
    expect(db.raw.prepare("SELECT last_used FROM team_oauth_grants").get()).not.toEqual({ last_used: null });
    expect(await changeRole(env, ids.admin, "pinsel", ids.member, "revoked")).toEqual({ ok: true, value: null });
    expect((await guarded(tokens.access_token, "read")).status).toBe(401);
  });
  it("lists and revokes the person's own connections at once", async () => {
    const tokens = await connect(await cookieFor(ids.member), ["read", "propose"]);
    const [connection] = await listConnections(env, ids.member);
    expect(connection).toMatchObject({ clientId: "agent", projectId: "pinsel", projectName: "Pinsel", scopes: ["read", "propose"], lastUsed: null });
    expect(await revokeConnection(env, ids.admin, connection!.grantId)).toBe(false);
    expect(await revokeConnection(env, ids.member, connection!.grantId)).toBe(true);
    expect((await guarded(tokens.access_token, "read")).status).toBe(401);
    expect(await listConnections(env, ids.member)).toEqual([]);
    expect(db.raw.prepare("SELECT actor, subject FROM team_audit WHERE event='token-revoked'").all()).toEqual([{ actor: ids.member, subject: "agent" }]);
  });
  it("accepts admin-issued read credentials only where the route opts in", async () => {
    expect((await issueReadCredential(env, ids.member, "pinsel", { label: "Build" })).ok).toBe(false);
    const issued = await issueReadCredential(env, ids.admin, "pinsel", { label: "Build machine", expiresInDays: 30 });
    if (!issued.ok) throw new Error("issue failed");
    expect(issued.value.token).toMatch(/^zcb_/);
    expect((await guarded(issued.value.token, "read", "/api/content/v1")).status).toBe(200);
    expect((await guarded(issued.value.token, "read")).status).toBe(401);
    expect((await revokeReadCredential(env, ids.admin, "pinsel", issued.value.id)).ok).toBe(true);
    expect((await guarded(issued.value.token, "read", "/api/content/v1")).status).toBe(401);
    expect((db.raw.prepare("SELECT event FROM team_audit WHERE event LIKE 'read-credential-%' ORDER BY id").all() as { event: string }[]).map(row => row.event)).toEqual(["read-credential-issued", "read-credential-revoked"]);
  });
  it("revokes over RFC 7009 and always answers 200", async () => {
    const tokens = await connect(await cookieFor(ids.member), ["read"]);
    const revoke = (token: string, client = "agent") => call("/oauth/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ token, client_id: client }) });
    expect((await revoke("nonsense")).status).toBe(200);
    expect((await revoke(tokens.access_token, "cli")).status).toBe(200);
    expect((await guarded(tokens.access_token, "read")).status).toBe(200);
    expect((await revoke(tokens.refresh_token)).status).toBe(200);
    expect((await guarded(tokens.access_token, "read")).status).toBe(401);
    expect(await listConnections(env, ids.member)).toEqual([]);
  });
});

describe("separate hosted authoring resource", () => {
  const path = "/mcp/authoring";
  const resource = ORIGIN + path;
  const scopes = ["mcp:read", "mcp:edit", "mcp:audit", "mcp:publish"] as const;
  const client = { ...clients[0]!, id: "public-author", resource: path, scopes };
  const authoring = createOAuthServer({ resources: [
    { path, projectId: client.project, authoringEnvironment: "Trial", scopes },
    { path: "/mcp", projectId: client.project, scopes: ["read"] },
  ] });
  it("requires explicit resource registration, preserves legacy scopes and refuses mixed resources", async () => {
    expect(() => createOAuthServer({ resources: [{ path, projectId: client.project, scopes }] })).toThrow();
    expect(() => createOAuthServer({ resources: [{ path: "/mcp", projectId: client.project, authoringEnvironment: "test", scopes }] })).toThrow();
    const { url } = await authorizeUrl({ scope: "mcp:read", resource });
    const response = await authoring.handle(new Request(ORIGIN + url), env);
    expect(response?.headers.get("location")).toContain("invalid_scope");
  });
  it("offers read alone by default, checks live membership and binds refresh and access to the registered resource", async () => {
    env.APP_CLIENTS = JSON.stringify([...clients, client]);
    const cookie = await cookieFor(ids.member);
    const { url, verifier } = await authorizeUrl({ client_id: client.id, scope: scopes.join(" "), resource });
    const get = async (url: string) => (await authoring.handle(new Request(ORIGIN + url, { headers: { cookie } }), env))!.text();
    const omitted = new URL(ORIGIN + url);
    omitted.searchParams.delete("scope");
    const initial = await get(omitted.pathname + omitted.search);
    expect(initial).toContain('value="mcp:read"');
    expect(initial).not.toMatch(/value="mcp:edit"|checked/);
    const consent = await get(url);
    expect(consent).toContain("Trial");
    expect(consent).toContain("agent.example.test");
    expect(consent).toContain('value="mcp:edit"');
    expect(consent).not.toMatch(/value="mcp:(publish|audit)"|checked/);
    const post = async (url: string, values: Record<string, string | string[]>) => (await authoring.handle(new Request(ORIGIN + url,
      { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: form(values) }), env))!;
    const accepted = await post(url, { decision: "allow", scope: ["mcp:read", "mcp:edit"] });
    const code = new URL(accepted.headers.get("location")!).searchParams.get("code")!;
    const pair = await (await post("/oauth/token", { grant_type: "authorization_code", client_id: client.id, redirect_uri: CALLBACK, code, code_verifier: verifier, resource })).json();
    const read = () => withBearer(new Request(resource, { headers: { authorization: "Bearer " + pair.access_token } }), env,
      { projectId: client.project, resource: path, scope: "mcp:edit" }, () => Response.json(true));
    expect((await read()).status).toBe(200);
    env.APP_CLIENTS = JSON.stringify([{ ...client, resource: "/other" }]);
    expect((await read()).status).toBe(401);
    expect((await post("/oauth/token", { grant_type: "refresh_token", client_id: client.id, refresh_token: pair.refresh_token })).status).toBe(400);
  });
});
