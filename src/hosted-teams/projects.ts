// Project (= team) services. Every write re-checks the actor's role inside the same SQL statement, so a request that
// raced a role change cannot act on a stale guard decision. All statements bind their values; no SQL is built from input.
import { CODE_LIFETIME_SECONDS, CODE_RESEND_INTERVAL_SECONDS, ACTIVE_USER_SQL } from "./codes";
import { randomHex, sha256Hex } from "./crypto";
import { normalizeEmail, normalizeName, validProjectId } from "./http";
import { deliverCode } from "./mail";
import { isTeamRole, type ActiveRole, type TeamRole } from "./roles";
import type { HostedTeamsEnv, ProjectCreationPolicy, TeamsD1Database } from "./types";

/** Refusals map to HTTP: `invalid` 400, `forbidden` 403, the conflicts 409, the two delivery outcomes 503. */
export type TeamsRefusal = "invalid" | "forbidden" | "conflict" | "too-soon" | "stale" | "last-admin" | "rejected" | "unconfirmed";
export type TeamsResult<T> = { ok: true; value: T } | { ok: false; reason: TeamsRefusal };
export function refusalStatus(reason: TeamsRefusal): 400 | 403 | 409 | 503 {
  return reason === "invalid" ? 400 : reason === "forbidden" ? 403 : reason === "rejected" || reason === "unconfirmed" ? 503 : 409;
}
const refuse = (reason: TeamsRefusal): { ok: false; reason: TeamsRefusal } => ({ ok: false, reason });
// D1 counts rows written by triggers too, so only zero versus non-zero is meaningful.
const changes = (result: { meta?: { changes?: number } } | undefined) => result?.meta?.changes ?? 0;
const ADMIN = (project: string, actor: string) => `EXISTS(SELECT 1 FROM team_project_members WHERE project_id=${project} AND user_id=${actor} AND role='admin')`;
const ACTIVE_MEMBER_EMAIL = (project: string, email: string) => `EXISTS(SELECT 1 FROM team_project_members m JOIN user u ON u.id=m.user_id WHERE m.project_id=${project} AND u.email=${email} AND m.role IN ('admin','member'))`;

