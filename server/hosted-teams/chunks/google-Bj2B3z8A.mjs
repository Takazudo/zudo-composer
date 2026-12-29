import { D as safeReturnPath, F as hmacSign, I as hmacVerify, L as pkceChallenge, O as sameOrigin, P as fromBase64url, R as randomHex, T as normalizeEmail, V as sha256Hex, _ as resolveIdentity, g as readCookie, i as issueCode, k as seeOther, l as ACTIVE_USER_SQL, m as prepareSession, o as linkCodeDigest, p as freshSession, s as normalizeCode, u as FRESH_SESSION_SQL, w as emptyResponse, z as randomToken } from "./codes-Boee-MQe.mjs";
// src/hosted-teams/account-link.ts
var lifetime = 600;
var cookieName = (env) => env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-link" : "zc-link";
function cookie(env, token = "") {
	return `${cookieName(env)}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${token ? lifetime : 0}`;
}
var identifierFor = async (token) => `account-link:${await sha256Hex(token)}`;
var eligible = `u.email=?1 AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId=?2 AND (accountId=?3 OR userId=u.id))`;
async function beginLink(env, identity, back, path, cleared) {
	const token = randomToken();
	const member = await env.DB.prepare(`SELECT u.id FROM user u WHERE ${eligible}`).bind(identity.email, identity.provider, identity.subject).first();
	const candidate = {
		...identity,
		back,
		userId: member?.id ?? null
	};
	await env.DB.batch([env.DB.prepare(`INSERT INTO verification(id,identifier,value,expiresAt,createdAt,updatedAt)
 VALUES(?,?,?,datetime('now','+${lifetime} seconds'),datetime('now'),datetime('now'))`).bind(randomHex(), await identifierFor(token), JSON.stringify(candidate))]);
	return seeOther(path, [cleared, cookie(env, token)]);
}
async function pendingLink(request, env) {
	const token = readCookie(request, cookieName(env));
	if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
	const identifier = await identifierFor(token);
	const row = await env.DB.prepare("SELECT id,value FROM verification WHERE identifier=? AND expiresAt>datetime('now')").bind(identifier).first();
	if (!row) return null;
	const candidate = JSON.parse(row.value);
	return {
		...candidate,
		id: row.id,
		identifier,
		back: safeReturnPath(candidate.back, env.AUTH_ORIGIN, "/")
	};
}
async function cancelLink(env, link, destination) {
	await env.DB.batch([env.DB.prepare("DELETE FROM verification WHERE identifier=? AND id=?").bind(link.identifier, link.id)]);
	return seeOther(destination, [cookie(env)]);
}
async function sendLinkCode(env, link, delivery) {
	await issueCode(env, link.email, {}, delivery, link);
}
async function confirmLink(env, link, input) {
	const code = normalizeCode(input);
	const db = env.DB;
	const digest = await linkCodeDigest(link.id, code ?? "");
	const accountId = randomHex();
	const insert = db.prepare(`INSERT INTO account(id,userId,accountId,providerId,createdAt,updatedAt)
 SELECT ?4,u.id,?3,?2,datetime('now'),datetime('now') FROM user u
 WHERE ${eligible} AND u.id=?5
 AND EXISTS(SELECT 1 FROM verification WHERE identifier=?6 AND id=?7 AND expiresAt>datetime('now') AND coalesce(json_extract(value,'$.failures'),0)<5)
 AND EXISTS(SELECT 1 FROM team_codes WHERE digest=?8 AND email=u.email AND kind='login' AND consumed IS NULL AND expires>unixepoch())`).bind(link.email, link.provider, link.subject, accountId, link.userId, link.identifier, link.id, digest);
	const session = await prepareSession(env, {
		from: "account a",
		where: "a.id=?",
		userColumn: "a.userId",
		params: [accountId]
	});
	const [linked] = await db.batch([
		insert,
		db.prepare(`UPDATE verification SET value=json_set(value,'$.failures',coalesce(json_extract(value,'$.failures'),0)+1)
 WHERE identifier=? AND id=? AND coalesce(json_extract(value,'$.failures'),0)<5 AND NOT EXISTS(SELECT 1 FROM account WHERE id=?)`).bind(link.identifier, link.id, accountId),
		db.prepare("UPDATE team_codes SET consumed=unixepoch(),redemption=? WHERE digest=? AND EXISTS(SELECT 1 FROM account WHERE id=?)").bind(randomHex(), digest, accountId),
		session.statement,
		db.prepare("DELETE FROM verification WHERE identifier=? AND EXISTS(SELECT 1 FROM account WHERE id=?)").bind(link.identifier, accountId),
		db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT userId,userId,NULL,'google-connected' FROM account WHERE id=?
 UNION ALL SELECT userId,userId,NULL,'login-code' FROM account WHERE id=?`).bind(accountId, accountId)
	]);
	return linked?.meta?.changes ? seeOther(link.back, [cookie(env), session.cookie]) : null;
}
// src/hosted-teams/google.ts
var GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
var GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
var GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";
var GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
var GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
var STATE_LIFETIME_SECONDS = 600;
function googleEnabled(env) {
	return [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET].every((value) => typeof value === "string" && value.length > 0 && !/\s/.test(value));
}
async function googleStatus(env, userId) {
	if (!googleEnabled(env)) return "disabled";
	return await env.DB.prepare("SELECT 1 FROM account WHERE providerId='google' AND userId=?").bind(userId).first() ? "connected" : "available";
}
var stateIdentifier = async (state) => `google-state:${await sha256Hex(state)}`;
var BINDING_PURPOSE = "zudo-composer-google-state";
var bindingCookieName = (env) => env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-google" : "zc-google";
var bindingCookie = (env, value, maxAge) => `${bindingCookieName(env)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
function readBinding(request, env) {
	const values = (request.headers.get("Cookie") ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(`${bindingCookieName(env)}=`));
	return values.length === 1 ? values[0].slice(bindingCookieName(env).length + 1) : null;
}
var purpose = "settings-connect-google";
var intent = (viewer) => JSON.stringify([
	viewer.sessionId,
	viewer.userId,
	viewer.email
]);
/** Include this value only in the signed-in user's explicit Connect form. */
async function googleConnectionProof(env, viewer) {
	return await freshSession(env, viewer) ? hmacSign(env.AUTH_SECRET, purpose, intent(viewer)) : null;
}
/**
* Begin a Google flow from a same-origin form POST. `connect` requires a signed-in active person without a connected
* Google account; sign-in requires that nobody is signed in. Answers 303 to Google, or to the failure path.
*/
async function googleStart(request, env, start, options = {}) {
	if (!googleEnabled(env)) return emptyResponse(404);
	if (request.method !== "POST" || !sameOrigin(request, env)) return emptyResponse(403);
	const failure = safeReturnPath(options.failurePath ?? "/account?google=failed", env.AUTH_ORIGIN, "/");
	try {
		const identity = await resolveIdentity(request, env);
		if (start.connect ? !identity || !start.confirmation || !await hmacVerify(env.AUTH_SECRET, purpose, intent(identity), start.confirmation) || !await freshSession(env, identity) || await googleStatus(env, identity.userId) !== "available" : identity) return seeOther(failure);
		const state = randomToken(32), verifier = randomToken(48), nonce = randomToken(24);
		const back = start.connect ? safeReturnPath(options.connectedPath ?? "/account", env.AUTH_ORIGIN, "/") : safeReturnPath(start.back, env.AUTH_ORIGIN, "/");
		const value = {
			verifier,
			nonce,
			user: identity?.userId ?? null,
			email: identity?.email ?? null,
			session: identity?.sessionId ?? null,
			back
		};
		await env.DB.batch([env.DB.prepare(`INSERT INTO verification(id,identifier,value,expiresAt,createdAt,updatedAt)
 VALUES(?,?,?,datetime('now','+${STATE_LIFETIME_SECONDS} seconds'),datetime('now'),datetime('now'))`).bind(randomHex(16), await stateIdentifier(state), JSON.stringify(value))]);
		const target = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
		for (const [key, item] of Object.entries({
			client_id: env.GOOGLE_CLIENT_ID,
			redirect_uri: env.AUTH_ORIGIN + GOOGLE_CALLBACK_PATH,
			response_type: "code",
			scope: "openid email",
			state,
			nonce,
			code_challenge: await pkceChallenge(verifier),
			code_challenge_method: "S256",
			prompt: "select_account"
		})) target.searchParams.set(key, item);
		return seeOther(target.href, [bindingCookie(env, await hmacSign(env.AUTH_SECRET, BINDING_PURPOSE, state), STATE_LIFETIME_SECONDS)]);
	} catch {
		return seeOther(failure);
	}
}
function decodeJson(segment) {
	const bytes = fromBase64url(segment);
	if (!bytes) return null;
	try {
		const value = JSON.parse(new TextDecoder().decode(bytes));
		return value && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}
/** Verify a Google ID token's RS256 signature against Google's published keys and every claim this flow relies on. */
async function verifyGoogleIdToken(token, expected) {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	const header = decodeJson(parts[0]), claims = decodeJson(parts[1]), signature = fromBase64url(parts[2]);
	if (!header || !claims || !signature || header.alg !== "RS256" || typeof header.kid !== "string") return null;
	const response = await expected.fetch(new Request(GOOGLE_JWKS_ENDPOINT, { headers: { Accept: "application/json" } }));
	if (!response.ok) return null;
	const keys = (await response.json()).keys;
	const jwk = Array.isArray(keys) ? keys.find((key) => key?.kid === header.kid && key?.kty === "RSA") : void 0;
	if (!jwk) return null;
	const key = await crypto.subtle.importKey("jwk", {
		kty: "RSA",
		n: jwk.n,
		e: jwk.e,
		alg: "RS256",
		ext: true
	}, {
		name: "RSASSA-PKCS1-v1_5",
		hash: "SHA-256"
	}, false, ["verify"]);
	if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) return null;
	const now = expected.now ?? Math.floor(Date.now() / 1e3);
	const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
	if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.includes(claims.iss) || !audience.includes(expected.clientId)) return null;
	if ((audience.length > 1 || claims.azp !== void 0) && claims.azp !== expected.clientId) return null;
	if (typeof claims.exp !== "number" || claims.exp <= now || typeof claims.iat !== "number" || claims.iat > now + 300) return null;
	if (claims.nonce !== expected.nonce || claims.email_verified !== true) return null;
	const email = normalizeEmail(claims.email);
	if (typeof claims.sub !== "string" || !claims.sub.trim() || claims.sub.length > 255 || !email) return null;
	return {
		sub: claims.sub,
		email
	};
}
/**
* Google's redirect back to `<AUTH_ORIGIN>/api/auth/callback/google`. The state is single use and bound to the session
* that started a connection (or to no session for a sign-in). A cancelled prompt, any mismatch or any error lands on
* the failure path without a session.
*/
async function googleCallback(request, env, options = {}) {
	return handleGoogleCallback(request, env, options);
}
/** Only the hosted console mounts the code confirmation routes. */
async function handleGoogleCallback(request, env, options, linkPath) {
	if (!googleEnabled(env)) return emptyResponse(404);
	if (request.method !== "GET" || !sameOrigin(request, env) || new URL(request.url).pathname !== "/api/auth/callback/google") return emptyResponse(403);
	const failure = safeReturnPath(options.failurePath ?? "/account?google=failed", env.AUTH_ORIGIN, "/");
	const fetcher = options.fetch ?? ((input) => fetch(input));
	const cleared = bindingCookie(env, "", 0);
	let failurePath = failure;
	const fail = () => seeOther(failurePath, [cleared]);
	try {
		const params = new URL(request.url).searchParams;
		const state = params.get("state");
		if (!state || params.getAll("state").length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state)) return fail();
		const binding = readBinding(request, env);
		if (!binding || !await hmacVerify(env.AUTH_SECRET, BINDING_PURPOSE, state, binding)) return fail();
		const [consumed] = await env.DB.batch([env.DB.prepare("DELETE FROM verification WHERE identifier=? AND expiresAt>datetime('now') RETURNING value").bind(await stateIdentifier(state))]);
		const raw = (consumed?.results?.[0])?.value;
		if (!raw) return fail();
		const stored = JSON.parse(raw);
		const back = safeReturnPath(stored.back, env.AUTH_ORIGIN, "/");
		if (linkPath && !stored.session) failurePath = failure + "?back=" + encodeURIComponent(back);
		const code = params.get("code");
		if (params.has("error") || !code || params.getAll("code").length !== 1 || code.length > 2048) return fail();
		const identity = await resolveIdentity(request, env);
		if ((identity?.sessionId ?? null) !== stored.session) return fail();
		if (identity && (identity.userId !== stored.user || identity.email !== stored.email || !await freshSession(env, identity))) return fail();
		const exchange = await fetcher(new Request(GOOGLE_TOKEN_ENDPOINT, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				Accept: "application/json"
			},
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				client_id: env.GOOGLE_CLIENT_ID,
				client_secret: env.GOOGLE_CLIENT_SECRET,
				redirect_uri: env.AUTH_ORIGIN + GOOGLE_CALLBACK_PATH,
				code_verifier: stored.verifier
			})
		}));
		if (!exchange.ok) return fail();
		const idToken = (await exchange.json()).id_token;
		const claims = typeof idToken === "string" ? await verifyGoogleIdToken(idToken, {
			clientId: env.GOOGLE_CLIENT_ID,
			nonce: stored.nonce,
			fetch: fetcher
		}) : null;
		if (!claims) return fail();
		const db = env.DB;
		if (identity) {
			const accountId = randomHex(16);
			const [linked] = await db.batch([db.prepare(`INSERT INTO account(id,userId,accountId,providerId,createdAt,updatedAt)
 SELECT ?1,u.id,?2,'google',datetime('now'),datetime('now') FROM user u JOIN session s ON s.userId=u.id
 WHERE u.id=?3 AND u.email=?4 AND u.emailVerified=1 AND s.id=?5 AND ${FRESH_SESSION_SQL} AND ${ACTIVE_USER_SQL("u.id")}
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId='google' AND (accountId=?2 OR userId=?3))`).bind(accountId, claims.sub, identity.userId, claims.email, identity.sessionId), db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT userId,userId,NULL,'google-connected' FROM account WHERE id=?").bind(accountId)]);
			return linked?.meta?.changes ? seeOther(safeReturnPath(stored.back, env.AUTH_ORIGIN, "/"), [cleared]) : fail();
		}
		const where = `a.providerId='google' AND a.accountId=? AND u.email=? AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`;
		const session = await prepareSession(env, {
			from: "user u JOIN account a ON a.userId=u.id",
			where,
			userColumn: "u.id",
			params: [claims.sub, claims.email]
		});
		const [started] = await db.batch([session.statement, db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT u.id,u.id,NULL,'login-google' FROM user u JOIN account a ON a.userId=u.id JOIN session s ON s.userId=u.id WHERE s.id=? AND ${where}`).bind(session.sessionId, claims.sub, claims.email)]);
		if (started?.meta?.changes) return seeOther(back, [cleared, session.cookie]);
		if (!linkPath) return fail();
		return await beginLink(env, {
			provider: "google",
			subject: claims.sub,
			email: claims.email
		}, back, linkPath, cleared);
	} catch {
		return fail();
	}
}
export { googleCallback as a, googleStart as c, verifyGoogleIdToken as d, cancelLink as f, sendLinkCode as h, GOOGLE_TOKEN_ENDPOINT as i, googleStatus as l, pendingLink as m, GOOGLE_CALLBACK_PATH as n, googleConnectionProof as o, confirmLink as p, GOOGLE_JWKS_ENDPOINT as r, googleEnabled as s, GOOGLE_AUTHORIZATION_ENDPOINT as t, handleGoogleCallback as u };
