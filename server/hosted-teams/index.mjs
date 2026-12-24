import { A as safeReturnPath, B as sha256Hex, C as MAIL_CODE_URL, D as emptyResponse, E as PRIVATE_HEADERS, F as validSecret, M as seeOther, N as validAuthOrigin, O as normalizeEmail, P as validProjectId, R as randomHex, S as signOut, T as deliverCode, _ as SESSION_LIFETIME_SECONDS, a as googleCallback, b as resolveIdentity, c as googleStatus, d as CODE_RESEND_INTERVAL_SECONDS, f as TeamsConfigurationError, g as ACTIVE_USER_SQL, h as redeemCode, i as GOOGLE_TOKEN_ENDPOINT, j as sameOrigin, k as normalizeName, l as verifyGoogleIdToken, m as normalizeCode, n as GOOGLE_CALLBACK_PATH, o as googleEnabled, p as issueLoginCode, r as GOOGLE_JWKS_ENDPOINT, s as googleStart, t as GOOGLE_AUTHORIZATION_ENDPOINT, u as CODE_LIFETIME_SECONDS, v as clearedSessionCookie, w as MAIL_HANDOFF_HEADER, x as sessionCookieName, y as pruneExpired } from "./chunks/google-uJu-tVaV.mjs";
// src/hosted-teams/types.ts
var PROJECT_CREATION_POLICIES = Object.freeze([
	"bootstrap-only",
	"founders",
	"any-verified-user"
]);
// src/hosted-teams/roles.ts
var TEAM_ROLES = Object.freeze([
	"admin",
	"member",
	"revoked"
]);
/** OAuth app scopes; `propose` is the remote MCP propose profile. */
var APP_SCOPES = Object.freeze([
	"read",
	"propose",
	"publish"
]);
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
		scopes: APP_SCOPES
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
// src/hosted-teams/migrations.ts
var active = (id) => `(EXISTS(SELECT 1 FROM team_project_members WHERE user_id=${id} AND role IN ('admin','member')) OR EXISTS(SELECT 1 FROM team_installation WHERE founder=${id}))`;
var M0001 = {
	id: "0001",
	up: `CREATE TABLE user (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL CHECK(email=lower(email)),
 emailVerified INTEGER NOT NULL, image TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
)
-- next
CREATE TABLE session (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
 token TEXT UNIQUE NOT NULL, expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL,
 ipAddress TEXT, userAgent TEXT
)
-- next
CREATE INDEX session_user ON session(userId)
-- next
CREATE TABLE account (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
 accountId TEXT NOT NULL, providerId TEXT NOT NULL, accessToken TEXT, refreshToken TEXT,
 idToken TEXT, accessTokenExpiresAt DATE, refreshTokenExpiresAt DATE, scope TEXT,
 password TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL,
 CHECK(accessToken IS NULL AND refreshToken IS NULL AND idToken IS NULL AND password IS NULL),
 UNIQUE(providerId, accountId), UNIQUE(providerId, userId)
)
-- next
CREATE TABLE verification (
 id TEXT PRIMARY KEY, identifier TEXT UNIQUE NOT NULL, value TEXT NOT NULL,
 expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
)`,
	down: `DROP TABLE verification
-- next
DROP TABLE account
-- next
DROP INDEX session_user
-- next
DROP TABLE session
-- next
DROP TABLE user`
};
var M0002 = {
	id: "0002",
	up: `CREATE TABLE team_installation (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), founder TEXT NOT NULL REFERENCES user(id),
 project_creation TEXT NOT NULL CHECK(project_creation IN ('bootstrap-only','founders','any-verified-user')),
 enrolled INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE TABLE team_projects (
 id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 63 AND id NOT GLOB '*[^a-z0-9-]*' AND substr(id,1,1)<>'-'),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 created_by TEXT NOT NULL REFERENCES user(id), created INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE TABLE team_project_members (
 project_id TEXT NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('admin','member','revoked')),
 changed_by TEXT NOT NULL, changed INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(project_id, user_id)
)
-- next
CREATE INDEX team_member_user ON team_project_members(user_id, role)
-- next
CREATE TABLE team_audit (
 id INTEGER PRIMARY KEY, actor TEXT NOT NULL, subject TEXT NOT NULL, project_id TEXT,
 event TEXT NOT NULL, recorded INTEGER NOT NULL DEFAULT(unixepoch())
)
-- next
CREATE INDEX team_audit_project ON team_audit(project_id, id)
-- next
CREATE TABLE team_invitations (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
 email TEXT NOT NULL CHECK(email=lower(email)),
 status TEXT NOT NULL CHECK(status IN ('pending','accepted','cancelled')),
 generation INTEGER NOT NULL CHECK(generation>0), issuer TEXT NOT NULL REFERENCES user(id),
 issued INTEGER NOT NULL, expires INTEGER NOT NULL, changed INTEGER NOT NULL,
 handoff TEXT NOT NULL DEFAULT 'unconfirmed' CHECK(handoff IN ('unconfirmed','rejected','accepted')),
 issue_nonce TEXT NOT NULL,
 UNIQUE(project_id, email)
)
-- next
CREATE INDEX team_invitation_age ON team_invitations(project_id, issued DESC, id)
-- next
CREATE TABLE team_codes (
 digest TEXT PRIMARY KEY, email TEXT NOT NULL CHECK(email=lower(email)),
 kind TEXT NOT NULL CHECK(kind IN ('bootstrap','invite','login')),
 project_id TEXT, project_name TEXT, policy TEXT, invitation_id TEXT, generation INTEGER, issuer TEXT,
 expires INTEGER NOT NULL, consumed INTEGER, redemption TEXT,
 CHECK(kind<>'invite' OR (project_id IS NOT NULL AND invitation_id IS NOT NULL AND generation IS NOT NULL AND issuer IS NOT NULL)),
 CHECK(kind<>'bootstrap' OR policy IN ('bootstrap-only','founders','any-verified-user'))
)
-- next
CREATE INDEX team_code_recipient ON team_codes(email, expires)
-- next
CREATE TRIGGER team_project_created AFTER INSERT ON team_projects
BEGIN
 INSERT INTO team_project_members(project_id,user_id,role,changed_by) VALUES(NEW.id,NEW.created_by,'admin',NEW.created_by);
 INSERT INTO team_audit(actor,subject,project_id,event) VALUES(NEW.created_by,NEW.created_by,NEW.id,'project-created');
END
-- next
CREATE TRIGGER team_member_role AFTER UPDATE OF role ON team_project_members
WHEN OLD.role IS NOT NEW.role
BEGIN
 SELECT RAISE(ABORT,'last admin') WHERE OLD.role='admin'
  AND NOT EXISTS(SELECT 1 FROM team_project_members WHERE project_id=NEW.project_id AND role='admin');
 DELETE FROM session WHERE userId=NEW.user_id AND NEW.role='revoked' AND NOT ${active("NEW.user_id")};
 INSERT INTO team_audit(actor,subject,project_id,event) VALUES(NEW.changed_by,NEW.user_id,NEW.project_id,'role-'||NEW.role);
END
-- next
CREATE TRIGGER team_code_issue AFTER INSERT ON team_codes
BEGIN
 DELETE FROM team_codes WHERE consumed IS NULL AND digest<>NEW.digest AND (
  (NEW.kind='invite' AND invitation_id=NEW.invitation_id)
  OR (NEW.kind<>'invite' AND kind<>'invite' AND email=NEW.email));
 DELETE FROM team_codes WHERE expires<=unixepoch()-86400;
END
-- next
CREATE TRIGGER team_code_redeem AFTER UPDATE OF consumed ON team_codes
WHEN OLD.consumed IS NULL AND NEW.consumed IS NOT NULL AND NEW.kind<>'login'
BEGIN
 INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt)
  SELECT lower(hex(randomblob(16))),substr(NEW.email,1,min(80,instr(NEW.email,'@')-1)),NEW.email,1,datetime('now'),datetime('now')
  WHERE NOT EXISTS(SELECT 1 FROM user WHERE email=NEW.email);
 INSERT INTO team_installation(singleton,founder,project_creation)
  SELECT 1,id,NEW.policy FROM user WHERE email=NEW.email AND NEW.kind='bootstrap';
 INSERT INTO team_audit(actor,subject,project_id,event)
  SELECT id,id,NULL,'installation-bootstrap' FROM user WHERE email=NEW.email AND NEW.kind='bootstrap';
 INSERT INTO team_projects(id,name,created_by)
  SELECT NEW.project_id,NEW.project_name,id FROM user WHERE email=NEW.email AND NEW.kind='bootstrap' AND NEW.project_id IS NOT NULL;
 UPDATE team_project_members SET role='member',changed_by=NEW.issuer,changed=unixepoch()
  WHERE NEW.kind='invite' AND project_id=NEW.project_id AND role='revoked'
  AND user_id=(SELECT id FROM user WHERE email=NEW.email);
 INSERT INTO team_project_members(project_id,user_id,role,changed_by)
  SELECT NEW.project_id,id,'member',NEW.issuer FROM user WHERE email=NEW.email AND NEW.kind='invite'
  AND NOT EXISTS(SELECT 1 FROM team_project_members WHERE project_id=NEW.project_id AND user_id=user.id);
 UPDATE team_invitations SET status='accepted',changed=unixepoch() WHERE NEW.kind='invite' AND id=NEW.invitation_id;
 INSERT INTO team_audit(actor,subject,project_id,event)
  SELECT NEW.issuer,id,NEW.project_id,'invitation-accepted' FROM user WHERE email=NEW.email AND NEW.kind='invite';
 DELETE FROM team_codes WHERE NEW.kind='invite' AND invitation_id=NEW.invitation_id AND consumed IS NULL;
END
-- next
CREATE TRIGGER team_invitation_cancel AFTER UPDATE OF status ON team_invitations
WHEN NEW.status='cancelled'
BEGIN
 DELETE FROM team_codes WHERE kind='invite' AND invitation_id=NEW.id AND consumed IS NULL;
END`,
	down: `DROP TRIGGER team_invitation_cancel
-- next
DROP TRIGGER team_code_redeem
-- next
DROP TRIGGER team_code_issue
-- next
DROP TRIGGER team_member_role
-- next
DROP TRIGGER team_project_created
-- next
DROP INDEX team_code_recipient
-- next
DROP TABLE team_codes
-- next
DROP INDEX team_invitation_age
-- next
DROP TABLE team_invitations
-- next
DROP INDEX team_audit_project
-- next
DROP TABLE team_audit
-- next
DROP INDEX team_member_user
-- next
DROP TABLE team_project_members
-- next
DROP TABLE team_projects
-- next
DROP TABLE team_installation`
};
var TEAMS_MIGRATIONS = Object.freeze([
	M0001,
	M0002,
	{
		id: "0003",
		up: `CREATE TABLE team_oauth_grants (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, client_id TEXT NOT NULL,
 scopes TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()), last_used INTEGER, expires INTEGER NOT NULL,
 UNIQUE(project_id, user_id, client_id)
)
-- next
CREATE INDEX team_oauth_grant_user ON team_oauth_grants(user_id, project_id)
-- next
CREATE TABLE team_oauth_codes (
 digest TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES team_oauth_grants(id) ON DELETE CASCADE,
 redirect TEXT NOT NULL, resource TEXT, scopes TEXT NOT NULL, challenge TEXT NOT NULL,
 expires INTEGER NOT NULL, consumed INTEGER
)
-- next
CREATE INDEX team_oauth_code_grant ON team_oauth_codes(grant_id)
-- next
CREATE TABLE team_oauth_tokens (
 digest TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES team_oauth_grants(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('access','refresh')), family TEXT NOT NULL, scopes TEXT NOT NULL,
 resource TEXT, created INTEGER NOT NULL DEFAULT(unixepoch()), expires INTEGER NOT NULL, rotated INTEGER
)
-- next
CREATE INDEX team_oauth_token_grant ON team_oauth_tokens(grant_id, kind)
-- next
CREATE TRIGGER team_member_apps AFTER UPDATE OF role ON team_project_members
WHEN NEW.role='revoked' AND OLD.role IS NOT NEW.role
BEGIN
 INSERT INTO team_audit(actor,subject,project_id,event)
  SELECT NEW.changed_by,NEW.user_id,NEW.project_id,'app-grants-revoked'
  WHERE EXISTS(SELECT 1 FROM team_oauth_grants WHERE project_id=NEW.project_id AND user_id=NEW.user_id);
 DELETE FROM team_oauth_grants WHERE project_id=NEW.project_id AND user_id=NEW.user_id;
END`,
		down: `DROP TRIGGER team_member_apps
-- next
DROP INDEX team_oauth_token_grant
-- next
DROP TABLE team_oauth_tokens
-- next
DROP INDEX team_oauth_code_grant
-- next
DROP TABLE team_oauth_codes
-- next
DROP INDEX team_oauth_grant_user
-- next
DROP TABLE team_oauth_grants`
	}
].map((migration) => Object.freeze(migration)));
/** Every table the schema owns, in creation order (the ledger `team_migrations` is created on first apply). */
var TEAMS_TABLES = Object.freeze([
	"user",
	"session",
	"account",
	"verification",
	"team_installation",
	"team_projects",
	"team_project_members",
	"team_audit",
	"team_invitations",
	"team_codes",
	"team_oauth_grants",
	"team_oauth_codes",
	"team_oauth_tokens"
]);
var TEAMS_TRIGGERS = Object.freeze([
	"team_project_created",
	"team_member_role",
	"team_code_issue",
	"team_code_redeem",
	"team_invitation_cancel",
	"team_member_apps"
]);
var TEAMS_LEDGER_TABLE = "team_migrations";
function teamsMigrationStatements(sql) {
	return sql.split("\n-- next\n");
}
async function teamsMigrationChecksum(migration) {
	return sha256Hex(migration.up + migration.down);
}
var TeamsMigrationError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "TeamsMigrationError";
	}
};
/** Ledger rows compared with the shipped migrations: `pending` ids, and ids whose recorded checksum differs. */
async function readTeamsMigrationStatus(db) {
	const rows = await db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name=?").bind("team_migrations").first() ? (await db.prepare(`SELECT id, checksum FROM team_migrations ORDER BY id`).all()).results ?? [] : [];
	const recorded = new Map(rows.map((row) => [row.id, row.checksum]));
	const applied = [], pending = [], mismatched = [];
	for (const migration of TEAMS_MIGRATIONS) {
		const checksum = recorded.get(migration.id);
		if (checksum === void 0) pending.push(migration.id);
		else if (checksum !== await teamsMigrationChecksum(migration)) mismatched.push(migration.id);
		else applied.push(migration.id);
	}
	return {
		applied,
		pending,
		mismatched,
		unknown: rows.map((row) => row.id).filter((id) => !TEAMS_MIGRATIONS.some((migration) => migration.id === id))
	};
}
/**
* Apply every pending migration (or, with `down`, roll back applied ones newest first down to but excluding `target`)
* in one D1 batch together with the ledger rows. Refuses a ledger whose checksums differ from the shipped text.
* Never reseeds or deletes data outside a down migration.
*/
async function applyTeamsMigrations(db, options = {}) {
	await db.batch([db.prepare(`CREATE TABLE IF NOT EXISTS ${TEAMS_LEDGER_TABLE} (id TEXT PRIMARY KEY, checksum TEXT NOT NULL)`)]);
	const status = await readTeamsMigrationStatus(db);
	if (status.mismatched.length || status.unknown.length) throw new TeamsMigrationError(`Migration ledger does not match the shipped migrations (${[...status.mismatched, ...status.unknown].join(", ")}).`);
	if (!options.down && status.pending.some((id) => status.applied.some((applied) => applied > id))) throw new TeamsMigrationError("Migration ledger has a gap.");
	const order = options.down ? [...TEAMS_MIGRATIONS].reverse() : TEAMS_MIGRATIONS;
	const statements = [];
	const touched = [];
	for (const migration of order) {
		const isApplied = status.applied.includes(migration.id);
		if (options.down ? !isApplied || options.target !== void 0 && migration.id <= options.target : isApplied || options.target !== void 0 && migration.id > options.target) continue;
		for (const sql of teamsMigrationStatements(options.down ? migration.down : migration.up)) statements.push(db.prepare(sql));
		statements.push(options.down ? db.prepare(`DELETE FROM ${TEAMS_LEDGER_TABLE} WHERE id=?`).bind(migration.id) : db.prepare(`INSERT INTO ${TEAMS_LEDGER_TABLE} (id, checksum) VALUES (?, ?)`).bind(migration.id, await teamsMigrationChecksum(migration)));
		touched.push(migration.id);
	}
	if (statements.length) await db.batch(statements);
	return { applied: touched };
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
// src/hosted-teams/guard.ts
/**
* Run `handler` only for an active member of `projectId` holding at least `minRole`, rechecked on every request.
* - wrong origin, or an unsafe method without a matching Origin header: 403
* - no valid session: 401
* - not a member, revoked, or an unknown project: 404 (no hint that the project exists)
* - a member below `minRole`: 403
* All refusals are bodyless, private and no-store.
*/
async function withProjectMember(request, env, projectId, minRole, handler) {
	if (!sameOrigin(request, env)) return emptyResponse(403);
	const identity = await resolveIdentity(request, env);
	if (!identity) return emptyResponse(401);
	const role = validProjectId(projectId) ? await projectRole(env.DB, identity.userId, projectId) : null;
	if (role === null || role === "revoked") return emptyResponse(404);
	if (!roleSatisfies(role, minRole)) return emptyResponse(403);
	return handler({
		...identity,
		projectId,
		role
	});
}
/**
* An `authorize` callback for `createHostedContentService` bound to one project: every service call rechecks that the
* actor id is still an active member with at least `minRole`. `refuse` builds the error the host's service expects,
* typically `message => new HostedContentError("forbidden", message)` from `zudo-composer/hosted-content`.
*/
function projectMemberAuthorizer(env, projectId, options = {}) {
	const minRole = options.minRole ?? "member";
	const refuse = options.refuse ?? ((message) => Object.assign(new Error(message), { code: "forbidden" }));
	return async (actor) => {
		const role = typeof actor?.id === "string" ? await projectRole(env.DB, actor.id, projectId) : null;
		if (role === null || !roleSatisfies(role, minRole)) throw refuse("The actor is not an active member of this project.");
	};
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
		const { id, project, redirect, scopes } = client;
		if (typeof id !== "string" || !/^[\w.-]{1,100}$/.test(id) || ids.has(id)) return false;
		if (!validProjectId(project) || typeof redirect !== "string" || !validRedirect(redirect)) return false;
		if (!Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length || !scopes.every((scope) => APP_SCOPES.includes(scope))) return false;
		if (Object.keys(client).some((key) => ![
			"id",
			"project",
			"redirect",
			"scopes"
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
	return requested.pathname === registered.pathname && requested.href === `http://127.0.0.1:${requested.port}${registered.pathname}` ? client : void 0;
}
// src/hosted-teams/readiness.ts
/**
* Whether the installation can serve sign-in: valid AUTH_ORIGIN, a signing secret of at least 32 characters, a MAIL
* binding, a valid APP_CLIENTS registry, every migration applied with its shipped checksum and every table and trigger
* present, and either a valid BOOTSTRAP_EMAIL before enrollment or an active admin afterwards (an installation without
* projects yet, under a non-bootstrap-only policy, is administered by its founder).
*/
async function teamsReady(env) {
	try {
		if (!validAuthOrigin(env.AUTH_ORIGIN) || !validSecret(env.AUTH_SECRET) || typeof env.MAIL?.fetch !== "function") return false;
		if (parseClientRegistry(env.APP_CLIENTS) === null) return false;
		const status = await readTeamsMigrationStatus(env.DB);
		if (status.pending.length || status.mismatched.length || status.unknown.length) return false;
		const names = [...TEAMS_TABLES, ...TEAMS_TRIGGERS];
		if ((await env.DB.prepare(`SELECT count(*) AS n FROM sqlite_schema WHERE name IN (${names.map(() => "?").join(",")})`).bind(...names).first())?.n !== names.length) return false;
		const row = await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM team_installation WHERE singleton=1) AS enrolled,
 (EXISTS(SELECT 1 FROM team_project_members m JOIN user u ON u.id=m.user_id WHERE m.role='admin' AND u.emailVerified=1)
  OR NOT EXISTS(SELECT 1 FROM team_projects)) AS admin`).first();
		if (!row) return false;
		return row.enrolled ? !!row.admin : normalizeEmail(env.BOOTSTRAP_EMAIL) !== null;
	} catch {
		return false;
	}
}
/** Bodyless readiness response: 204 when ready, 503 otherwise. GET or HEAD only. */
async function readinessResponse(request, env) {
	if (request.method !== "GET" && request.method !== "HEAD") return emptyResponse(405, { Allow: "GET, HEAD" });
	return emptyResponse(await teamsReady(env) ? 204 : 503);
}
export { APP_SCOPES, CODE_LIFETIME_SECONDS, CODE_RESEND_INTERVAL_SECONDS, GOOGLE_AUTHORIZATION_ENDPOINT, GOOGLE_CALLBACK_PATH, GOOGLE_JWKS_ENDPOINT, GOOGLE_TOKEN_ENDPOINT, MAIL_CODE_URL, MAIL_HANDOFF_HEADER, PRIVATE_HEADERS, PROJECT_CREATION_POLICIES, ROLE_CAPABILITIES, SESSION_LIFETIME_SECONDS, TEAMS_LEDGER_TABLE, TEAMS_MIGRATIONS, TEAMS_TABLES, TEAMS_TRIGGERS, TEAM_ROLES, TeamsConfigurationError, TeamsMigrationError, applyTeamsMigrations, canCreateProject, cancelInvitation, changeRole, clearedSessionCookie, clientFor, createProject, deliverCode, emptyResponse, googleCallback, googleEnabled, googleStart, googleStatus, grantableScopes, invite, isTeamRole, issueLoginCode, listInvitations, listMembers, listProjects, normalizeCode, normalizeEmail, normalizeName, parseClientRegistry, projectMemberAuthorizer, projectRole, pruneExpired, readAudit, readInstallation, readTeamsMigrationStatus, readinessResponse, redeemCode, refusalStatus, resendInvitation, resolveIdentity, revokeMember, roleCan, roleSatisfies, safeReturnPath, sameOrigin, seeOther, sessionCookieName, signOut, teamsMigrationChecksum, teamsMigrationStatements, teamsReady, updateProfile, validAuthOrigin, validClientRegistry, validProjectId, verifyGoogleIdToken, withProjectMember };