export interface TeamsInstallation { founder: string; projectCreation: ProjectCreationPolicy; enrolled: number }
export async function readInstallation(db: TeamsD1Database): Promise<TeamsInstallation | null> {
  return db.prepare("SELECT founder, project_creation AS projectCreation, enrolled FROM team_installation WHERE singleton=1").first<TeamsInstallation>();
}
/** The role `userId` holds in `projectId`, or null when there is no membership row. */
export async function projectRole(db: TeamsD1Database, userId: string, projectId: string): Promise<TeamRole | null> {
  if (!validProjectId(projectId)) return null;
  const row = await db.prepare("SELECT role FROM team_project_members WHERE project_id=? AND user_id=?").bind(projectId, userId).first<{ role: string }>();
  return row && isTeamRole(row.role) ? row.role : null;
}
export interface TeamsProjectSummary { id: string; name: string; role: ActiveRole }
/** Projects where `userId` is an active member, by name. */
export async function listProjects(db: TeamsD1Database, userId: string): Promise<TeamsProjectSummary[]> {
  return (await db.prepare(`SELECT p.id, p.name, m.role FROM team_projects p JOIN team_project_members m ON m.project_id=p.id
 WHERE m.user_id=? AND m.role IN ('admin','member') ORDER BY p.name, p.id`).bind(userId).all<TeamsProjectSummary>()).results ?? [];
}
/** Whether the installation policy lets `userId` create a project now. */
export async function canCreateProject(db: TeamsD1Database, userId: string): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 AS ok FROM team_installation i JOIN user u ON u.id=?1 WHERE u.emailVerified=1 AND (
 (i.project_creation='founders' AND i.founder=?1) OR (i.project_creation='any-verified-user' AND ${ACTIVE_USER_SQL("?1")}))`).bind(userId).first();
  return !!row;
}

/** Create a project and, in the same statement's trigger, its team with the creator as admin plus the audit row. */
export async function createProject(env: HostedTeamsEnv, actorId: string, input: { id: unknown; name: unknown }): Promise<TeamsResult<{ id: string; name: string }>> {
  const name = normalizeName(input.name);
  if (!validProjectId(input.id) || !name) return refuse("invalid");
  const id = input.id;
  const [result] = await env.DB.batch([env.DB.prepare(`INSERT INTO team_projects(id,name,created_by)
 SELECT ?1,?2,?3 FROM team_installation i JOIN user u ON u.id=?3 WHERE u.emailVerified=1
 AND NOT EXISTS(SELECT 1 FROM team_projects WHERE id=?1) AND (
 (i.project_creation='founders' AND i.founder=?3) OR (i.project_creation='any-verified-user' AND ${ACTIVE_USER_SQL("?3")}))`).bind(id, name, actorId)]);
  if (changes(result) > 0) return { ok: true, value: { id, name } };
  if (!await canCreateProject(env.DB, actorId)) return refuse("forbidden");
  return refuse("conflict");
}

export interface TeamsInvitationIssued { invitationId: string; generation: number; delivery: "accepted" }
async function issueInvitation(env: HostedTeamsEnv, actorId: string, projectId: string, email: string, resend: { id: string; generation: number } | null): Promise<TeamsResult<TeamsInvitationIssued>> {
  const db = env.DB;
  const nonce = randomHex(16), code = randomHex(16), newId = randomHex(16);
  const guard = `${ADMIN("?1", "?3")} AND NOT ${ACTIVE_MEMBER_EMAIL("?1", "?2")}`;
  const params = [projectId, email, actorId, resend?.id ?? newId, resend?.generation ?? 0, nonce, resend ? "resend" : "invite"];
  const statements = [
    db.prepare(`UPDATE team_invitations SET status='pending',generation=generation+1,issuer=?3,issued=unixepoch(),
 expires=unixepoch()+${CODE_LIFETIME_SECONDS},changed=unixepoch(),handoff='unconfirmed',issue_nonce=?6
 WHERE project_id=?1 AND email=?2 AND issued<=unixepoch()-${CODE_RESEND_INTERVAL_SECONDS}
 AND (?7='invite' OR (id=?4 AND generation=?5 AND status<>'accepted')) AND ${guard}`).bind(...params),
    db.prepare(`INSERT INTO team_invitations(id,project_id,email,status,generation,issuer,issued,expires,changed,issue_nonce)
 SELECT ?4,?1,?2,'pending',1,?3,unixepoch(),unixepoch()+${CODE_LIFETIME_SECONDS},unixepoch(),?6
 WHERE ?7='invite' AND NOT EXISTS(SELECT 1 FROM team_invitations WHERE project_id=?1 AND email=?2) AND ${guard}`).bind(...params),
    db.prepare(`INSERT INTO team_codes(digest,email,kind,project_id,invitation_id,generation,issuer,expires)
 SELECT ?1,email,'invite',project_id,id,generation,issuer,expires FROM team_invitations WHERE issue_nonce=?2 AND status='pending'`).bind(await sha256Hex(code), nonce),
    db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT issuer,id,project_id,CASE WHEN generation=1 THEN 'invitation-issued' ELSE 'invitation-resent' END FROM team_invitations WHERE issue_nonce=?`).bind(nonce),
  ];
  const results = await db.batch(statements);
  if (changes(results[2]) === 0) {
    const row = await db.prepare(`SELECT ${ADMIN("?1", "?3")} AS admin, ${ACTIVE_MEMBER_EMAIL("?1", "?2")} AS member,
 EXISTS(SELECT 1 FROM team_invitations WHERE project_id=?1 AND email=?2 AND issued>unixepoch()-${CODE_RESEND_INTERVAL_SECONDS}) AS recent`).bind(projectId, email, actorId).first<{ admin: number; member: number; recent: number }>();
    if (!row?.admin) return refuse("forbidden");
    if (row.member) return refuse("conflict");
    return refuse(resend ? "stale" : row.recent ? "too-soon" : "stale");
  }
  const issued = await db.prepare("SELECT id, generation FROM team_invitations WHERE issue_nonce=?").bind(nonce).first<{ id: string; generation: number }>();
  if (!issued) return refuse("stale");
  const delivery = await deliverCode(env, email, code);
  // A late provider reply belongs only to the generation that was actually sent.
  await db.batch([db.prepare("UPDATE team_invitations SET handoff=? WHERE id=? AND issue_nonce=? AND status='pending'").bind(delivery, issued.id, nonce)]);
  if (delivery !== "accepted") return refuse(delivery);
  return { ok: true, value: { invitationId: issued.id, generation: issued.generation, delivery } };
}

