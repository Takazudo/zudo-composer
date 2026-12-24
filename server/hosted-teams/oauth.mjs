import { A as hmacSign, C as sameOrigin, D as validSecret, E as validProjectId, F as sha256Bytes, I as sha256Hex, M as pkceChallenge, N as randomHex, P as randomToken, T as validAuthOrigin, f as resolveIdentity, j as hmacVerify, v as PRIVATE_HEADERS, w as seeOther, x as normalizeName, y as emptyResponse } from "./chunks/codes-B4SNil7B.mjs";
import { S as grantableScopes, f as projectRole, n as parseClientRegistry, t as clientFor, y as APP_SCOPES } from "./chunks/registry-BwPTfFbO.mjs";
// src/hosted-teams/oauth-views.ts
/** Shown next to each scope on the consent page and in Connected apps. */
var OAUTH_SCOPE_DESCRIPTIONS = Object.freeze({
	read: "Read published Content and the drafts members can see",
	propose: "Propose field changes for a person to review; nothing is saved until a member applies it",
	publish: "Publish changes a member has reviewed"
});
function escapeHtml(value) {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&#39;");
}
function documentOf(title, body, stylesheet) {
	const link = stylesheet ? `<link rel="stylesheet" href="${escapeHtml(stylesheet)}">` : "";
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${link}</head><body><main class="zc-oauth"><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}
var date = (seconds) => (/* @__PURE__ */ new Date(seconds * 1e3)).toISOString().slice(0, 16).replace("T", " ") + " UTC";
function renderConsentPage(view) {
	const feedback = view.message ? `<p role="alert" id="consent-feedback">${escapeHtml(view.message)}</p>` : "";
	const boxes = view.scopes.map(({ scope, description }) => `<p><label><input type="checkbox" name="scope" value="${escapeHtml(scope)}"> <strong>${escapeHtml(scope)}</strong>: ${escapeHtml(description)}</label></p>`).join("");
	return documentOf("Connect an app", `<p>${escapeHtml(view.client.id)} asks to act as ${escapeHtml(view.person.name)} (${escapeHtml(view.person.email)}) in the project ${escapeHtml(view.project.name)} for up to 30 days. It renews its access on its own until then. You can revoke it at any time under Connected apps.</p>
<p>Resource: <code>${escapeHtml(view.resource)}</code></p>
<form method="post" action="${escapeHtml(view.action)}">${feedback}<fieldset${view.message ? " aria-describedby=\"consent-feedback\"" : ""}><legend>Choose what to allow</legend>${boxes}</fieldset>
<p><button type="submit" name="decision" value="allow">Allow selected</button> <button type="submit" name="decision" value="deny">Deny</button></p></form>`, view.stylesheet);
}
function renderErrorPage(view) {
	return documentOf(view.title, `<p>${escapeHtml(view.message)}</p>`, view.stylesheet);
}
function renderConnectionsPage(view) {
	const notice = view.revoked ? "<p role=\"status\">The connection was revoked. Its tokens no longer work.</p>" : "";
	const rows = view.connections.map((connection) => `<li><p><strong>${escapeHtml(connection.clientId)}</strong> in ${escapeHtml(connection.projectName)}: ${connection.scopes.map(escapeHtml).join(", ")}</p>
<p>Connected ${date(connection.created)}. Last used ${connection.lastUsed === null ? "never" : date(connection.lastUsed)}. Expires ${date(connection.expires)}.</p>
<form method="post" action="${escapeHtml(view.action)}"><input type="hidden" name="grant" value="${escapeHtml(connection.grantId)}"><button type="submit">Revoke</button></form></li>`).join("");
	return documentOf("Connected apps", `${notice}<p>Apps you connected as ${escapeHtml(view.person.email)}.</p>${rows ? `<ul>${rows}</ul>` : "<p>No connected apps.</p>"}`, view.stylesheet);
}
// src/hosted-teams/oauth.ts
var OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
var OAUTH_TOKEN_PATH = "/oauth/token";
var OAUTH_REVOKE_PATH = "/oauth/revoke";
var OAUTH_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";
var OAUTH_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
var OAUTH_CODE_LIFETIME_SECONDS = 60;
var OAUTH_ACCESS_LIFETIME_SECONDS = 900;
var OAUTH_CONNECTION_LIFETIME_SECONDS = 2592e3;
var OAUTH_REPLAY_GRACE_SECONDS = 60;
/** Prefix of admin-issued read credentials; only routes that opt in with `readCredentials` accept them. */
var READ_CREDENTIAL_PREFIX = "zcb_";
var PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/;
var validPath = (value) => typeof value === "string" && value.length <= 200 && PATH.test(value) && !value.split("/").some((part) => part === "." || part === "..");
var now = () => Math.floor(Date.now() / 1e3);
var scopeList = (value) => APP_SCOPES.filter((scope) => value.split(" ").includes(scope));
var subset = (scopes, allowed) => scopes.every((scope) => allowed.includes(scope));
var changes = (result) => result?.meta?.changes ?? 0;
var ACTIVE_GRANT = (grant) => `EXISTS(SELECT 1 FROM team_oauth_grants g JOIN team_project_members m ON m.project_id=g.project_id AND m.user_id=g.user_id WHERE g.id=${grant} AND m.role IN ('admin','member'))`;
/** Constant-time string equality: both sides are hashed first, so neither length nor content leaks through timing. */
async function timingSafeEqual(a, b) {
	const [x, y] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
	let difference = 0;
	for (let index = 0; index < x.length; index++) difference |= x[index] ^ y[index];
	return difference === 0;
}
var accessToken = async (secret, grant, turn) => `zca_${await hmacSign(secret, "zudo-composer-oauth-access", `${grant}:${turn}`)}`;
var refreshToken = async (secret, grant, turn) => `zcr_${grant}.${turn}.${await hmacSign(secret, "zudo-composer-oauth-refresh", `${grant}:${turn}`)}`;
var REFRESH = /^zcr_([a-f0-9]{32})\.(0|[1-9]\d{0,8})\.([A-Za-z0-9_-]{43})$/;
/** The grant and turn of a refresh token whose signature verifies under AUTH_SECRET, or null. */
async function parseRefresh(secret, value) {
	const match = REFRESH.exec(value);
	if (!match) return null;
	const [, grant, turn, mac] = match;
	return await hmacVerify(secret, "zudo-composer-oauth-refresh", `${grant}:${turn}`, mac) ? {
		grant,
		turn: Number(turn)
	} : null;
}
var CORS = { "Access-Control-Allow-Origin": "*" };
var JSON_HEADERS = {
	...PRIVATE_HEADERS,
	"Cache-Control": "no-store",
	Pragma: "no-cache",
	"Content-Type": "application/json; charset=utf-8"
};
function json(status, body, extra = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			...JSON_HEADERS,
			...extra
		}
	});
}
var tokenError = (code, status = 400) => json(status, { error: code }, {
	...CORS,
	...status === 401 ? { "WWW-Authenticate": "Basic realm=\"oauth\"" } : {}
});
var preflight = (methods) => new Response(null, {
	status: 204,
	headers: {
		...CORS,
		"Access-Control-Allow-Methods": methods,
		"Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version",
		"Access-Control-Max-Age": "600"
	}
});
function pageResponse(status, html, formAction = []) {
	return new Response(html, {
		status,
		headers: {
			...PRIVATE_HEADERS,
			"Content-Type": "text/html; charset=utf-8",
			"X-Frame-Options": "DENY",
			"Content-Security-Policy": `default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'${formAction.map((origin) => ` ${origin}`).join("")}`
		}
	});
}
var FORM_LIMIT = 16384;
var TOO_LARGE = Symbol("too-large");
/** The body as text, read through a byte cap: refused up front by Content-Length, and the stream is cancelled once over. */
async function readCapped(request, limit) {
	const declared = request.headers.get("Content-Length");
	if (declared !== null) {
		if (!/^\d+$/.test(declared.trim())) return null;
		if (Number(declared) > limit) return TOO_LARGE;
	}
	if (!request.body) return "";
	const reader = request.body.getReader();
	const chunks = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > limit) {
				await reader.cancel().catch(() => {});
				return TOO_LARGE;
			}
			chunks.push(value);
		}
	} catch {
		return null;
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(bytes);
}
/** A urlencoded form of at most 16 KiB (TOO_LARGE above it); with `unique`, a repeated key refuses the whole form. */
async function readForm(request, unique) {
	if (!/^application\/x-www-form-urlencoded\b/.test(request.headers.get("Content-Type") ?? "")) return null;
	const text = await readCapped(request, FORM_LIMIT);
	if (text === null || text === TOO_LARGE) return text;
	const params = new URLSearchParams(text);
	return unique && new Set(params.keys()).size !== [...params.keys()].length ? null : params;
}
/** RFC 8414 metadata for this installation. */
function oauthAuthorizationServerMetadata(env) {
	const issuer = env.AUTH_ORIGIN;
	return {
		issuer,
		authorization_endpoint: issuer + OAUTH_AUTHORIZE_PATH,
		token_endpoint: issuer + OAUTH_TOKEN_PATH,
		revocation_endpoint: issuer + OAUTH_REVOKE_PATH,
		response_types_supported: ["code"],
		response_modes_supported: ["query"],
		grant_types_supported: ["authorization_code", "refresh_token"],
		code_challenge_methods_supported: ["S256"],
		token_endpoint_auth_methods_supported: ["none"],
		revocation_endpoint_auth_methods_supported: ["none"],
		scopes_supported: [...APP_SCOPES],
		authorization_response_iss_parameter_supported: true
	};
}
/** RFC 9728 metadata for one protected resource. */
function oauthProtectedResourceMetadata(env, resource) {
	return {
		resource: env.AUTH_ORIGIN + resource.path,
		authorization_servers: [env.AUTH_ORIGIN],
		scopes_supported: [...resource.scopes],
		bearer_methods_supported: ["header"]
	};
}
/** `WWW-Authenticate` for a protected resource path (RFC 6750 + RFC 9728 `resource_metadata`). */
function bearerChallenge(env, resourcePath, error, scope) {
	return `Bearer resource_metadata="${env.AUTH_ORIGIN}${OAUTH_RESOURCE_METADATA_PATH}${resourcePath}"${error ? `, error="${error}"` : ""}${scope?.length ? `, scope="${scope.join(" ")}"` : ""}`;
}
function createOAuthServer(options) {
	const resources = Object.freeze(options.resources.map((resource) => Object.freeze({
		path: resource.path,
		projectId: resource.projectId,
		scopes: Object.freeze(APP_SCOPES.filter((scope) => resource.scopes.includes(scope)))
	})));
	if (!resources.length || new Set(resources.map((resource) => resource.path)).size !== resources.length) throw new TypeError("OAuth resources must be a non-empty list of distinct paths.");
	for (const [index, resource] of resources.entries()) if (!validPath(resource.path) || resource.path === "/" || !validProjectId(resource.projectId) || !resource.scopes.length || resource.scopes.length !== options.resources[index].scopes.length) throw new TypeError(`Invalid OAuth resource ${JSON.stringify(options.resources[index])}.`);
	const signInPath = options.signInPath ?? "/signin", connectionsPath = options.connectionsPath ?? "/account/connections";
	if (!validPath(signInPath) || !validPath(connectionsPath) || options.stylesheet !== void 0 && !validPath(options.stylesheet)) throw new TypeError("OAuth page paths must be plain same-origin paths.");
	const stylesheet = options.stylesheet;
	const consentView = options.renderConsent ?? renderConsentPage, errorView = options.renderError ?? renderErrorPage, connectionsView = options.renderConnections ?? renderConnectionsPage;
	const errorPage = (status, title, message) => pageResponse(status, errorView({
		status,
		title,
		message,
		stylesheet
	}));
	async function authorize(request, env, url) {
		if (request.method !== "GET" && request.method !== "POST") return errorPage(405, "Method not allowed", "Open this page from the app you are connecting.");
		if (!sameOrigin(request, env)) return errorPage(403, "Request refused", "This form must be sent from this site.");
		const params = url.searchParams;
		if (new Set(params.keys()).size !== [...params.keys()].length) return errorPage(400, "Invalid request", "The authorization request repeats a parameter.");
		const clients = parseClientRegistry(env.APP_CLIENTS);
		if (!clients) return errorPage(503, "Unavailable", "App connections are not configured correctly.");
		const client = clientFor(clients, params.get("client_id"), params.get("redirect_uri"));
		if (!client) return errorPage(400, "Unknown app", "This app is not registered for that return address.");
		const redirectUri = params.get("redirect_uri");
		const state = params.get("state");
		const toClient = (values) => {
			const target = new URL(redirectUri);
			for (const [key, value] of Object.entries(values)) target.searchParams.set(key, value);
			target.searchParams.set("iss", env.AUTH_ORIGIN);
			return seeOther(target.href);
		};
		if (!state || state.length > 256 || /[\u0000-\u001f\u007f]/.test(state)) return toClient({
			error: "invalid_request",
			error_description: "state is required"
		});
		const fail = (error) => toClient({
			error,
			state
		});
		if (params.get("response_type") !== "code") return fail("unsupported_response_type");
		if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(params.get("code_challenge") ?? "")) return fail("invalid_request");
		const asked = (params.get("scope") ?? client.scopes.join(" ")).split(" ").filter((scope) => scope && scope !== "offline_access");
		if (new Set(asked).size !== asked.length || !subset(asked, client.scopes)) return fail("invalid_scope");
		const resource = resources.find((candidate) => env.AUTH_ORIGIN + candidate.path === params.get("resource") && candidate.projectId === client.project);
		if (!resource) return fail("invalid_target");
		const offered = resource.scopes.filter((scope) => asked.includes(scope));
		if (!offered.length) return fail("invalid_scope");
		const identity = await resolveIdentity(request, env);
		if (!identity) return request.method === "GET" ? seeOther(`${signInPath}?back=${encodeURIComponent(url.pathname + url.search)}`) : errorPage(401, "Sign in first", "Your session ended. Start the connection again from the app.");
		const role = await projectRole(env.DB, identity.userId, client.project);
		if (role !== "admin" && role !== "member") return errorPage(403, "Not a member", "You are not a member of the project this app connects to.");
		const grantable = grantableScopes(role, offered);
		if (!grantable.length) return errorPage(403, "Nothing to grant", "Your role cannot grant what this app asks for.");
		const project = await env.DB.prepare("SELECT name FROM team_projects WHERE id=?").bind(client.project).first();
		const view = (message) => ({
			action: url.pathname + url.search,
			client: { id: client.id },
			project: {
				id: client.project,
				name: project?.name ?? client.project
			},
			person: {
				name: identity.name,
				email: identity.email
			},
			resource: env.AUTH_ORIGIN + resource.path,
			scopes: grantable.map((scope) => ({
				scope,
				description: OAUTH_SCOPE_DESCRIPTIONS[scope]
			})),
			...message ? { message } : {},
			...stylesheet ? { stylesheet } : {}
		});
		const formAction = [new URL(redirectUri).origin];
		if (request.method === "GET") return pageResponse(200, consentView(view()), formAction);
		const choice = await readForm(request, false);
		if (choice === TOO_LARGE) return errorPage(413, "Request too large", "Start the connection again from the app.");
		const decision = choice?.getAll("decision");
		if (decision?.length === 1 && decision[0] === "deny") return fail("access_denied");
		const chosen = choice?.getAll("scope") ?? [];
		const selected = grantable.filter((scope) => chosen.includes(scope));
		if (!choice || decision?.length !== 1 || decision[0] !== "allow" || !selected.length || selected.length !== chosen.length || [...choice.keys()].some((key) => key !== "scope" && key !== "decision")) return pageResponse(400, consentView(view("Select at least one listed permission, or choose Deny.")), formAction);
		const code = randomToken(32), grantId = randomHex(16), issued = now();
		const db = env.DB;
		if (changes((await db.batch([
			db.prepare("DELETE FROM team_oauth_grants WHERE project_id=?1 AND user_id=?2 AND client_id=?3").bind(client.project, identity.userId, client.id),
			db.prepare(`INSERT INTO team_oauth_grants(id,project_id,user_id,client_id,scopes,expires)
 SELECT ?4,?1,?2,?3,?5,?6 WHERE EXISTS(SELECT 1 FROM team_project_members WHERE project_id=?1 AND user_id=?2 AND role IN ('admin','member'))`).bind(client.project, identity.userId, client.id, grantId, selected.join(" "), issued + 60),
			db.prepare(`INSERT INTO team_oauth_codes(digest,grant_id,redirect,resource,scopes,challenge,expires) SELECT ?1,id,?2,?3,scopes,?4,?5 FROM team_oauth_grants WHERE id=?6`).bind(await sha256Hex(code), redirectUri, env.AUTH_ORIGIN + resource.path, params.get("code_challenge"), issued + 60, grantId),
			db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT user_id,client_id,project_id,'client-grant' FROM team_oauth_grants WHERE id=?").bind(grantId)
		]))[1]) === 0) return errorPage(403, "Not a member", "You are not a member of the project this app connects to.");
		return toClient({
			code,
			state
		});
	}
	return {
		resources,
		async handle(request, env) {
			const url = new URL(request.url);
			const path = url.pathname;
			const isResourceMetadata = path.startsWith(OAUTH_RESOURCE_METADATA_PATH + "/");
			if (!(path === "/.well-known/oauth-authorization-server" || isResourceMetadata || path === "/oauth/token" || path === "/oauth/revoke" || path === "/oauth/authorize" || path === connectionsPath)) return null;
			if (!validAuthOrigin(env.AUTH_ORIGIN)) return json(503, { error: "temporarily_unavailable" });
			if (url.origin !== env.AUTH_ORIGIN) return json(404, { error: "not_found" });
			if (path === "/.well-known/oauth-authorization-server" || isResourceMetadata) {
				if (request.method === "OPTIONS") return preflight("GET, HEAD");
				if (request.method !== "GET" && request.method !== "HEAD") return json(405, { error: "method_not_allowed" }, {
					...CORS,
					Allow: "GET, HEAD"
				});
				const resource = isResourceMetadata ? resources.find((candidate) => OAUTH_RESOURCE_METADATA_PATH + candidate.path === path) : null;
				if (isResourceMetadata && !resource) return json(404, { error: "not_found" }, CORS);
				const body = resource ? oauthProtectedResourceMetadata(env, resource) : oauthAuthorizationServerMetadata(env);
				return new Response(request.method === "HEAD" ? null : JSON.stringify(body), {
					status: 200,
					headers: {
						...CORS,
						"Content-Type": "application/json; charset=utf-8",
						"Cache-Control": "public, max-age=300",
						"X-Content-Type-Options": "nosniff"
					}
				});
			}
			if (path === "/oauth/token") return token(request, env);
			if (path === "/oauth/revoke") return revoke(request, env);
			if (path === "/oauth/authorize") return authorize(request, env, url);
			return connections(request, env);
		}
	};
	async function connections(request, env) {
		if (request.method !== "GET" && request.method !== "POST") return emptyResponse(405, { Allow: "GET, POST" });
		if (!sameOrigin(request, env)) return emptyResponse(403);
		const identity = await resolveIdentity(request, env);
		if (!identity) return request.method === "GET" ? seeOther(`${signInPath}?back=${encodeURIComponent(connectionsPath)}`) : emptyResponse(401);
		if (request.method === "POST") {
			const data = await readForm(request, true);
			if (data === TOO_LARGE) return errorPage(413, "Request too large", "Choose a connection to revoke.");
			const grant = data?.get("grant");
			if (!data || data.size !== 1 || !grant) return errorPage(400, "Invalid request", "Choose a connection to revoke.");
			if (!await revokeConnection(env, identity.userId, grant)) return errorPage(404, "Connection unavailable", "This connection has expired or was already revoked.");
			return seeOther(`${connectionsPath}?revoked=1`);
		}
		const list = await listConnections(env, identity.userId);
		return pageResponse(200, connectionsView({
			action: connectionsPath,
			person: {
				name: identity.name,
				email: identity.email
			},
			connections: list,
			revoked: new URL(request.url).searchParams.get("revoked") === "1",
			...stylesheet ? { stylesheet } : {}
		}));
	}
}
async function readGrant(db, grantId) {
	return db.prepare(`SELECT g.id, g.project_id, g.user_id, g.client_id, g.scopes, g.expires, m.role FROM team_oauth_grants g
 LEFT JOIN team_project_members m ON m.project_id=g.project_id AND m.user_id=g.user_id WHERE g.id=?`).bind(grantId).first();
}
/** The registered client for a grant: same id and project, and still registered for every granted scope. */
function grantClient(clients, grant) {
	const client = clients.find((candidate) => candidate.id === grant.client_id);
	return client && client.project === grant.project_id && subset(scopeList(grant.scopes), client.scopes) ? client : void 0;
}
var usableRole = (role, scopes) => (role === "admin" || role === "member") && subset(scopeList(scopes), grantableScopes(role, scopeList(scopes)));
/** Delete a connection with one audit row, for theft signals (refresh or code reuse) and explicit revocation. */
async function revokeGrant(db, grantId, event, actor) {
	return changes((await db.batch([db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT coalesce(?2,user_id),client_id,project_id,?3 FROM team_oauth_grants WHERE id=?1").bind(grantId, actor ?? null, event), db.prepare("DELETE FROM team_oauth_grants WHERE id=?").bind(grantId)]))[1]) > 0;
}
async function pair(env, grant, turn, scopes, issued, grantExpires) {
	const access = await accessToken(env.AUTH_SECRET, grant, turn), refresh = await refreshToken(env.AUTH_SECRET, grant, turn);
	return {
		access,
		refresh,
		accessDigest: await sha256Hex(access),
		refreshDigest: await sha256Hex(refresh),
		accessExpires: Math.min(issued + 900, grantExpires),
		scopes
	};
}
function tokenResponse(tokens, at) {
	return json(200, {
		access_token: tokens.access,
		token_type: "Bearer",
		expires_in: Math.max(tokens.accessExpires - at, 0),
		refresh_token: tokens.refresh,
		scope: tokens.scopes
	}, CORS);
}
/** Conditional inserts of an access/refresh pair: written only while the grant exists and its member is active. */
function insertPair(db, grant, tokens, resource, grantExpires, issued) {
	return ["access", "refresh"].map((kind) => db.prepare(`INSERT OR IGNORE INTO team_oauth_tokens(digest,grant_id,kind,family,scopes,resource,created,expires)
 SELECT ?1,?2,?3,?2,?4,?5,?6,?7 WHERE ${ACTIVE_GRANT("?2")}`).bind(kind === "access" ? tokens.accessDigest : tokens.refreshDigest, grant, kind, tokens.scopes, resource, issued, kind === "access" ? tokens.accessExpires : grantExpires));
}
async function token(request, env) {
	if (request.method === "OPTIONS") return preflight("POST");
	if (request.method !== "POST") return json(405, { error: "invalid_request" }, {
		...CORS,
		Allow: "POST"
	});
	if (request.headers.has("Authorization")) return tokenError("invalid_client", 401);
	const params = await readForm(request, true);
	if (params === TOO_LARGE) return tokenError("invalid_request", 413);
	if (!params) return tokenError("invalid_request");
	if (!validSecret(env.AUTH_SECRET) || !validAuthOrigin(env.AUTH_ORIGIN)) return tokenError("temporarily_unavailable", 503);
	const clients = parseClientRegistry(env.APP_CLIENTS);
	if (!clients) return tokenError("temporarily_unavailable", 503);
	const grantType = params.get("grant_type");
	if (grantType === "authorization_code") return exchangeCode(env, clients, params);
	if (grantType === "refresh_token") return refresh(env, clients, params);
	return tokenError(grantType ? "unsupported_grant_type" : "invalid_request");
}
async function exchangeCode(env, clients, params) {
	const db = env.DB;
	const clientId = params.get("client_id"), redirectUri = params.get("redirect_uri"), code = params.get("code"), verifier = params.get("code_verifier"), resource = params.get("resource");
	if (!clientId || !redirectUri || !code || !verifier) return tokenError("invalid_request");
	if (!clients.some((client) => client.id === clientId)) return tokenError("invalid_client", 401);
	if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return tokenError("invalid_grant");
	const digest = await sha256Hex(code);
	const row = await db.prepare(`SELECT c.grant_id AS grantId, c.redirect, c.resource, c.scopes, c.challenge, c.expires, c.consumed FROM team_oauth_codes c WHERE c.digest=?`).bind(digest).first();
	if (!row) return tokenError("invalid_grant");
	const grant = await readGrant(db, row.grantId);
	const client = clientFor(clients, clientId, redirectUri);
	const at = now();
	if (!grant || !client || client.id !== grant.client_id || row.redirect !== redirectUri || row.expires <= at || !grantClient(clients, grant) || !usableRole(grant.role, grant.scopes)) return tokenError("invalid_grant");
	if (resource === null || resource !== row.resource) return tokenError("invalid_target");
	if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !await timingSafeEqual(await pkceChallenge(verifier), row.challenge)) return tokenError("invalid_grant");
	const [consumed] = await db.batch([db.prepare("UPDATE team_oauth_codes SET consumed=?2 WHERE digest=?1 AND consumed IS NULL").bind(digest, at)]);
	if (row.consumed !== null || changes(consumed) === 0) {
		await revokeGrant(db, grant.id, "code-reuse-revoked");
		return tokenError("invalid_grant");
	}
	const grantExpires = at + OAUTH_CONNECTION_LIFETIME_SECONDS;
	const tokens = await pair(env, grant.id, 0, grant.scopes, at, grantExpires);
	const results = await db.batch([db.prepare(`UPDATE team_oauth_grants SET expires=?2, last_used=NULL WHERE id=?1 AND ${ACTIVE_GRANT("?1")}`).bind(grant.id, grantExpires), ...insertPair(db, grant.id, tokens, row.resource, grantExpires, at)]);
	if (changes(results[0]) === 0 || changes(results[2]) === 0) return tokenError("invalid_grant");
	return tokenResponse(tokens, at);
}
async function refresh(env, clients, params) {
	const db = env.DB;
	const presented = params.get("refresh_token"), clientId = params.get("client_id"), resource = params.get("resource");
	if (!presented || !clientId) return tokenError("invalid_request");
	const parsed = await parseRefresh(env.AUTH_SECRET, presented);
	if (!parsed) return tokenError("invalid_grant");
	const grant = await readGrant(db, parsed.grant);
	const at = now();
	if (!grant || grant.client_id !== clientId || grant.expires <= at || !grantClient(clients, grant) || !usableRole(grant.role, grant.scopes)) return tokenError("invalid_grant");
	const row = await db.prepare("SELECT resource, rotated FROM team_oauth_tokens WHERE digest=? AND kind='refresh' AND grant_id=?").bind(await sha256Hex(presented), grant.id).first();
	if (!row) {
		await revokeGrant(db, grant.id, "refresh-reuse-revoked");
		return tokenError("invalid_grant");
	}
	if (resource !== null && resource !== row.resource) return tokenError("invalid_target");
	const next = await pair(env, grant.id, parsed.turn + 1, grant.scopes, at, grant.expires);
	const presentedDigest = await sha256Hex(presented);
	if (row.rotated === null) {
		const results = await db.batch([db.prepare(`UPDATE team_oauth_tokens SET rotated=?2 WHERE digest=?1 AND rotated IS NULL AND ${ACTIVE_GRANT("grant_id")}`).bind(presentedDigest, at), ...insertPair(db, grant.id, next, row.resource, grant.expires, at)]);
		if (changes(results[0]) > 0 && changes(results[2]) > 0) return tokenResponse(next, at);
	}
	const state = await db.prepare(`SELECT t.rotated AS presentedRotated, r.digest AS refreshDigest, r.rotated AS successorRotated,
 a.digest AS accessDigest, a.expires AS accessExpires, EXISTS(SELECT 1 FROM team_oauth_token_uses u WHERE u.digest=?3) AS accessUsed
 FROM team_oauth_tokens t LEFT JOIN team_oauth_tokens r ON r.digest=?2 AND r.kind='refresh' AND r.grant_id=?4
 LEFT JOIN team_oauth_tokens a ON a.digest=?3 AND a.kind='access' AND a.grant_id=?4
 WHERE t.digest=?1 AND t.kind='refresh' AND t.grant_id=?4`).bind(presentedDigest, next.refreshDigest, next.accessDigest, grant.id).first();
	const current = await readGrant(db, grant.id);
	if (!state || state.presentedRotated === null || !current || current.expires <= at || !usableRole(current.role, current.scopes)) return tokenError("invalid_grant");
	if (at - state.presentedRotated <= 60) {
		if (state.refreshDigest !== null && state.successorRotated === null && state.accessDigest !== null && state.accessExpires !== null && !state.accessUsed) return tokenResponse({
			...next,
			accessExpires: state.accessExpires
		}, at);
		if (state.refreshDigest === null || state.accessDigest === null) return tokenError("invalid_grant");
	}
	await revokeGrant(db, grant.id, "refresh-reuse-revoked");
	return tokenError("invalid_grant");
}
/** RFC 7009: always 200 for a well-formed request, whether or not the token was known. */
async function revoke(request, env) {
	if (request.method === "OPTIONS") return preflight("POST");
	if (request.method !== "POST") return json(405, { error: "invalid_request" }, {
		...CORS,
		Allow: "POST"
	});
	if (request.headers.has("Authorization")) return tokenError("invalid_client", 401);
	const params = await readForm(request, true);
	if (params === TOO_LARGE) return tokenError("invalid_request", 413);
	const value = params?.get("token"), clientId = params?.get("client_id");
	if (!params || !value || !clientId) return tokenError("invalid_request");
	if (!validSecret(env.AUTH_SECRET)) return tokenError("temporarily_unavailable", 503);
	const db = env.DB;
	const parsed = await parseRefresh(env.AUTH_SECRET, value);
	if (parsed) {
		const grant = await readGrant(db, parsed.grant);
		if (grant && grant.client_id === clientId) await revokeGrant(db, grant.id, "token-revoked");
	} else if (/^zca_[A-Za-z0-9_-]{43}$/.test(value)) {
		const digest = await sha256Hex(value);
		await db.batch([db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT g.user_id,g.client_id,g.project_id,'token-revoked' FROM team_oauth_tokens t
 JOIN team_oauth_grants g ON g.id=t.grant_id WHERE t.digest=?1 AND t.kind='access' AND g.client_id=?2`).bind(digest, clientId), db.prepare("DELETE FROM team_oauth_tokens WHERE digest=?1 AND kind='access' AND grant_id IN (SELECT id FROM team_oauth_grants WHERE client_id=?2)").bind(digest, clientId)]);
	}
	return new Response(null, {
		status: 200,
		headers: {
			...JSON_HEADERS,
			...CORS
		}
	});
}
/**
* Verify the request's bearer token for one call. Cookies are never read. Every call rechecks the token's expiry and
* resource, its grant, the registered client, the granted scopes and the member's current role in the project, then
* records `last_used` and the token's first use. 401 (with a `resource_metadata` challenge) for a missing or unusable token, 403
* `insufficient_scope` for a valid token without the needed scope.
*/
async function resolveBearer(request, env, requirement) {
	const needed = typeof requirement.scope === "string" ? [requirement.scope] : requirement.scope;
	const headers = (challenge) => ({
		...JSON_HEADERS,
		"WWW-Authenticate": challenge
	});
	const refuse = (error) => ({
		ok: false,
		response: new Response(JSON.stringify({ error: error ?? "unauthorized" }), {
			status: 401,
			headers: headers(bearerChallenge(env, requirement.resource, error))
		})
	});
	if (!validAuthOrigin(env.AUTH_ORIGIN) || !validPath(requirement.resource) || !validProjectId(requirement.projectId) || !needed.length) return {
		ok: false,
		response: json(503, { error: "temporarily_unavailable" })
	};
	const header = request.headers.get("Authorization");
	if (header === null) return refuse();
	const value = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header)?.[1];
	if (!value) return refuse("invalid_request");
	const digest = await sha256Hex(value);
	const at = now();
	const db = env.DB;
	if (value.startsWith("zcb_")) {
		if (!requirement.readCredentials || !needed.includes("read")) return refuse("invalid_token");
		const row = await db.prepare("SELECT id FROM team_read_credentials WHERE digest=?1 AND project_id=?2 AND (expires IS NULL OR expires>?3)").bind(digest, requirement.projectId, at).first();
		if (!row) return refuse("invalid_token");
		await db.batch([db.prepare("UPDATE team_read_credentials SET last_used=?2 WHERE id=?1").bind(row.id, at)]);
		return {
			ok: true,
			principal: {
				kind: "read-credential",
				projectId: requirement.projectId,
				credentialId: row.id,
				scopes: ["read"]
			}
		};
	}
	const row = await db.prepare(`SELECT t.scopes AS tokenScopes, t.resource, g.id AS grantId, g.project_id AS projectId, g.user_id AS userId, g.client_id AS clientId,
 g.scopes AS grantScopes, m.role, u.email FROM team_oauth_tokens t JOIN team_oauth_grants g ON g.id=t.grant_id
 JOIN team_project_members m ON m.project_id=g.project_id AND m.user_id=g.user_id JOIN user u ON u.id=g.user_id
 WHERE t.digest=?1 AND t.kind='access' AND t.expires>?2 AND g.expires>?2 AND u.emailVerified=1`).bind(digest, at).first();
	if (row && row.role !== "admin" && row.role !== "member") return refuse("invalid_token");
	const clients = parseClientRegistry(env.APP_CLIENTS) ?? [];
	if (!row || row.projectId !== requirement.projectId || row.resource !== env.AUTH_ORIGIN + requirement.resource) return refuse("invalid_token");
	const client = clients.find((candidate) => candidate.id === row.clientId && candidate.project === row.projectId);
	if (!client) return refuse("invalid_token");
	const role = row.role;
	const markUsed = db.prepare("INSERT OR IGNORE INTO team_oauth_token_uses(digest,first_used) VALUES(?1,?2)").bind(digest, at);
	const granted = scopeList(row.grantScopes);
	const scopes = grantableScopes(role, scopeList(row.tokenScopes)).filter((scope) => granted.includes(scope) && client.scopes.includes(scope));
	if (!needed.some((scope) => scopes.includes(scope))) {
		await db.batch([markUsed]);
		return {
			ok: false,
			response: new Response(JSON.stringify({ error: "insufficient_scope" }), {
				status: 403,
				headers: headers(bearerChallenge(env, requirement.resource, "insufficient_scope", needed))
			})
		};
	}
	await db.batch([db.prepare("UPDATE team_oauth_grants SET last_used=?2 WHERE id=?1").bind(row.grantId, at), markUsed]);
	return {
		ok: true,
		principal: {
			kind: "app",
			userId: row.userId,
			email: row.email,
			projectId: row.projectId,
			clientId: row.clientId,
			grantId: row.grantId,
			role,
			scopes
		}
	};
}
/** Run `handler` only for a bearer token that satisfies `requirement` right now; otherwise answer the refusal. */
async function withBearer(request, env, requirement, handler) {
	const resolution = await resolveBearer(request, env, requirement);
	return resolution.ok ? handler(resolution.principal) : resolution.response;
}
/** The person's live connections (a consent whose code was exchanged), optionally for one project. */
async function listConnections(env, userId, projectId) {
	return ((await env.DB.prepare(`SELECT g.id AS grantId, g.client_id AS clientId, g.project_id AS projectId, p.name AS projectName, g.scopes, g.created,
 g.last_used AS lastUsed, g.expires FROM team_oauth_grants g JOIN team_projects p ON p.id=g.project_id
 WHERE g.user_id=?1 AND g.expires>?2 AND (?3 IS NULL OR g.project_id=?3) AND EXISTS(SELECT 1 FROM team_oauth_tokens t WHERE t.grant_id=g.id)
 ORDER BY p.name, g.client_id`).bind(userId, now(), projectId ?? null).all()).results ?? []).map((row) => ({
		...row,
		scopes: scopeList(row.scopes)
	}));
}
/** Revoke one of the person's own connections: the grant and every code and token of it, at once. Audited. */
async function revokeConnection(env, userId, grantId) {
	if (typeof grantId !== "string" || !/^[a-f0-9]{32}$/.test(grantId)) return false;
	return !!await env.DB.prepare("SELECT 1 AS ok FROM team_oauth_grants WHERE id=? AND user_id=?").bind(grantId, userId).first() && revokeGrant(env.DB, grantId, "token-revoked", userId);
}
var ADMIN = `EXISTS(SELECT 1 FROM team_project_members WHERE project_id=?1 AND user_id=?2 AND role='admin')`;
/** Admin only. The token is returned once and stored only as a digest. `expiresInDays` 1–366; omit for no expiry. */
async function issueReadCredential(env, actorId, projectId, input) {
	const label = normalizeName(input.label);
	const days = input.expiresInDays;
	if (!validProjectId(projectId) || !label || days !== void 0 && (!Number.isSafeInteger(days) || days < 1 || days > 366)) return {
		ok: false,
		reason: "invalid"
	};
	const id = randomHex(16), token = READ_CREDENTIAL_PREFIX + randomToken(32), created = now();
	const expires = days === void 0 ? null : created + days * 86400;
	return changes((await env.DB.batch([env.DB.prepare(`INSERT INTO team_read_credentials(id,project_id,digest,label,created_by,created,expires) SELECT ?3,?1,?4,?5,?2,?6,?7 WHERE ${ADMIN}`).bind(projectId, actorId, id, await sha256Hex(token), label, created, expires), env.DB.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,id,?1,'read-credential-issued' FROM team_read_credentials WHERE id=?3`).bind(projectId, actorId, id)]))[0]) > 0 ? {
		ok: true,
		value: {
			id,
			token,
			label,
			expires
		}
	} : {
		ok: false,
		reason: "forbidden"
	};
}
/** Admin only: the project's read credentials, without their tokens. */
async function listReadCredentials(env, actorId, projectId) {
	if (!validProjectId(projectId)) return {
		ok: false,
		reason: "invalid"
	};
	if (await projectRole(env.DB, actorId, projectId) !== "admin") return {
		ok: false,
		reason: "forbidden"
	};
	return {
		ok: true,
		value: (await env.DB.prepare(`SELECT id, label, created_by AS createdBy, created, last_used AS lastUsed, expires FROM team_read_credentials
 WHERE project_id=?1 AND ${ADMIN} ORDER BY created DESC, id`).bind(projectId, actorId).all()).results ?? []
	};
}
/** Admin only: revoke a read credential at once. Audited. */
async function revokeReadCredential(env, actorId, projectId, credentialId) {
	if (!validProjectId(projectId) || typeof credentialId !== "string" || !/^[a-f0-9]{32}$/.test(credentialId)) return {
		ok: false,
		reason: "invalid"
	};
	if (changes((await env.DB.batch([env.DB.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,id,?1,'read-credential-revoked' FROM team_read_credentials WHERE id=?3 AND project_id=?1 AND ${ADMIN}`).bind(projectId, actorId, credentialId), env.DB.prepare(`DELETE FROM team_read_credentials WHERE id=?3 AND project_id=?1 AND ${ADMIN}`).bind(projectId, actorId, credentialId)]))[1]) > 0) return {
		ok: true,
		value: null
	};
	return {
		ok: false,
		reason: await projectRole(env.DB, actorId, projectId) === "admin" ? "stale" : "forbidden"
	};
}
/** Remove expired codes, connections, access tokens, spent refresh tokens past their grace and read credentials. */
async function pruneOAuth(db) {
	const at = now();
	await db.batch([
		db.prepare("DELETE FROM team_oauth_grants WHERE expires<=?").bind(at),
		db.prepare("DELETE FROM team_oauth_codes WHERE expires<=?").bind(at - 86400),
		db.prepare("DELETE FROM team_oauth_tokens WHERE (kind='access' AND expires<=?1) OR (kind='refresh' AND rotated IS NOT NULL AND rotated<=?1-?2)").bind(at, 60),
		db.prepare("DELETE FROM team_read_credentials WHERE expires IS NOT NULL AND expires<=?").bind(at)
	]);
}
// src/hosted-teams/publish.ts
var CONTENT_PUBLISHED_EVENT = "content-published";
/**
* Authorize one publish-endpoint request by its bearer token alone (cookies are never read): planning needs `read` or
* `publish`, applying needs `publish`, and the token's member must still be an admin or member of the project, which
* `resolveBearer` rechecks on every call. Answers the principal, or the 401/403 refusal to send as is. Read credentials
* for build machines are never accepted here.
*/
async function authorizePublish(request, env, { projectId, resource }, action) {
	const resolved = await resolveBearer(request, env, {
		projectId,
		resource,
		scope: action === "apply" ? "publish" : ["read", "publish"]
	});
	if (!resolved.ok) return resolved.response;
	if (resolved.principal.kind !== "app") return new Response(JSON.stringify({ error: "invalid_token" }), {
		status: 401,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store"
		}
	});
	return {
		actorId: resolved.principal.userId,
		email: resolved.principal.email,
		clientId: resolved.principal.clientId
	};
}
/**
* Record a published digest once in `team_audit` (event `content-published`, actor = the member, subject = the plan
* digest) and answer who is recorded as its publisher. A repeat for the same digest (a retry after an unknown outcome)
* writes nothing and answers the original publisher. The row is written even if the member left after the apply
* was authorized: the publish happened.
*/
async function recordContentPublished(env, projectId, actorId, digest) {
	if (!validProjectId(projectId) || typeof actorId !== "string" || !/^[\w-]{1,100}$/.test(actorId) || typeof digest !== "string" || !/^[A-Za-z0-9_-]{16,200}$/.test(digest)) throw new Error("recordContentPublished needs a project, a member id and a plan digest.");
	const db = env.DB;
	const existing = `SELECT actor FROM team_audit WHERE project_id=?1 AND event='${CONTENT_PUBLISHED_EVENT}' AND subject=?3 ORDER BY id LIMIT 1`;
	await db.batch([db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,?3,?1,'${CONTENT_PUBLISHED_EVENT}'
 WHERE NOT EXISTS(SELECT 1 FROM team_audit WHERE project_id=?1 AND event='${CONTENT_PUBLISHED_EVENT}' AND subject=?3)`).bind(projectId, actorId, digest)]);
	const row = await db.prepare(existing).bind(projectId, actorId, digest).first();
	if (!row) throw new Error("The publish audit row was not recorded.");
	return { publishedBy: row.actor };
}
export { CONTENT_PUBLISHED_EVENT, OAUTH_ACCESS_LIFETIME_SECONDS, OAUTH_AUTHORIZE_PATH, OAUTH_CODE_LIFETIME_SECONDS, OAUTH_CONNECTION_LIFETIME_SECONDS, OAUTH_REPLAY_GRACE_SECONDS, OAUTH_RESOURCE_METADATA_PATH, OAUTH_REVOKE_PATH, OAUTH_SCOPE_DESCRIPTIONS, OAUTH_SERVER_METADATA_PATH, OAUTH_TOKEN_PATH, READ_CREDENTIAL_PREFIX, authorizePublish, bearerChallenge, createOAuthServer, escapeHtml, issueReadCredential, listConnections, listReadCredentials, oauthAuthorizationServerMetadata, oauthProtectedResourceMetadata, pruneOAuth, recordContentPublished, renderConnectionsPage, renderConsentPage, renderErrorPage, resolveBearer, revokeConnection, revokeReadCredential, withBearer };
