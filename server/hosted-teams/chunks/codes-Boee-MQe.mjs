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
	"Cache-Control": "private, no-store, no-transform",
	"Referrer-Policy": "same-origin",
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
async function deliverCode(env, email, code, purpose) {
	try {
		const response = await env.MAIL.fetch(new Request(MAIL_CODE_URL, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				email,
				code,
				origin: env.AUTH_ORIGIN,
				purpose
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
	const disconnect = request.method === "POST" && new URL(request.url).pathname.endsWith("/settings/apps");
	const row = await env.DB.prepare(`SELECT s.id AS sessionId, u.id AS userId, u.email, u.name FROM session s JOIN user u ON u.id=s.userId
 WHERE s.token=? AND ${disconnect ? FRESH_SESSION_SQL : "s.expiresAt>datetime('now')"} AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`).bind(digest).first();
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
var FRESH_SESSION_SQL = "s.createdAt BETWEEN datetime('now','-5 minutes') AND datetime('now') AND s.expiresAt>datetime('now')";
async function freshSession(env, viewer) {
	return !!await env.DB.prepare(`SELECT 1 FROM session s JOIN user u ON u.id=s.userId
 WHERE s.id=? AND u.id=? AND u.email=? AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")} AND ${FRESH_SESSION_SQL}`).bind(viewer.sessionId, viewer.userId, viewer.email).first();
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
	return issueCode(env, emailInput, options, delivery);
}
var linkCodeDigest = async (id, code) => "link:" + await sha256Hex(id + ":" + code);
async function issueCode(env, emailInput, options, delivery, link) {
	const email = normalizeEmail(emailInput);
	if (!email) return "suppressed";
	const bootstrap = !link && normalizeEmail(env.BOOTSTRAP_EMAIL) === email && !await env.DB.prepare("SELECT 1 AS enrolled FROM team_installation").first();
	const settings = bootstrap ? bootstrapSettings(options) : {
		policy: null,
		project: null
	};
	const code = randomHex(16);
	const issue = env.DB.prepare(`INSERT INTO team_codes(digest,email,kind,project_id,project_name,policy,expires)
 SELECT ?1,?2,k.kind,CASE WHEN k.kind='bootstrap' THEN ?4 END,CASE WHEN k.kind='bootstrap' THEN ?5 END,CASE WHEN k.kind='bootstrap' THEN ?6 END,unixepoch()+900
 FROM (SELECT CASE WHEN ?3=1 AND NOT EXISTS(SELECT 1 FROM team_installation) THEN 'bootstrap' ELSE 'login' END AS kind) k
 WHERE NOT EXISTS(SELECT 1 FROM team_codes WHERE email=?2 AND kind<>'invite' AND consumed IS NULL AND expires>unixepoch()+840)
 AND (?7 IS NULL OR EXISTS(SELECT 1 FROM verification WHERE id=?7 AND identifier=?8 AND expiresAt>datetime('now')))
 AND (k.kind='bootstrap' OR EXISTS(SELECT 1 FROM user u WHERE u.email=?2 AND (?7 IS NULL OR u.id=?9) AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}))`).bind(link ? await linkCodeDigest(link.id, code) : await sha256Hex(code), email, bootstrap ? 1 : 0, settings.project?.id ?? null, settings.project?.name ?? null, settings.policy, link?.id ?? null, link?.identifier ?? null, link?.userId ?? null);
	const [result] = await env.DB.batch(link ? [issue, env.DB.prepare(`UPDATE verification SET value=json_set(value,'$.failures',0)
 WHERE id=? AND identifier=? AND changes()=1`).bind(link.id, link.identifier)] : [issue]);
	if (!result?.meta?.changes) return "suppressed";
	const handoff = deliverCode(env, email, code, link ? "google-link" : void 0);
	if (delivery.waitUntil) {
		delivery.waitUntil(handoff.catch(() => "unconfirmed"));
		return "queued";
	}
	return handoff;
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
export { validAuthOrigin as A, sha256Bytes as B, PRIVATE_HEADERS as C, safeReturnPath as D, normalizeName as E, hmacSign as F, hmacVerify as I, pkceChallenge as L, validSecret as M, base64url as N, sameOrigin as O, fromBase64url as P, randomHex as R, deliverCode as S, normalizeEmail as T, sha256Hex as V, resolveIdentity as _, issueLoginCode as a, MAIL_CODE_URL as b, redeemCode as c, SESSION_LIFETIME_SECONDS as d, clearedSessionCookie as f, readCookie as g, pruneExpired as h, issueCode as i, validProjectId as j, seeOther as k, ACTIVE_USER_SQL as l, prepareSession as m, CODE_RESEND_INTERVAL_SECONDS as n, linkCodeDigest as o, freshSession as p, TeamsConfigurationError as r, normalizeCode as s, CODE_LIFETIME_SECONDS as t, FRESH_SESSION_SQL as u, sessionCookieName as v, emptyResponse as w, MAIL_HANDOFF_HEADER as x, signOut as y, randomToken as z };