/** Invite an address to the project as a member. Refused for an active member and within a minute of the last issue. */
export async function invite(env: HostedTeamsEnv, actorId: string, projectId: string, emailInput: unknown): Promise<TeamsResult<TeamsInvitationIssued>> {
  const email = normalizeEmail(emailInput);
  if (!email || !validProjectId(projectId)) return refuse("invalid");
  return issueInvitation(env, actorId, projectId, email, null);
}
function validInvitationRef(id: unknown, generation: unknown): generation is number {
  return typeof id === "string" && /^[a-f0-9]{32}$/.test(id) && Number.isSafeInteger(generation) && (generation as number) > 0;
}
/** Issue a fresh code for the exact invitation generation the admin saw (pending, expired or cancelled; not accepted). */
export async function resendInvitation(env: HostedTeamsEnv, actorId: string, projectId: string, invitationId: unknown, generation: unknown): Promise<TeamsResult<TeamsInvitationIssued>> {
  if (!validProjectId(projectId) || !validInvitationRef(invitationId, generation)) return refuse("invalid");
  const row = await env.DB.prepare(`SELECT email FROM team_invitations WHERE id=?1 AND project_id=?2 AND ${ADMIN("?2", "?3")}`).bind(invitationId, projectId, actorId).first<{ email: string }>();
  if (!row) return refuse("stale");
  return issueInvitation(env, actorId, projectId, row.email, { id: invitationId as string, generation });
}
/** Cancel a pending, unexpired invitation generation; its code stops working immediately. */
export async function cancelInvitation(env: HostedTeamsEnv, actorId: string, projectId: string, invitationId: unknown, generation: unknown): Promise<TeamsResult<null>> {
  if (!validProjectId(projectId) || !validInvitationRef(invitationId, generation)) return refuse("invalid");
  const nonce = randomHex(16);
  const db = env.DB;
  const [result] = await db.batch([
    db.prepare(`UPDATE team_invitations SET status='cancelled',changed=unixepoch(),issue_nonce=?5
 WHERE id=?1 AND project_id=?2 AND generation=?4 AND status='pending' AND expires>unixepoch() AND ${ADMIN("?2", "?3")}`).bind(invitationId, projectId, actorId, generation, nonce),
    db.prepare("INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?,id,project_id,'invitation-cancelled' FROM team_invitations WHERE issue_nonce=? AND status='cancelled'").bind(actorId, nonce),
  ]);
  return changes(result) > 0 ? { ok: true, value: null } : refuse("stale");
}

/**
 * Set a member's role. `revoked` ends their access to this project at once and deletes their app grants, codes and
 * tokens for it; their global session survives while they remain active elsewhere. The database refuses to leave a
 * project without an admin. A revoked member returns only through a new invitation.
 */
export async function changeRole(env: HostedTeamsEnv, actorId: string, projectId: string, userId: unknown, role: unknown): Promise<TeamsResult<null>> {
  if (!validProjectId(projectId) || typeof userId !== "string" || !/^[a-f0-9]{32}$/.test(userId) || !isTeamRole(role)) return refuse("invalid");
  try {
    const [result] = await env.DB.batch([env.DB.prepare(`UPDATE team_project_members SET role=?4,changed_by=?3,changed=unixepoch()
 WHERE project_id=?1 AND user_id=?2 AND role<>'revoked' AND role<>?4 AND ${ADMIN("?1", "?3")}`).bind(projectId, userId, actorId, role)]);
    if (changes(result) > 0) return { ok: true, value: null };
  } catch (error) {
    if (String(error instanceof Error ? error.message : error).includes("last admin")) return refuse("last-admin");
    throw error;
  }
  return refuse(await projectRole(env.DB, actorId, projectId) === "admin" ? "stale" : "forbidden");
}
export function revokeMember(env: HostedTeamsEnv, actorId: string, projectId: string, userId: unknown): Promise<TeamsResult<null>> {
  return changeRole(env, actorId, projectId, userId, "revoked");
}

