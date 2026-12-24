// src/hosted-teams/crypto.ts
var encoder = new TextEncoder();
function base64url(bytes) {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function fromBase64url(value) {
	if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return null;
	const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4));
	return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
function randomBytes(length) {
	return crypto.getRandomValues(new Uint8Array(length));
}
function randomToken(length = 32) {
	return base64url(randomBytes(length));
}
function randomHex(length = 16) {
	return Array.from(randomBytes(length), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function sha256Bytes(value) {
	return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function sha256Hex(value) {
	return Array.from(await sha256Bytes(value), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
/** PKCE S256 challenge of a verifier (RFC 7636). */
async function pkceChallenge(verifier) {
	return base64url(await sha256Bytes(verifier));
}
var keys = /* @__PURE__ */ new Map();
function hmacKey(secret) {
	let key = keys.get(secret);
	if (!key) {
		key = crypto.subtle.importKey("raw", encoder.encode(secret), {
			name: "HMAC",
			hash: "SHA-256"
		}, false, ["sign", "verify"]);
		if (keys.size > 4) keys.clear();
		keys.set(secret, key);
	}
	return key;
}
async function hmacSign(secret, purpose, value) {
	return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`${purpose}:${value}`))));
}
/** Constant-time verification through WebCrypto; never compares signatures as strings. */
async function hmacVerify(secret, purpose, value, signature) {
	const bytes = fromBase64url(signature);
	if (!bytes || bytes.length !== 32) return false;
	return crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, encoder.encode(`${purpose}:${value}`));
}
// src/hosted-teams/http.ts
/** Headers for every protected or redirect response. */
var PRIVATE_HEADERS = Object.freeze({
	"Cache-Control": "private, no-store",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff"
});
function emptyResponse(status, extra) {
	return new Response(null, {
		status,
		headers: {
			...PRIVATE_HEADERS,
			...extra
		}
	});
}
/** 303 See Other with any number of Set-Cookie values. `location` must already be validated. */
function seeOther(location, cookies = []) {
	const response = new Response(null, {
		status: 303,
		headers: {
			...PRIVATE_HEADERS,
			Location: location
		}
	});
	for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
	return response;
}
var LOOPBACK = /* @__PURE__ */ new Set([
	"127.0.0.1",
	"localhost",
	"[::1]"
]);
/** AUTH_ORIGIN is an exact origin: https, or plain http only on a loopback host for local runs. */
function validAuthOrigin(value) {
	if (typeof value !== "string" || !URL.canParse(value)) return false;
	const url = new URL(value);
	return url.origin === value && (url.protocol === "https:" || url.protocol === "http:" && LOOPBACK.has(url.hostname));
}
/**
* The request is addressed to AUTH_ORIGIN, and an unsafe method carries an Origin header equal to it.
* Same-origin form posts send Origin; a cross-site form or a request without Origin is refused.
*/
function sameOrigin(request, env) {
	if (!validAuthOrigin(env.AUTH_ORIGIN)) return false;
	if (new URL(request.url).origin !== env.AUTH_ORIGIN) return false;
	return request.method === "GET" || request.method === "HEAD" || request.headers.get("Origin") === env.AUTH_ORIGIN;
}
/** A same-origin absolute path for a post-write redirect; anything else becomes `fallback`. Never an open redirect. */
function safeReturnPath(value, origin, fallback = "/") {
	if (typeof value !== "string" || value.length > 512 || !/^\/(?![/\\])[^\s\\]*$/.test(value)) return fallback;
	try {
		const target = new URL(value, origin);
		if (target.origin !== origin || /^\/[/\\]/.test(target.pathname)) return fallback;
		return target.pathname + target.search + target.hash;
	} catch {
		return fallback;
	}
}
/** Case-insensitive address, compared exactly otherwise: no dot or plus stripping. */
function normalizeEmail(value) {
	if (typeof value !== "string") return null;
	const email = value.trim().toLowerCase();
	return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
function validProjectId(value) {
	return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(value);
}
/** Display names: 1–80 characters after trimming, no control characters. */
function normalizeName(value) {
	if (typeof value !== "string") return null;
	const name = value.trim();
	return name.length >= 1 && name.length <= 80 && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}
function validSecret(value) {
	return typeof value === "string" && value.trim().length >= 32;
}
// src/hosted-teams/mail.ts
var MAIL_CODE_URL = "https://mail.internal/code";
/** A non-2xx response carrying `X-Composer-Mail-Handoff: rejected` confirms the provider refused the message. */
var MAIL_HANDOFF_HEADER = "X-Composer-Mail-Handoff";
/**
* Hand one code to the MAIL binding. 2xx (without a contrary header) is `accepted`; a non-2xx with the rejection
* header is `rejected`; anything else, including a thrown transport error, is `unconfirmed`. Never retried and never
* logged: an unconfirmed handoff may still deliver.
*/
async function deliverCode(env, email, code) {
	try {
		const response = await env.MAIL.fetch(new Request(MAIL_CODE_URL, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				email,
				code,
				origin: env.AUTH_ORIGIN
			})
		}));
		const handoff = response.headers.get(MAIL_HANDOFF_HEADER);
		await response.body?.cancel();
		if (response.ok && (handoff === null || handoff === "accepted")) return "accepted";
		return !response.ok && handoff === "rejected" ? "rejected" : "unconfirmed";
	} catch {
		return "unconfirmed";
	}
}
// src/hosted-teams/session.ts
/** SQL predicate: the user still holds an active role somewhere, or founded the installation. */
var ACTIVE_USER_SQL = (id) => `(EXISTS(SELECT 1 FROM team_project_members WHERE user_id=${id} AND role IN ('admin','member')) OR EXISTS(SELECT 1 FROM team_installation WHERE founder=${id}))`;
var SESSION_LIFETIME_SECONDS = 28800;
var PURPOSE = "zudo-composer-session";
/** `__Host-` (Secure, Path=/, no Domain) on https; a plain name on a loopback http origin, where `__Host-` is refused. */
function sessionCookieName(env) {
	return env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-session" : "zc-session";
}
function cookie(env, value, maxAge) {
	return `${sessionCookieName(env)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
function clearedSessionCookie(env) {
	return cookie(env, "", 0);
}
function readCookie(request, name) {
	const header = request.headers.get("Cookie");
	if (!header) return null;
	let found = null;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index < 0 || part.slice(0, index).trim() !== name) continue;
		if (found !== null) return null;
		found = part.slice(index + 1).trim();
	}
	return found;
}
/**
* A prepared session insert plus its Set-Cookie value. Internal: `select` is fixed SQL written in this module's callers
* (never request input), and the statement joins the same D1 batch as the condition that admits the person.
*/
async function prepareSession(env, select) {
	if (!validSecret(env.AUTH_SECRET) || !validAuthOrigin(env.AUTH_ORIGIN)) throw new Error("Hosted teams configuration is incomplete.");
	const token = randomToken(32);
	const sessionId = randomHex(16);
	return {
		statement: env.DB.prepare(`INSERT INTO session(id,userId,token,expiresAt,createdAt,updatedAt)
 SELECT ?,${select.userColumn},?,datetime('now','+${SESSION_LIFETIME_SECONDS} seconds'),datetime('now'),datetime('now') FROM ${select.from} WHERE ${select.where}`).bind(sessionId, await sha256Hex(token), ...select.params),
		sessionId,
		cookie: cookie(env, `${token}.${await hmacSign(env.AUTH_SECRET, PURPOSE, token)}`, SESSION_LIFETIME_SECONDS)
	};
}
async function tokenDigest(request, env) {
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
async function resolveIdentity(request, env) {
	const digest = await tokenDigest(request, env);
	if (!digest) return null;
	const row = await env.DB.prepare(`SELECT s.id AS sessionId, u.id AS userId, u.email, u.name FROM session s JOIN user u ON u.id=s.userId
 WHERE s.token=? AND s.expiresAt>datetime('now') AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`).bind(digest).first();
	return row ? {
		userId: row.userId,
		email: row.email,
		name: row.name,
		sessionId: row.sessionId
	} : null;
}
/** Delete the session (when the cookie verifies) and clear the cookie. Same-origin POST only; 303 to `location`. */
async function signOut(request, env, location = "/") {
	if (request.method !== "POST" || !sameOrigin(request, env)) return emptyResponse(403);
	const digest = await tokenDigest(request, env);
	if (digest) await env.DB.batch([env.DB.prepare("DELETE FROM session WHERE token=?").bind(digest)]);
	return seeOther(location, [clearedSessionCookie(env)]);
}
/** Remove expired sessions and verification rows; safe to call from a scheduled handler. */
async function pruneExpired(db) {
	await db.batch([
		db.prepare("DELETE FROM session WHERE expiresAt<=datetime('now')"),
		db.prepare("DELETE FROM verification WHERE expiresAt<=datetime('now')"),
		db.prepare("DELETE FROM team_codes WHERE expires<=unixepoch()-86400")
	]);
}
// src/hosted-teams/codes.ts
var CODE_LIFETIME_SECONDS = 900;
var CODE_RESEND_INTERVAL_SECONDS = 60;
var TeamsConfigurationError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "TeamsConfigurationError";
	}
};
function bootstrapSettings(options = {}) {
	const policy = options.projectCreation ?? "bootstrap-only";
	if (![
		"bootstrap-only",
		"founders",
		"any-verified-user"
	].includes(policy)) throw new TeamsConfigurationError("Unknown project-creation policy.");
	const supplied = options.bootstrapProject;
	if (!supplied) {
		if (policy === "bootstrap-only") throw new TeamsConfigurationError("The bootstrap-only policy needs a bootstrap project.");
		return {
			policy,
			project: null
		};
	}
	const name = normalizeName(supplied.name);
	if (!validProjectId(supplied.id) || !name) throw new TeamsConfigurationError("The bootstrap project needs a valid id and name.");
	return {
		policy,
		project: {
			id: supplied.id,
			name
		}
	};
}
function normalizeCode(value) {
	if (typeof value !== "string") return null;
	const code = value.trim().toLowerCase();
	return /^[a-f0-9]{32}$/.test(code) ? code : null;
}
async function issueLoginCode(env, emailInput, options = {}, delivery = {}) {
	const email = normalizeEmail(emailInput);
	if (!email) return "suppressed";
	const bootstrap = normalizeEmail(env.BOOTSTRAP_EMAIL) === email && !await env.DB.prepare("SELECT 1 AS enrolled FROM team_installation").first();
	const settings = bootstrap ? bootstrapSettings(options) : {
		policy: null,
		project: null
	};
	const code = randomHex(16);
	const [result] = await env.DB.batch([env.DB.prepare(`INSERT INTO team_codes(digest,email,kind,project_id,project_name,policy,expires)
 SELECT ?1,?2,k.kind,CASE WHEN k.kind='bootstrap' THEN ?4 END,CASE WHEN k.kind='bootstrap' THEN ?5 END,CASE WHEN k.kind='bootstrap' THEN ?6 END,unixepoch()+900
 FROM (SELECT CASE WHEN ?3=1 AND NOT EXISTS(SELECT 1 FROM team_installation) THEN 'bootstrap' ELSE 'login' END AS kind) k
 WHERE NOT EXISTS(SELECT 1 FROM team_codes WHERE email=?2 AND kind<>'invite' AND consumed IS NULL AND expires>unixepoch()+840)
 AND (k.kind='bootstrap' OR EXISTS(SELECT 1 FROM user u WHERE u.email=?2 AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}))`).bind(await sha256Hex(code), email, bootstrap ? 1 : 0, settings.project?.id ?? null, settings.project?.name ?? null, settings.policy)]);
	if (!result?.meta?.changes) return "suppressed";
	if (delivery.waitUntil) {
		delivery.waitUntil(deliverCode(env, email, code).catch(() => "unconfirmed"));
		return "queued";
	}
	return deliverCode(env, email, code);
}
/**
* Redeem a code and start a session in the same D1 batch: a login code signs an active member in; the bootstrap code
* enrolls the founder (installation, fixed project, admin membership); an invitation code joins its project as a
* member, creating the user when needed. Every invalid, expired, consumed or cancelled code answers null alike.
*/
async function redeemCode(env, codeInput) {
	const code = normalizeCode(codeInput);
	if (!code) return null;
	const digest = await sha256Hex(code), redemption = randomHex(16);
	const db = env.DB;
	const consume = db.prepare(`UPDATE team_codes SET consumed=unixepoch(),redemption=?2
 WHERE digest=?1 AND consumed IS NULL AND expires>unixepoch() AND (
 (kind='login' AND EXISTS(SELECT 1 FROM user u WHERE u.email=team_codes.email AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}))
 OR (kind='bootstrap' AND email=?3 AND NOT EXISTS(SELECT 1 FROM team_installation))
 OR (kind='invite'
  AND EXISTS(SELECT 1 FROM team_invitations i WHERE i.id=team_codes.invitation_id AND i.generation=team_codes.generation
   AND i.project_id=team_codes.project_id AND i.email=team_codes.email AND i.status='pending' AND i.expires>unixepoch())
  AND EXISTS(SELECT 1 FROM team_project_members m WHERE m.project_id=team_codes.project_id AND m.user_id=team_codes.issuer AND m.role='admin')
  AND NOT EXISTS(SELECT 1 FROM team_project_members m JOIN user u ON u.id=m.user_id
   WHERE m.project_id=team_codes.project_id AND u.email=team_codes.email AND m.role IN ('admin','member')))
) RETURNING email, kind, project_id AS projectId`).bind(digest, redemption, normalizeEmail(env.BOOTSTRAP_EMAIL) ?? "");
	const session = await prepareSession(env, {
		from: "team_codes c JOIN user u ON u.email=c.email",
		where: "c.digest=? AND c.redemption=? AND u.emailVerified=1",
		userColumn: "u.id",
		params: [digest, redemption]
	});
	const audit = db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT u.id,u.id,NULL,'login-code' FROM team_codes c JOIN user u ON u.email=c.email WHERE c.digest=? AND c.redemption=?`).bind(digest, redemption);
	const [consumed, started] = await db.batch([
		consume,
		session.statement,
		audit
	]);
	const row = consumed?.results?.[0];
	if (!row || !started?.meta?.changes) return null;
	return {
		cookie: session.cookie,
		sessionId: session.sessionId,
		email: row.email,
		kind: row.kind,
		projectId: row.projectId
	};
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
		if (start.connect ? !identity || await googleStatus(env, identity.userId) !== "available" : identity) return seeOther(failure);
		const state = randomToken(32), verifier = randomToken(48), nonce = randomToken(24);
		const back = start.connect ? safeReturnPath(options.connectedPath ?? "/account", env.AUTH_ORIGIN, "/") : safeReturnPath(start.back, env.AUTH_ORIGIN, "/");
		const value = {
			verifier,
			nonce,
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
	if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255 || !email) return null;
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
	if (!googleEnabled(env)) return emptyResponse(404);
	if (request.method !== "GET" || !sameOrigin(request, env) || new URL(request.url).pathname !== "/api/auth/callback/google") return emptyResponse(403);
	const failure = safeReturnPath(options.failurePath ?? "/account?google=failed", env.AUTH_ORIGIN, "/");
	const fetcher = options.fetch ?? ((input) => fetch(input));
	const cleared = bindingCookie(env, "", 0);
	const fail = () => seeOther(failure, [cleared]);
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
		const code = params.get("code");
		if (params.has("error") || !code || params.getAll("code").length !== 1 || code.length > 2048) return fail();
		const identity = await resolveIdentity(request, env);
		if ((identity?.sessionId ?? null) !== stored.session) return fail();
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
 WHERE u.id=?3 AND u.email=?4 AND u.emailVerified=1 AND s.id=?5 AND s.expiresAt>datetime('now') AND ${ACTIVE_USER_SQL("u.id")}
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
		return started?.meta?.changes ? seeOther(safeReturnPath(stored.back, env.AUTH_ORIGIN, "/"), [cleared, session.cookie]) : fail();
	} catch {
		return fail();
	}
}
export { safeReturnPath as A, sha256Hex as B, MAIL_CODE_URL as C, emptyResponse as D, PRIVATE_HEADERS as E, validSecret as F, base64url as I, pkceChallenge as L, seeOther as M, validAuthOrigin as N, normalizeEmail as O, validProjectId as P, randomHex as R, signOut as S, deliverCode as T, SESSION_LIFETIME_SECONDS as _, googleCallback as a, resolveIdentity as b, googleStatus as c, CODE_RESEND_INTERVAL_SECONDS as d, TeamsConfigurationError as f, ACTIVE_USER_SQL as g, redeemCode as h, GOOGLE_TOKEN_ENDPOINT as i, sameOrigin as j, normalizeName as k, verifyGoogleIdToken as l, normalizeCode as m, GOOGLE_CALLBACK_PATH as n, googleEnabled as o, issueLoginCode as p, GOOGLE_JWKS_ENDPOINT as r, googleStart as s, GOOGLE_AUTHORIZATION_ENDPOINT as t, CODE_LIFETIME_SECONDS as u, clearedSessionCookie as v, MAIL_HANDOFF_HEADER as w, sessionCookieName as x, pruneExpired as y, randomToken as z };
