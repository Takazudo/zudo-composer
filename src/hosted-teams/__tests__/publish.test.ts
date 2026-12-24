// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { pkceChallenge, randomToken } from "../crypto";
import { applyTeamsMigrations } from "../migrations";
import { createOAuthServer } from "../oauth";
import { changeRole } from "../projects";
import { CONTENT_PUBLISHED_EVENT, authorizePublish, recordContentPublished } from "../publish";
import { prepareSession } from "../session";
import type { HostedTeamsEnv } from "../types";
import { sqliteD1 } from "./sqlite-d1";

const ORIGIN = "https://cms.publish.test";
const clients = [
  { id: "composer-cli", project: "pinsel", redirect: "http://127.0.0.1/callback", scopes: ["read", "publish"] },
  { id: "reader-cli", project: "pinsel", redirect: "http://127.0.0.1/callback", scopes: ["read"] },
];
const RESOURCE = { projectId: "pinsel", resource: "/api/publish" };
const server = createOAuthServer({ resources: [{ path: "/api/publish", projectId: "pinsel", scopes: ["read", "publish"] }, { path: "/mcp", projectId: "pinsel", scopes: ["read"] }] });
const ids = { admin: "a".repeat(32), member: "b".repeat(32) };
const DIGEST = "d".repeat(64);
let db: ReturnType<typeof sqliteD1>;
let env: HostedTeamsEnv;

async function connect(userId: string, client: string, scopes: string[], resource = "/api/publish") {
  const session = await prepareSession(env, { from: "user", where: "id=?", userColumn: "id", params: [userId] });
  await db.batch([session.statement]);
  const cookie = session.cookie.split(";")[0]!;
  const verifier = randomToken(48), redirect = "http://127.0.0.1:49152/callback";
  const query = new URLSearchParams({ response_type: "code", client_id: client, redirect_uri: redirect, scope: clients.find(item => item.id === client)!.scopes.join(" "), resource: ORIGIN + resource, state: "s",
    code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256" });
  const body = new URLSearchParams([["decision", "allow"], ...scopes.map(scope => ["scope", scope])]);
  const consented = (await server.handle(new Request(`${ORIGIN}/oauth/authorize?${query}`, { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" }, body }), env))!;
  const code = new URL(consented.headers.get("Location")!).searchParams.get("code")!;
  const answer = (await server.handle(new Request(`${ORIGIN}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: client, redirect_uri: redirect, code, code_verifier: verifier, resource: ORIGIN + resource }) }), env))!;
  return (await answer.json() as { access_token: string }).access_token;
}
const request = (token?: string, cookie?: string) => new Request(`${ORIGIN}/api/publish/apply`, { method: "POST", headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie ? { Cookie: cookie } : {}) } });

beforeEach(async () => {
  db = sqliteD1();
  env = { DB: db, MAIL: { fetch: async () => new Response(null) }, AUTH_ORIGIN: ORIGIN, AUTH_SECRET: "unit-secret-0123456789abcdefghijklmnop", APP_CLIENTS: JSON.stringify(clients) };
  await applyTeamsMigrations(db);
  db.raw.exec(`INSERT INTO user VALUES('${ids.admin}','Admin','admin@publish.test',1,NULL,datetime('now'),datetime('now'));
INSERT INTO user VALUES('${ids.member}','Member','member@publish.test',1,NULL,datetime('now'),datetime('now'));
INSERT INTO team_installation(singleton,founder,project_creation) VALUES(1,'${ids.admin}','bootstrap-only');
INSERT INTO team_projects(id,name,created_by) VALUES('pinsel','Pinsel','${ids.admin}');
INSERT INTO team_project_members(project_id,user_id,role,changed_by) VALUES('pinsel','${ids.member}','member','${ids.admin}');`);
});

describe("authorizePublish", () => {
  it("accepts a member's publish token for apply and plan, naming the member", async () => {
    const token = await connect(ids.member, "composer-cli", ["publish"]);
    expect(await authorizePublish(request(token), env, RESOURCE, "apply")).toEqual({ actorId: ids.member, email: "member@publish.test", clientId: "composer-cli" });
    expect(await authorizePublish(request(token), env, RESOURCE, "plan")).toMatchObject({ actorId: ids.member });
  });
  it("lets a read grant plan but refuses it apply with 403 insufficient_scope", async () => {
    const token = await connect(ids.member, "reader-cli", ["read"]);
    expect(await authorizePublish(request(token), env, RESOURCE, "plan")).toMatchObject({ actorId: ids.member });
    const refused = await authorizePublish(request(token), env, RESOURCE, "apply") as Response;
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "insufficient_scope" });
    expect(refused.headers.get("WWW-Authenticate")).toContain('error="insufficient_scope"');
  });
  it("refuses a missing token, a cookie, a token for another resource and a revoked member", async () => {
    const token = await connect(ids.member, "composer-cli", ["publish"]);
    const session = await prepareSession(env, { from: "user", where: "id=?", userColumn: "id", params: [ids.member] });
    await db.batch([session.statement]);
    expect((await authorizePublish(request(undefined, session.cookie.split(";")[0]), env, RESOURCE, "plan") as Response).status).toBe(401);
    const other = await connect(ids.member, "reader-cli", ["read"], "/mcp");
    expect((await authorizePublish(request(other), env, RESOURCE, "plan") as Response).status).toBe(401);
    expect((await changeRole(env, ids.admin, "pinsel", ids.member, "revoked")).ok).toBe(true);
    expect((await authorizePublish(request(token), env, RESOURCE, "apply") as Response).status).toBe(401);
  });
});

describe("recordContentPublished", () => {
  it("writes one audit row per digest and answers the original publisher", async () => {
    expect(await recordContentPublished(env, "pinsel", ids.member, DIGEST)).toEqual({ publishedBy: ids.member });
    expect(await recordContentPublished(env, "pinsel", ids.admin, DIGEST)).toEqual({ publishedBy: ids.member });
    const rows = db.raw.prepare("SELECT actor, subject, project_id AS projectId, event FROM team_audit WHERE event=?").all(CONTENT_PUBLISHED_EVENT);
    expect(rows.map(row => ({ ...row }))).toEqual([{ actor: ids.member, subject: DIGEST, projectId: "pinsel", event: "content-published" }]);
  });
  it("refuses malformed input", async () => {
    await expect(recordContentPublished(env, "pinsel", ids.member, "short")).rejects.toThrow();
    await expect(recordContentPublished(env, "../x", ids.member, DIGEST)).rejects.toThrow();
  });
});
