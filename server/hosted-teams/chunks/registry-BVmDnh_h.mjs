import { E as normalizeName, R as randomHex, S as deliverCode, T as normalizeEmail, V as sha256Hex, j as validProjectId, l as ACTIVE_USER_SQL } from "./codes-Boee-MQe.mjs";
// src/hosted-teams/roles.ts
var TEAM_ROLES = Object.freeze([
	"admin",
	"member",
	"revoked"
]);
/** OAuth app scopes; `propose` is the remote MCP propose profile. */
var LEGACY_SCOPES = Object.freeze([
	"read",
	"propose",
	"publish"
]);
var MCP_SCOPES = Object.freeze([
	"mcp:read",
	"mcp:propose",
	"mcp:edit",
	"mcp:bulk",
	"mcp:lifecycle",
	"mcp:assets",
	"mcp:publish",
	"mcp:audit"
]);
var APP_SCOPES = Object.freeze([...LEGACY_SCOPES, ...MCP_SCOPES]);
var MEMBER = [
	"sign-in",
	"read-content",
	"prepare-changes",
	"publish-changes",
	"connect-apps"
];
/** What each role may do in its project, and the most an app connected by that role may be granted. */
var ROLE_CAPABILITIES = Object.freeze({
	admin: Object.freeze({
		capabilities: Object.freeze([
			...MEMBER,
			"manage-team",
			"manage-clients",
			"project-settings",
			"read-audit"
		]),
		scopes: APP_SCOPES
	}),
	member: Object.freeze({
		capabilities: Object.freeze([...MEMBER]),
		scopes: Object.freeze(APP_SCOPES.filter((scope) => scope !== "mcp:publish" && scope !== "mcp:audit"))
	}),
	revoked: Object.freeze({
		capabilities: Object.freeze([]),
		scopes: Object.freeze([])
	})
});
function isTeamRole(value) {
	return typeof value === "string" && TEAM_ROLES.includes(value);
}
function roleCan(role, capability) {
	return ROLE_CAPABILITIES[role].capabilities.includes(capability);
}
/** True when `role` has every capability of `minimum`. */
function roleSatisfies(role, minimum) {
	return role !== "revoked" && ROLE_CAPABILITIES[minimum].capabilities.every((capability) => roleCan(role, capability));
}
/** Scopes a member with `role` may grant to an app, in canonical order. */
function grantableScopes(role, requested) {
	return ROLE_CAPABILITIES[role].scopes.filter((scope) => requested.includes(scope));
}
// src/hosted-teams/projects.ts
function refusalStatus(reason) {
	return reason === "invalid" ? 400 : reason === "forbidden" ? 403 : reason === "rejected" || reason === "unconfirmed" ? 503 : 409;
}
var refuse = (reason) => ({
	ok: false,
	reason
});
var changes = (result) => result?.meta?.changes ?? 0;
var ADMIN = (project, actor) => `EXISTS(SELECT 1 FROM team_project_members WHERE project_id=${project} AND user_id=${actor} AND role='admin')`;
var ACTIVE_MEMBER_EMAIL = (project, email) => `EXISTS(SELECT 1 FROM team_project_members m JOIN user u ON u.id=m.user_id WHERE m.project_id=${project} AND u.email=${email} AND m.role IN ('admin','member'))`;
async function readInstallation(db) {
	return db.prepare("SELECT founder, project_creation AS projectCreation, enrolled FROM team_installation WHERE singleton=1").first();
}
/** The role `userId` holds in `projectId`, or null when there is no membership row. */
async function projectRole(db, userId, projectId) {
	if (!validProjectId(projectId)) return null;
	const row = await db.prepare("SELECT role FROM team_project_members WHERE project_id=? AND user_id=?").bind(projectId, userId).first();
	return row && isTeamRole(row.role) ? row.role : null;
}
/** Projects where `userId` is an active member, by name. */
async function listProjects(db, userId) {
	return (await db.prepare(`SELECT p.id, p.name, m.role FROM team_projects p JOIN team_project_members m ON m.project_id=p.id
 WHERE m.user_id=? AND m.role IN ('admin','member') ORDER BY p.name, p.id`).bind(userId).all()).results ?? [];
}
/** Whether the installation policy lets `userId` create a project now. */
async function canCreateProject(db, userId) {
	return !!await db.prepare(`SELECT 1 AS ok FROM team_installation i JOIN user u ON u.id=?1 WHERE u.emailVerified=1 AND (
 (i.project_creation='founders' AND i.founder=?1) OR (i.project_creation='any-verified-user' AND ${ACTIVE_USER_SQL("?1")}))`).bind(userId).first();
}
/** Create a project and, in the same statement's trigger, its team with the creator as admin plus the audit row. */
async function createProject(env, actorId, input) {
	const name = normalizeName(input.name);
	if (!validProjectId(input.id) || !name) return refuse("invalid");
	const id = input.id;
	const [result] = await env.DB.batch([env.DB.prepare(`INSERT INTO team_projects(id,name,created_by)
 SELECT ?1,?2,?3 FROM team_installation i JOIN user u ON u.id=?3 WHERE u.emailVerified=1
 AND NOT EXISTS(SELECT 1 FROM team_projects WHERE id=?1) AND (
 (i.project_creation='founders' AND i.founder=?3) OR (i.project_creation='any-verified-user' AND ${ACTIVE_USER_SQL("?3")}))`).bind(id, name, actorId)]);
	if (changes(result) > 0) return {
		ok: true,
		value: {
			id,
			name
		}
	};
	if (!await canCreateProject(env.DB, actorId)) return refuse("forbidden");
	return refuse("conflict");
}
async function issueInvitation(env, actorId, projectId, email, resend) {
	const db = env.DB;
	const nonce = randomHex(16), code = randomHex(16), newId = randomHex(16);
	const guard = `${ADMIN("?1", "?3")} AND NOT ${ACTIVE_MEMBER_EMAIL("?1", "?2")}`;
	const params = [
		projectId,
		email,
		actorId,
		resend?.id ?? newId,
		resend?.generation ?? 0,
		nonce,
		resend ? "resend" : "invite"
	];
	const statements = [
		db.prepare(`UPDATE team_invitations SET status='pending',generation=generation+1,issuer=?3,issued=unixepoch(),
 expires=unixepoch()+900,changed=unixepoch(),handoff='unconfirmed',issue_nonce=?6
 WHERE project_id=?1 AND email=?2 AND issued<=unixepoch()-60
 AND (?7='invite' OR (id=?4 AND generation=?5 AND status<>'accepted')) AND ${guard}`).bind(...params),
		db.prepare(`INSERT INTO team_invitations(id,project_id,email,status,generation,issuer,issued,expires,changed,issue_nonce)
 SELECT ?4,?1,?2,'pending',1,?3,unixepoch(),unixepoch()+900,unixepoch(),?6
 WHERE ?7='invite' AND NOT EXISTS(SELECT 1 FROM team_invitations WHERE project_id=?1 AND email=?2) AND ${guard}`).bind(...params),
		db.prepare(`INSERT INTO team_codes(digest,email,kind,project_id,invitation_id,generation,issuer,expires)
 SELECT ?1,email,'invite',project_id,id,generation,issuer,expires FROM team_invitations WHERE issue_nonce=?2 AND status='pending'`).bind(await sha256Hex(code), nonce),
		db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT issuer,id,project_id,CASE WHEN generation=1 THEN 'invitation-issued' ELSE 'invitation-resent' END FROM team_invitations WHERE issue_nonce=?`).bind(nonce)
	];
	if (changes((await db.batch(statements))[2]) === 0) {
		const row = await db.prepare(`SELECT ${ADMIN("?1", "?3")} AS admin, ${ACTIVE_MEMBER_EMAIL("?1", "?2")} AS member,
 EXISTS(SELECT 1 FROM team_invitations WHERE project_id=?1 AND email=?2 AND issued>unixepoch()-60) AS recent`).bind(projectId, email, actorId).first();
		if (!row?.admin) return refuse("forbidden");
		if (row.member) return refuse("conflict");
		return refuse(resend ? "stale" : row.recent ? "too-soon" : "stale");
	}
	const issued = await db.prepare("SELECT id, generation FROM team_invitations WHERE issue_nonce=?").bind(nonce).first();
	if (!issued) return refuse("stale");
	const delivery = await deliverCode(env, email, code);
	await db.batch([db.prepare("UPDATE team_invitations SET handoff=? WHERE id=? AND issue_nonce=? AND status='pending'").bind(delivery, issued.id, nonce)]);
	if (delivery !== "accepted") return refuse(delivery);
	return {
		ok: true,
		value: {
			invitationId: issued.id,
			generation: issued.generation,
			delivery
		}
	};
}
/** Invite an address to the project as a member. Refused for an active member and within a minute of the last issue. */
async function invite(env, actorId, projectId, emailInput) {
	const email = normalizeEmail(emailInput);
	if (!email || !validProjectId(projectId)) return refuse("invalid");
	return issueInvitation(env, actorId, projectId, email, null);
}
function validInvitationRef(id, generation) {
	return typeof id === "string" && /^[a-f0-9]{32}$/.test(id) && Number.isSafeInteger(generation) && generation > 0;
}
/** Issue a fresh code for the exact invitation generation the admin saw (pending, expired or cancelled; not accepted). */
async function resendInvitation(env, actorId, projectId, invitationId, generation) {
	if (!validProjectId(projectId) || !validInvitationRef(invitationId, generation)) return refuse("invalid");
	const row = await env.DB.prepare(`SELECT email FROM team_invitations WHERE id=?1 AND project_id=?2 AND ${ADMIN("?2", "?3")}`).bind(invitationId, projectId, actorId).first();
	if (!row) return refuse("stale");
	return issueInvitation(env, actorId, projectId, row.email, {
		id: invitationId,
		generation
	});
}
/** Cancel a pending, unexpired invitation generation; its code stops working immediately. */
async function cancelInvitation(env, actorId, projectId, invitationId, generation) {
	if (!validProjectId(projectId) || !validInvitationRef(invitationId, generation)) return refuse("invalid");
	const nonce = randomHex(16);
	const db = env.DB;
	const [result] = await db.batch([db.prepare(`UPDATE team_invitations SET status='cancelled',changed=unixepoch(),issue_nonce=?5
 WHERE id=?1 AND project_id=?2 AND generation=?4 AND status='pending' AND expires>unixepoch() AND ${ADMIN("?2", "?3")}`).bind(invitationId, projectId, actorId, generation, nonce), db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?,id,project_id,'invitation-cancelled' FROM team_invitations WHERE issue_nonce=? AND status='cancelled'").bind(actorId, nonce)]);
	return changes(result) > 0 ? {
		ok: true,
		value: null
	} : refuse("stale");
}
/**
* Set a member's role. `revoked` ends their access to this project at once and deletes their app grants, codes and
* tokens for it; their global session survives while they remain active elsewhere. The database refuses to leave a
* project without an admin. A revoked member returns only through a new invitation.
*/
async function changeRole(env, actorId, projectId, userId, role) {
	if (!validProjectId(projectId) || typeof userId !== "string" || !/^[a-f0-9]{32}$/.test(userId) || !isTeamRole(role)) return refuse("invalid");
	try {
		const [result] = await env.DB.batch([env.DB.prepare(`UPDATE team_project_members SET role=?4,changed_by=?3,changed=unixepoch()
 WHERE project_id=?1 AND user_id=?2 AND role<>'revoked' AND role<>?4 AND ${ADMIN("?1", "?3")}`).bind(projectId, userId, actorId, role)]);
		if (changes(result) > 0) return {
			ok: true,
			value: null
		};
	} catch (error) {
		if (String(error instanceof Error ? error.message : error).includes("last admin")) return refuse("last-admin");
		throw error;
	}
	return refuse(await projectRole(env.DB, actorId, projectId) === "admin" ? "stale" : "forbidden");
}
function revokeMember(env, actorId, projectId, userId) {
	return changeRole(env, actorId, projectId, userId, "revoked");
}
/** Admin only: every membership of the project, including email addresses. */
async function listMembers(env, actorId, projectId) {
	if (!validProjectId(projectId)) return refuse("invalid");
	const rows = (await env.DB.prepare(`SELECT u.id AS userId, u.name, u.email, m.role, m.changed,
 EXISTS(SELECT 1 FROM account a WHERE a.userId=u.id AND a.providerId='google') AS google
 FROM team_project_members m JOIN user u ON u.id=m.user_id WHERE m.project_id=?1 AND ${ADMIN("?1", "?2")}
 ORDER BY CASE m.role WHEN 'admin' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.name, u.id`).bind(projectId, actorId).all()).results ?? [];
	return rows.length ? {
		ok: true,
		value: rows
	} : refuse("forbidden");
}
/** Admin only: invitations issued in the past 30 days, newest first. */
async function listInvitations(env, actorId, projectId) {
	if (!validProjectId(projectId)) return refuse("invalid");
	if (await projectRole(env.DB, actorId, projectId) !== "admin") return refuse("forbidden");
	return {
		ok: true,
		value: (await env.DB.prepare(`SELECT i.id, i.email, i.generation, u.name AS issuerName, i.issued, i.expires, i.changed, i.handoff,
 CASE WHEN i.status='pending' AND i.expires<=unixepoch() THEN 'expired' ELSE i.status END AS status
 FROM team_invitations i LEFT JOIN user u ON u.id=i.issuer
 WHERE i.project_id=?1 AND i.issued>unixepoch()-2592000 AND ${ADMIN("?1", "?2")} ORDER BY i.issued DESC, i.id LIMIT 200`).bind(projectId, actorId).all()).results ?? []
	};
}
/** Admin only: the project's audit rows, newest first, below `before` when given. */
async function readAudit(env, actorId, projectId, page = {}) {
	if (!validProjectId(projectId)) return refuse("invalid");
	const limit = Math.min(Math.max(Math.trunc(page.limit ?? 50), 1), 200);
	const before = Number.isSafeInteger(page.before) ? page.before : Number.MAX_SAFE_INTEGER;
	if (await projectRole(env.DB, actorId, projectId) !== "admin") return refuse("forbidden");
	return {
		ok: true,
		value: (await env.DB.prepare(`SELECT id, actor, subject, project_id AS projectId, event, recorded FROM team_audit
 WHERE project_id=?1 AND id<?3 AND ${ADMIN("?1", "?2")} ORDER BY id DESC LIMIT ?4`).bind(projectId, actorId, before, limit).all()).results ?? []
	};
}
/** Change the signed-in person's display name. */
async function updateProfile(env, userId, input) {
	const name = normalizeName(input.name);
	if (!name) return refuse("invalid");
	const [result] = await env.DB.batch([env.DB.prepare(`UPDATE user SET name=?1,updatedAt=datetime('now') WHERE id=?2 AND ${ACTIVE_USER_SQL("?2")}`).bind(name, userId)]);
	return changes(result) > 0 ? {
		ok: true,
		value: { name }
	} : refuse("forbidden");
}
// src/hosted-teams/registry.ts
/**
* A callback is an exact https URL without credentials, query or fragment, or a native-app loopback URL registered
* without a port (`http://127.0.0.1/callback`), which matches any port per RFC 8252 §7.3.
*/
function validRedirect(value) {
	if (!URL.canParse(value)) return false;
	const url = new URL(value);
	if (url.username || url.password || url.search || url.hash || url.href !== value) return false;
	return url.protocol === "https:" || url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port === "";
}
function validClientRegistry(input) {
	if (!Array.isArray(input)) return false;
	const ids = /* @__PURE__ */ new Set();
	for (const client of input) {
		if (!client || typeof client !== "object") return false;
		const { id, project, redirect, scopes, resource } = client;
		if (typeof id !== "string" || !/^[\w.-]{1,100}$/.test(id) || ids.has(id)) return false;
		if (!validProjectId(project) || typeof redirect !== "string" || !validRedirect(redirect)) return false;
		if (!Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length || !scopes.every((scope) => APP_SCOPES.includes(scope))) return false;
		if (resource !== void 0 && (typeof resource !== "string" || resource.length > 200 || resource === "/mcp" || !/^\/[\w~-][\w.~-]*(?:\/[\w~-][\w.~-]*)*$/.test(resource))) return false;
		if (!scopes.every((scope) => scope.startsWith("mcp:") === (resource !== void 0))) return false;
		if (Object.keys(client).some((key) => ![
			"id",
			"project",
			"redirect",
			"scopes",
			"resource"
		].includes(key))) return false;
		ids.add(id);
	}
	return true;
}
/** Parse APP_CLIENTS; absent means no clients. Returns null for malformed JSON or an invalid registry. */
function parseClientRegistry(value) {
	if (value === void 0 || value.trim() === "") return [];
	try {
		const parsed = JSON.parse(value);
		return validClientRegistry(parsed) ? parsed : null;
	} catch {
		return null;
	}
}
/** The registered client whose id and callback both match exactly (loopback port aside), or undefined. */
function clientFor(clients, id, redirect) {
	if (typeof id !== "string" || typeof redirect !== "string" || !URL.canParse(redirect)) return void 0;
	const client = clients.find((candidate) => candidate.id === id);
	if (!client) return void 0;
	if (client.redirect === redirect) return client;
	const registered = new URL(client.redirect), requested = new URL(redirect);
	if (registered.protocol !== "http:" || requested.protocol !== "http:" || requested.hostname !== "127.0.0.1" || !/^\d{1,5}$/.test(requested.port)) return void 0;
	if (requested.username || requested.password || requested.search || requested.hash) return void 0;
	return (!client.resource || redirect === requested.href) && requested.pathname === registered.pathname && requested.href === `http://127.0.0.1:${requested.port}${registered.pathname}` ? client : void 0;
}
export { grantableScopes as C, roleSatisfies as E, TEAM_ROLES as S, roleCan as T, revokeMember as _, cancelInvitation as a, LEGACY_SCOPES as b, invite as c, listProjects as d, projectRole as f, resendInvitation as g, refusalStatus as h, canCreateProject as i, listInvitations as l, readInstallation as m, parseClientRegistry as n, changeRole as o, readAudit as p, validClientRegistry as r, createProject as s, clientFor as t, listMembers as u, updateProfile as v, isTeamRole as w, ROLE_CAPABILITIES as x, APP_SCOPES as y };