export interface TeamsMember { userId: string; name: string; email: string; role: TeamRole; changed: number; google: number }
/** Admin only: every membership of the project, including email addresses. */
export async function listMembers(env: HostedTeamsEnv, actorId: string, projectId: string): Promise<TeamsResult<TeamsMember[]>> {
  if (!validProjectId(projectId)) return refuse("invalid");
  const rows = (await env.DB.prepare(`SELECT u.id AS userId, u.name, u.email, m.role, m.changed,
 EXISTS(SELECT 1 FROM account a WHERE a.userId=u.id AND a.providerId='google') AS google
 FROM team_project_members m JOIN user u ON u.id=m.user_id WHERE m.project_id=?1 AND ${ADMIN("?1", "?2")}
 ORDER BY CASE m.role WHEN 'admin' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.name, u.id`).bind(projectId, actorId).all<TeamsMember>()).results ?? [];
  // An admin always sees at least their own row; an empty answer means the actor is not an admin here.
  return rows.length ? { ok: true, value: rows } : refuse("forbidden");
}
export interface TeamsInvitation {
  id: string; email: string; generation: number; issuerName: string | null; issued: number; expires: number; changed: number;
  status: "pending" | "accepted" | "cancelled" | "expired"; handoff: "unconfirmed" | "rejected" | "accepted";
}
/** Admin only: invitations issued in the past 30 days, newest first. */
export async function listInvitations(env: HostedTeamsEnv, actorId: string, projectId: string): Promise<TeamsResult<TeamsInvitation[]>> {
  if (!validProjectId(projectId)) return refuse("invalid");
  if (await projectRole(env.DB, actorId, projectId) !== "admin") return refuse("forbidden");
  const rows = (await env.DB.prepare(`SELECT i.id, i.email, i.generation, u.name AS issuerName, i.issued, i.expires, i.changed, i.handoff,
 CASE WHEN i.status='pending' AND i.expires<=unixepoch() THEN 'expired' ELSE i.status END AS status
 FROM team_invitations i LEFT JOIN user u ON u.id=i.issuer
 WHERE i.project_id=?1 AND i.issued>unixepoch()-2592000 AND ${ADMIN("?1", "?2")} ORDER BY i.issued DESC, i.id LIMIT 200`).bind(projectId, actorId).all<TeamsInvitation>()).results ?? [];
  return { ok: true, value: rows };
}
export interface TeamsAuditRow { id: number; actor: string; subject: string; projectId: string | null; event: string; recorded: number }
/** Admin only: the project's audit rows, newest first, below `before` when given. */
export async function readAudit(env: HostedTeamsEnv, actorId: string, projectId: string, page: { before?: number; limit?: number } = {}): Promise<TeamsResult<TeamsAuditRow[]>> {
  if (!validProjectId(projectId)) return refuse("invalid");
  const limit = Math.min(Math.max(Math.trunc(page.limit ?? 50), 1), 200);
  const before = Number.isSafeInteger(page.before) ? page.before as number : Number.MAX_SAFE_INTEGER;
  if (await projectRole(env.DB, actorId, projectId) !== "admin") return refuse("forbidden");
  const rows = (await env.DB.prepare(`SELECT id, actor, subject, project_id AS projectId, event, recorded FROM team_audit
 WHERE project_id=?1 AND id<?3 AND ${ADMIN("?1", "?2")} ORDER BY id DESC LIMIT ?4`).bind(projectId, actorId, before, limit).all<TeamsAuditRow>()).results ?? [];
  return { ok: true, value: rows };
}
/** Change the signed-in person's display name. */
export async function updateProfile(env: HostedTeamsEnv, userId: string, input: { name: unknown }): Promise<TeamsResult<{ name: string }>> {
  const name = normalizeName(input.name);
  if (!name) return refuse("invalid");
  const [result] = await env.DB.batch([env.DB.prepare(`UPDATE user SET name=?1,updatedAt=datetime('now') WHERE id=?2 AND ${ACTIVE_USER_SQL("?2")}`).bind(name, userId)]);
  return changes(result) > 0 ? { ok: true, value: { name } } : refuse("forbidden");
}
