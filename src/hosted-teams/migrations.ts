// Numbered up/down D1 migrations with a checksum ledger, applied in one D1 batch (atomic). Statements are separated by
// "\n-- next\n" exactly as in the zudo-team-posts migrations; a ledger row stores SHA-256(up + down) so an edited
// migration is refused instead of silently diverging. Never edit a released migration: add the next number.
import { sha256Hex } from "./crypto";
import type { TeamsD1Database, TeamsD1Statement } from "./types";

export interface TeamsMigration { id: string; up: string; down: string }

// SQL fragment: user `id` may sign in (an active membership somewhere, or the installation founder).
const active = (id: string) => `(EXISTS(SELECT 1 FROM team_project_members WHERE user_id=${id} AND role IN ('admin','member')) OR EXISTS(SELECT 1 FROM team_installation WHERE founder=${id}))`;

// 0001: the Better Auth core table shapes (user, session, account, verification). `session.token` holds the SHA-256
// digest of the cookie token, never the token itself; `account` never stores provider tokens.
const M0001: TeamsMigration = { id: "0001", up: `CREATE TABLE user (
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
)`, down: `DROP TABLE verification
-- next
DROP TABLE account
-- next
DROP INDEX session_user
-- next
DROP TABLE session
-- next
DROP TABLE user` };

// 0002: installation, projects (= teams), memberships, invitations, login codes and audit.
const M0002: TeamsMigration = { id: "0002", up: `CREATE TABLE team_installation (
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
END`, down: `DROP TRIGGER team_invitation_cancel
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
DROP TABLE team_installation` };

// 0003: OAuth app access per project (used by the authorization server). A grant is one member's connection of one
// registered client to one project; codes and tokens are stored only as SHA-256 digests and die with their grant.
// Revoking a member deletes that member's grants (and so their codes and tokens) for that project only.
const M0003: TeamsMigration = { id: "0003", up: `CREATE TABLE team_oauth_grants (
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
END`, down: `DROP TRIGGER team_member_apps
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
DROP TABLE team_oauth_grants` };

// 0004: admin-issued read credentials for build machines (owned by the project, not by the issuing admin; stored only
// as SHA-256 digests; revocable at any time and audited by the authorization server), and the first accepted use of
// each access token, which narrows the refresh replay grace to a successor pair nobody has used yet.
const M0004: TeamsMigration = { id: "0004", up: `CREATE TABLE team_read_credentials (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
 digest TEXT UNIQUE NOT NULL, label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
 created_by TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()), last_used INTEGER, expires INTEGER
)
-- next
CREATE INDEX team_read_credential_project ON team_read_credentials(project_id, created)
-- next
CREATE TABLE team_oauth_token_uses (
 digest TEXT PRIMARY KEY REFERENCES team_oauth_tokens(digest) ON DELETE CASCADE, first_used INTEGER NOT NULL
)`, down: `DROP TABLE team_oauth_token_uses
-- next
DROP INDEX team_read_credential_project
-- next
DROP TABLE team_read_credentials` };

export const TEAMS_MIGRATIONS: readonly TeamsMigration[] = Object.freeze([M0001, M0002, M0003, M0004].map(migration => Object.freeze(migration)));
/** Every table the schema owns, in creation order (the ledger `team_migrations` is created on first apply). */
export const TEAMS_TABLES = Object.freeze([
  "user", "session", "account", "verification",
  "team_installation", "team_projects", "team_project_members", "team_audit", "team_invitations", "team_codes",
  "team_oauth_grants", "team_oauth_codes", "team_oauth_tokens", "team_read_credentials", "team_oauth_token_uses",
] as const);
export const TEAMS_TRIGGERS = Object.freeze(["team_project_created", "team_member_role", "team_code_issue", "team_code_redeem", "team_invitation_cancel", "team_member_apps"] as const);
export const TEAMS_LEDGER_TABLE = "team_migrations";

export function teamsMigrationStatements(sql: string): string[] {
  return sql.split("\n-- next\n");
}
export async function teamsMigrationChecksum(migration: TeamsMigration): Promise<string> {
  return sha256Hex(migration.up + migration.down);
}
export class TeamsMigrationError extends Error {
  constructor(message: string) { super(message); this.name = "TeamsMigrationError"; }
}

/** Ledger rows compared with the shipped migrations: `pending` ids, and ids whose recorded checksum differs. */
export async function readTeamsMigrationStatus(db: TeamsD1Database): Promise<{ applied: string[]; pending: string[]; mismatched: string[]; unknown: string[] }> {
  const ledger = await db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name=?").bind(TEAMS_LEDGER_TABLE).first();
  const rows = ledger ? (await db.prepare(`SELECT id, checksum FROM ${TEAMS_LEDGER_TABLE} ORDER BY id`).all<{ id: string; checksum: string }>()).results ?? [] : [];
  const recorded = new Map(rows.map(row => [row.id, row.checksum]));
  const applied: string[] = [], pending: string[] = [], mismatched: string[] = [];
  for (const migration of TEAMS_MIGRATIONS) {
    const checksum = recorded.get(migration.id);
    if (checksum === undefined) pending.push(migration.id);
    else if (checksum !== await teamsMigrationChecksum(migration)) mismatched.push(migration.id);
    else applied.push(migration.id);
  }
  const unknown = rows.map(row => row.id).filter(id => !TEAMS_MIGRATIONS.some(migration => migration.id === id));
  return { applied, pending, mismatched, unknown };
}

/**
 * Apply every pending migration (or, with `down`, roll back applied ones newest first down to but excluding `target`)
 * in one D1 batch together with the ledger rows. Refuses a ledger whose checksums differ from the shipped text.
 * Never reseeds or deletes data outside a down migration.
 */
export async function applyTeamsMigrations(db: TeamsD1Database, options: { down?: boolean; target?: string } = {}): Promise<{ applied: string[] }> {
  await db.batch([db.prepare(`CREATE TABLE IF NOT EXISTS ${TEAMS_LEDGER_TABLE} (id TEXT PRIMARY KEY, checksum TEXT NOT NULL)`)]);
  const status = await readTeamsMigrationStatus(db);
  if (status.mismatched.length || status.unknown.length) throw new TeamsMigrationError(`Migration ledger does not match the shipped migrations (${[...status.mismatched, ...status.unknown].join(", ")}).`);
  if (!options.down && status.pending.some(id => status.applied.some(applied => applied > id))) throw new TeamsMigrationError("Migration ledger has a gap.");
  const order = options.down ? [...TEAMS_MIGRATIONS].reverse() : TEAMS_MIGRATIONS;
  const statements: TeamsD1Statement[] = [];
  const touched: string[] = [];
  for (const migration of order) {
    const isApplied = status.applied.includes(migration.id);
    if (options.down ? !isApplied || (options.target !== undefined && migration.id <= options.target) : isApplied || (options.target !== undefined && migration.id > options.target)) continue;
    for (const sql of teamsMigrationStatements(options.down ? migration.down : migration.up)) statements.push(db.prepare(sql));
    statements.push(options.down
      ? db.prepare(`DELETE FROM ${TEAMS_LEDGER_TABLE} WHERE id=?`).bind(migration.id)
      : db.prepare(`INSERT INTO ${TEAMS_LEDGER_TABLE} (id, checksum) VALUES (?, ?)`).bind(migration.id, await teamsMigrationChecksum(migration)));
    touched.push(migration.id);
  }
  if (statements.length) await db.batch(statements);
  return { applied: touched };
}
