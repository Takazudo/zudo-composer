// Signed session cookies. The cookie carries a random token and its HMAC under AUTH_SECRET; D1 stores only the token's
// SHA-256 digest. Sessions last eight hours from creation and are never refreshed.
import { hmacSign, hmacVerify, randomHex, randomToken, sha256Hex } from "./crypto";
import { emptyResponse, sameOrigin, seeOther, validAuthOrigin, validSecret } from "./http";
import type { HostedTeamsEnv, TeamsD1Database, TeamsD1Statement, TeamsIdentity } from "./types";

/** SQL predicate: the user still holds an active role somewhere, or founded the installation. */
export const ACTIVE_USER_SQL = (id: string) => `(EXISTS(SELECT 1 FROM team_project_members WHERE user_id=${id} AND role IN ('admin','member')) OR EXISTS(SELECT 1 FROM team_installation WHERE founder=${id}))`;

export const SESSION_LIFETIME_SECONDS = 28_800;
const PURPOSE = "zudo-composer-session";

/** `__Host-` (Secure, Path=/, no Domain) on https; a plain name on a loopback http origin, where `__Host-` is refused. */
export function sessionCookieName(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">): string {
  return env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-session" : "zc-session";
}
function cookie(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, value: string, maxAge: number): string {
  return `${sessionCookieName(env)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
export function clearedSessionCookie(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">): string {
  return cookie(env, "", 0);
}
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  let found: string | null = null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    // Two cookies with our name (e.g. one planted by a sibling host) are ambiguous: refuse both.
    if (found !== null) return null;
    found = part.slice(index + 1).trim();
  }
  return found;
}

/**
 * A prepared session insert plus its Set-Cookie value. Internal: `select` is fixed SQL written in this module's callers
 * (never request input), and the statement joins the same D1 batch as the condition that admits the person.
 */
export async function prepareSession(env: HostedTeamsEnv, select: { from: string; where: string; userColumn: string; params: unknown[] }): Promise<{ statement: TeamsD1Statement; sessionId: string; cookie: string }> {
  if (!validSecret(env.AUTH_SECRET) || !validAuthOrigin(env.AUTH_ORIGIN)) throw new Error("Hosted teams configuration is incomplete.");
  const token = randomToken(32);
  const sessionId = randomHex(16);
  const statement = env.DB.prepare(`INSERT INTO session(id,userId,token,expiresAt,createdAt,updatedAt)
 SELECT ?,${select.userColumn},?,datetime('now','+${SESSION_LIFETIME_SECONDS} seconds'),datetime('now'),datetime('now') FROM ${select.from} WHERE ${select.where}`)
    .bind(sessionId, await sha256Hex(token), ...select.params);
  return { statement, sessionId, cookie: cookie(env, `${token}.${await hmacSign(env.AUTH_SECRET, PURPOSE, token)}`, SESSION_LIFETIME_SECONDS) };
}

async function tokenDigest(request: Request, env: HostedTeamsEnv): Promise<string | null> {
  if (!validSecret(env.AUTH_SECRET) || !validAuthOrigin(env.AUTH_ORIGIN)) return null;
  const value = readCookie(request, sessionCookieName(env));
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 1 || dot !== value.lastIndexOf(".")) return null;
  const token = value.slice(0, dot);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !await hmacVerify(env.AUTH_SECRET, PURPOSE, token, value.slice(dot + 1))) return null;
  return sha256Hex(token);
}

/** The global identity behind the request's session cookie, or null. Does not check any project. */
export async function resolveIdentity(request: Request, env: HostedTeamsEnv): Promise<TeamsIdentity | null> {
  const digest = await tokenDigest(request, env);
  if (!digest) return null;
  // The console mounts the OAuth server's own Connected apps handler before its router.
  // Require fresh authentication on that POST too, including consoles under a base path.
  const disconnect = request.method === "POST" && new URL(request.url).pathname.endsWith("/settings/apps");
  const row = await env.DB.prepare(`SELECT s.id AS sessionId, u.id AS userId, u.email, u.name FROM session s JOIN user u ON u.id=s.userId
 WHERE s.token=? AND ${disconnect ? FRESH_SESSION_SQL : "s.expiresAt>datetime('now')"} AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`).bind(digest).first<TeamsIdentity>();
  return row ? { userId: row.userId, email: row.email, name: row.name, sessionId: row.sessionId } : null;
}

/** Delete the session (when the cookie verifies) and clear the cookie. Same-origin POST only; 303 to `location`. */
export async function signOut(request: Request, env: HostedTeamsEnv, location = "/"): Promise<Response> {
  if (request.method !== "POST" || !sameOrigin(request, env)) return emptyResponse(403);
  const digest = await tokenDigest(request, env);
  if (digest) await env.DB.batch([env.DB.prepare("DELETE FROM session WHERE token=?").bind(digest)]);
  return seeOther(location, [clearedSessionCookie(env)]);
}

/** Remove expired sessions and verification rows; safe to call from a scheduled handler. */
export async function pruneExpired(db: TeamsD1Database): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM session WHERE expiresAt<=datetime('now')"),
    db.prepare("DELETE FROM verification WHERE expiresAt<=datetime('now')"),
    db.prepare("DELETE FROM team_codes WHERE expires<=unixepoch()-86400"),
  ]);
}

export const FRESH_SESSION_SQL = "s.createdAt BETWEEN datetime('now','-5 minutes') AND datetime('now') AND s.expiresAt>datetime('now')";
export async function freshSession(env: HostedTeamsEnv, viewer: TeamsIdentity) {
  return !!await env.DB.prepare(`SELECT 1 FROM session s JOIN user u ON u.id=s.userId
 WHERE s.id=? AND u.id=? AND u.email=? AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")} AND ${FRESH_SESSION_SQL}`)
    .bind(viewer.sessionId, viewer.userId, viewer.email).first();
}
