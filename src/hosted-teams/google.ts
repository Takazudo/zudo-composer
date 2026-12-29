// Google: Authorization Code + PKCE with `openid email`, invite-only. Connect from Settings or confirm a fresh code
// in the hosted console. Later, Google signs members in only while the subject AND the verified email both
// still match an active person. Google never creates users, changes roles or grants API access, and no provider token
// is stored. Without GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET every Google endpoint answers 404.
import { beginLink } from "./account-link";
import { ACTIVE_USER_SQL } from "./codes";
import { fromBase64url, hmacSign, hmacVerify, pkceChallenge, randomHex, randomToken, sha256Hex } from "./crypto";
import { emptyResponse, normalizeEmail, safeReturnPath, sameOrigin, seeOther } from "./http";
import { FRESH_SESSION_SQL, freshSession, prepareSession, resolveIdentity } from "./session";
import type { HostedTeamsEnv, HostedTeamsOptions, TeamsIdentity } from "./types";

// Google's documented OAuth 2.0 / OpenID Connect endpoints and issuer values (developers.google.com/identity/openid-connect).
export const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
export const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
const STATE_LIFETIME_SECONDS = 600;

export interface GoogleFlowOptions extends Pick<HostedTeamsOptions, "fetch"> {
  /** Where a failed or cancelled flow lands. Default `/account?google=failed`. */
  failurePath?: string;
  /** Where a completed connection lands. Default `/account`. */
  connectedPath?: string;
}
type Configured = HostedTeamsEnv & { GOOGLE_CLIENT_ID: string; GOOGLE_CLIENT_SECRET: string };
export function googleEnabled(env: HostedTeamsEnv): env is Configured {
  return [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET].every(value => typeof value === "string" && value.length > 0 && !/\s/.test(value));
}
export async function googleStatus(env: HostedTeamsEnv, userId: string): Promise<"connected" | "available" | "disabled"> {
  if (!googleEnabled(env)) return "disabled";
  return await env.DB.prepare("SELECT 1 FROM account WHERE providerId='google' AND userId=?").bind(userId).first() ? "connected" : "available";
}
interface StoredState { verifier: string; nonce: string; user: string | null; email: string | null; session: string | null; back: string }
const stateIdentifier = async (state: string) => `google-state:${await sha256Hex(state)}`;
// The browser that started a flow carries an HMAC of its state, so a callback URL handed to someone else (login CSRF)
// cannot complete in their browser. SameSite=Lax still sends it on Google's top-level redirect back.
const BINDING_PURPOSE = "zudo-composer-google-state";
const bindingCookieName = (env: HostedTeamsEnv) => env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-google" : "zc-google";
const bindingCookie = (env: HostedTeamsEnv, value: string, maxAge: number) => `${bindingCookieName(env)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
function readBinding(request: Request, env: HostedTeamsEnv): string | null {
  const values = (request.headers.get("Cookie") ?? "").split(";").map(part => part.trim()).filter(part => part.startsWith(`${bindingCookieName(env)}=`));
  return values.length === 1 ? values[0].slice(bindingCookieName(env).length + 1) : null;
}

const purpose = "settings-connect-google";
const intent = (viewer: TeamsIdentity) => JSON.stringify([viewer.sessionId, viewer.userId, viewer.email]);
/** Include this value only in the signed-in user's explicit Connect form. */
export async function googleConnectionProof(env: HostedTeamsEnv, viewer: TeamsIdentity) {
  return await freshSession(env, viewer) ? hmacSign(env.AUTH_SECRET, purpose, intent(viewer)) : null;
}

/**
 * Begin a Google flow from a same-origin form POST. `connect` requires a signed-in active person without a connected
 * Google account; sign-in requires that nobody is signed in. Answers 303 to Google, or to the failure path.
 */
export async function googleStart(request: Request, env: HostedTeamsEnv, start: { connect: boolean; confirmation?: string; back?: string }, options: GoogleFlowOptions = {}): Promise<Response> {
  if (!googleEnabled(env)) return emptyResponse(404);
  if (request.method !== "POST" || !sameOrigin(request, env)) return emptyResponse(403);
  const failure = safeReturnPath(options.failurePath ?? "/account?google=failed", env.AUTH_ORIGIN, "/");
  try {
    const identity = await resolveIdentity(request, env);
    if (start.connect ? !identity || !start.confirmation || !await hmacVerify(env.AUTH_SECRET, purpose, intent(identity), start.confirmation)
      || !await freshSession(env, identity) || await googleStatus(env, identity.userId) !== "available" : identity) return seeOther(failure);
    const state = randomToken(32), verifier = randomToken(48), nonce = randomToken(24);
    const back = start.connect ? safeReturnPath(options.connectedPath ?? "/account", env.AUTH_ORIGIN, "/") : safeReturnPath(start.back, env.AUTH_ORIGIN, "/");
    const value: StoredState = { verifier, nonce, user: identity?.userId ?? null, email: identity?.email ?? null, session: identity?.sessionId ?? null, back };
    await env.DB.batch([env.DB.prepare(`INSERT INTO verification(id,identifier,value,expiresAt,createdAt,updatedAt)
 VALUES(?,?,?,datetime('now','+${STATE_LIFETIME_SECONDS} seconds'),datetime('now'),datetime('now'))`).bind(randomHex(16), await stateIdentifier(state), JSON.stringify(value))]);
    const target = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
    for (const [key, item] of Object.entries({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: env.AUTH_ORIGIN + GOOGLE_CALLBACK_PATH, response_type: "code",
      scope: "openid email", state, nonce, code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256",
      prompt: "select_account",
    })) target.searchParams.set(key, item);
    return seeOther(target.href, [bindingCookie(env, await hmacSign(env.AUTH_SECRET, BINDING_PURPOSE, state), STATE_LIFETIME_SECONDS)]);
  } catch {
    return seeOther(failure);
  }
}

interface IdClaims { iss?: unknown; aud?: unknown; azp?: unknown; sub?: unknown; email?: unknown; email_verified?: unknown; nonce?: unknown; exp?: unknown; iat?: unknown }
function decodeJson(segment: string): Record<string, unknown> | null {
  const bytes = fromBase64url(segment);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
/** Verify a Google ID token's RS256 signature against Google's published keys and every claim this flow relies on. */
export async function verifyGoogleIdToken(token: string, expected: { clientId: string; nonce: string; fetch: (request: Request) => Promise<Response>; now?: number }): Promise<{ sub: string; email: string } | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = decodeJson(parts[0]), claims = decodeJson(parts[1]) as IdClaims | null, signature = fromBase64url(parts[2]);
  if (!header || !claims || !signature || header.alg !== "RS256" || typeof header.kid !== "string") return null;
  const response = await expected.fetch(new Request(GOOGLE_JWKS_ENDPOINT, { headers: { Accept: "application/json" } }));
  if (!response.ok) return null;
  const keys = (await response.json() as { keys?: unknown }).keys;
  const jwk = Array.isArray(keys) ? keys.find((key: { kid?: unknown; kty?: unknown }) => key?.kid === header.kid && key?.kty === "RSA") as JsonWebKey | undefined : undefined;
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) return null;
  const now = expected.now ?? Math.floor(Date.now() / 1000);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.includes(claims.iss) || !audience.includes(expected.clientId)) return null;
  if ((audience.length > 1 || claims.azp !== undefined) && claims.azp !== expected.clientId) return null;
  if (typeof claims.exp !== "number" || claims.exp <= now || typeof claims.iat !== "number" || claims.iat > now + 300) return null;
  if (claims.nonce !== expected.nonce || claims.email_verified !== true) return null;
  const email = normalizeEmail(claims.email);
  if (typeof claims.sub !== "string" || !claims.sub.trim() || claims.sub.length > 255 || !email) return null;
  return { sub: claims.sub, email };
}

/**
 * Google's redirect back to `<AUTH_ORIGIN>/api/auth/callback/google`. The state is single use and bound to the session
 * that started a connection (or to no session for a sign-in). A cancelled prompt, any mismatch or any error lands on
 * the failure path without a session.
 */
export async function googleCallback(request: Request, env: HostedTeamsEnv, options: GoogleFlowOptions = {}): Promise<Response> {
  return handleGoogleCallback(request, env, options);
}

/** Only the hosted console mounts the code confirmation routes. */
export async function handleGoogleCallback(request: Request, env: HostedTeamsEnv, options: GoogleFlowOptions, linkPath?: string): Promise<Response> {
  if (!googleEnabled(env)) return emptyResponse(404);
  if (request.method !== "GET" || !sameOrigin(request, env) || new URL(request.url).pathname !== GOOGLE_CALLBACK_PATH) return emptyResponse(403);
  const failure = safeReturnPath(options.failurePath ?? "/account?google=failed", env.AUTH_ORIGIN, "/");
  const fetcher = options.fetch ?? ((input: Request) => fetch(input));
  const cleared = bindingCookie(env, "", 0);
  let failurePath = failure;
  const fail = () => seeOther(failurePath, [cleared]);
  try {
    const params = new URL(request.url).searchParams;
    const state = params.get("state");
    if (!state || params.getAll("state").length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state)) return fail();
    // Only the browser that started the flow may consume its state; another browser must not burn it.
    const binding = readBinding(request, env);
    if (!binding || !await hmacVerify(env.AUTH_SECRET, BINDING_PURPOSE, state, binding)) return fail();
    // Consume the state before anything else so a cancelled or replayed callback can never be used again.
    const [consumed] = await env.DB.batch([env.DB.prepare("DELETE FROM verification WHERE identifier=? AND expiresAt>datetime('now') RETURNING value").bind(await stateIdentifier(state))]);
    const raw = (consumed?.results?.[0] as { value?: string } | undefined)?.value;
    if (!raw) return fail();
    const stored = JSON.parse(raw) as StoredState;
    const back = safeReturnPath(stored.back, env.AUTH_ORIGIN, "/");
    if (linkPath && !stored.session) failurePath = failure + "?back=" + encodeURIComponent(back);
    const code = params.get("code");
    if (params.has("error") || !code || params.getAll("code").length !== 1 || code.length > 2048) return fail();
    const identity = await resolveIdentity(request, env);
    if ((identity?.sessionId ?? null) !== stored.session) return fail();
    if (identity && (identity.userId !== stored.user || identity.email !== stored.email || !await freshSession(env, identity))) return fail();
    const exchange = await fetcher(new Request(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: env.AUTH_ORIGIN + GOOGLE_CALLBACK_PATH, code_verifier: stored.verifier }),
    }));
    if (!exchange.ok) return fail();
    const idToken = (await exchange.json() as { id_token?: unknown }).id_token;
    const claims = typeof idToken === "string" ? await verifyGoogleIdToken(idToken, { clientId: env.GOOGLE_CLIENT_ID, nonce: stored.nonce, fetch: fetcher }) : null;
    if (!claims) return fail();
    const db = env.DB;
    if (identity) {
      const accountId = randomHex(16);
      const [linked] = await db.batch([
        db.prepare(`INSERT INTO account(id,userId,accountId,providerId,createdAt,updatedAt)
 SELECT ?1,u.id,?2,'google',datetime('now'),datetime('now') FROM user u JOIN session s ON s.userId=u.id
 WHERE u.id=?3 AND u.email=?4 AND u.emailVerified=1 AND s.id=?5 AND ${FRESH_SESSION_SQL} AND ${ACTIVE_USER_SQL("u.id")}
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND (accountId=?2 OR userId=?3))`).bind(accountId, claims.sub, identity.userId, claims.email, identity.sessionId),
        db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT userId,userId,NULL,'google-connected' FROM account WHERE id=?").bind(accountId),
      ]);
      return linked?.meta?.changes ? seeOther(safeReturnPath(stored.back, env.AUTH_ORIGIN, "/"), [cleared]) : fail();
    }
    const where = `a.providerId='google' AND a.accountId=? AND u.email=? AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`;
    const session = await prepareSession(env, { from: "user u JOIN account a ON a.userId=u.id", where, userColumn: "u.id", params: [claims.sub, claims.email] });
    const [started] = await db.batch([session.statement, db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT u.id,u.id,NULL,'login-google' FROM user u JOIN account a ON a.userId=u.id JOIN session s ON s.userId=u.id WHERE s.id=? AND ${where}`).bind(session.sessionId, claims.sub, claims.email)]);
    if (started?.meta?.changes) return seeOther(back, [cleared, session.cookie]);
    if (!linkPath) return fail();
    return await beginLink(env, { provider: "google", subject: claims.sub, email: claims.email }, back, linkPath, cleared);
  } catch {
    return fail();
  }
}
