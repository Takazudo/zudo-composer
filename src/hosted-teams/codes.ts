// One-time email codes: login, first-administrator bootstrap and project invitations. Codes are 128-bit random hex,
// stored only as SHA-256 digests, valid 15 minutes, single use, and never logged or returned to the caller's client.
import { randomHex, sha256Hex } from "./crypto";
import { normalizeEmail, normalizeName, validProjectId } from "./http";
import { deliverCode } from "./mail";
import { ACTIVE_USER_SQL, prepareSession } from "./session";
export { ACTIVE_USER_SQL };
import type { CodeIssuance, HostedTeamsEnv, HostedTeamsOptions, ProjectCreationPolicy } from "./types";

export const CODE_LIFETIME_SECONDS = 900;
export const CODE_RESEND_INTERVAL_SECONDS = 60;

export class TeamsConfigurationError extends Error {
  constructor(message: string) { super(message); this.name = "TeamsConfigurationError"; }
}
export function bootstrapSettings(options: HostedTeamsOptions = {}): { policy: ProjectCreationPolicy; project: { id: string; name: string } | null } {
  const policy = options.projectCreation ?? "bootstrap-only";
  if (!["bootstrap-only", "founders", "any-verified-user"].includes(policy)) throw new TeamsConfigurationError("Unknown project-creation policy.");
  const supplied = options.bootstrapProject;
  if (!supplied) {
    if (policy === "bootstrap-only") throw new TeamsConfigurationError("The bootstrap-only policy needs a bootstrap project.");
    return { policy, project: null };
  }
  const name = normalizeName(supplied.name);
  if (!validProjectId(supplied.id) || !name) throw new TeamsConfigurationError("The bootstrap project needs a valid id and name.");
  return { policy, project: { id: supplied.id, name } };
}
export function normalizeCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toLowerCase();
  return /^[a-f0-9]{32}$/.test(code) ? code : null;
}

/**
 * Issue a sign-in code. Only an active member (or the founder) gets one, plus the BOOTSTRAP_EMAIL before enrollment;
 * at most one per address per minute. A public caller must answer every outcome identically (no membership hints).
 */
export interface CodeDeliveryOptions {
  /** The Worker's `ctx.waitUntil`. When given, mail is handed off after the response, so timing reveals no membership. */
  waitUntil?: (promise: Promise<unknown>) => void;
}
export async function issueLoginCode(env: HostedTeamsEnv, emailInput: unknown, options: HostedTeamsOptions = {}, delivery: CodeDeliveryOptions = {}): Promise<CodeIssuance> {
  return issueCode(env, emailInput, options, delivery);
}

// A link proof can neither sign in through redeemCode nor be transplanted to another flow.
export const linkCodeDigest = async (id: string, code: string) => "link:" + await sha256Hex(id + ":" + code);

export async function issueCode(env: HostedTeamsEnv, emailInput: unknown, options: HostedTeamsOptions, delivery: CodeDeliveryOptions,
  link?: { id: string; identifier: string; userId: string | null }): Promise<CodeIssuance> {
  const email = normalizeEmail(emailInput);
  if (!email) return "suppressed";
  const bootstrap = !link && normalizeEmail(env.BOOTSTRAP_EMAIL) === email
    && !await env.DB.prepare("SELECT 1 AS enrolled FROM team_installation").first();
  const settings = bootstrap ? bootstrapSettings(options) : { policy: null, project: null };
  const code = randomHex(16);
  const issue = env.DB.prepare(`INSERT INTO team_codes(digest,email,kind,project_id,project_name,policy,expires)
 SELECT ?1,?2,k.kind,CASE WHEN k.kind='bootstrap' THEN ?4 END,CASE WHEN k.kind='bootstrap' THEN ?5 END,CASE WHEN k.kind='bootstrap' THEN ?6 END,unixepoch()+${CODE_LIFETIME_SECONDS}
 FROM (SELECT CASE WHEN ?3=1 AND NOT EXISTS(SELECT 1 FROM team_installation) THEN 'bootstrap' ELSE 'login' END AS kind) k
 WHERE NOT EXISTS(SELECT 1 FROM team_codes WHERE email=?2 AND kind<>'invite' AND consumed IS NULL AND expires>unixepoch()+${CODE_LIFETIME_SECONDS - CODE_RESEND_INTERVAL_SECONDS})
 AND (?7 IS NULL OR EXISTS(SELECT 1 FROM verification WHERE id=?7 AND identifier=?8 AND expiresAt>datetime('now')))
 AND (k.kind='bootstrap' OR EXISTS(SELECT 1 FROM user u WHERE u.email=?2 AND (?7 IS NULL OR u.id=?9) AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}))`)
    .bind(link ? await linkCodeDigest(link.id, code) : await sha256Hex(code), email, bootstrap ? 1 : 0, settings.project?.id ?? null, settings.project?.name ?? null, settings.policy,
      link?.id ?? null, link?.identifier ?? null, link?.userId ?? null);
  const [result] = await env.DB.batch(link ? [issue, env.DB.prepare(`UPDATE verification SET value=json_set(value,'$.failures',0)
 WHERE id=? AND identifier=? AND changes()=1`).bind(link.id, link.identifier)] : [issue]);
  if (!result?.meta?.changes) return "suppressed";
  const handoff = deliverCode(env, email, code, link ? "google-link" : undefined);
  if (delivery.waitUntil) {
    // Off the request path, so the public answer takes the same time for members and strangers.
    delivery.waitUntil(handoff.catch(() => "unconfirmed"));
    return "queued";
  }
  return handoff;
}

export interface Redemption { cookie: string; sessionId: string; email: string; kind: "bootstrap" | "invite" | "login"; projectId: string | null }
/**
 * Redeem a code and start a session in the same D1 batch: a login code signs an active member in; the bootstrap code
 * enrolls the founder (installation, fixed project, admin membership); an invitation code joins its project as a
 * member, creating the user when needed. Every invalid, expired, consumed or cancelled code answers null alike.
 */
export async function redeemCode(env: HostedTeamsEnv, codeInput: unknown): Promise<Redemption | null> {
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
  const session = await prepareSession(env, { from: "team_codes c JOIN user u ON u.email=c.email", where: "c.digest=? AND c.redemption=? AND u.emailVerified=1", userColumn: "u.id", params: [digest, redemption] });
  const audit = db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT u.id,u.id,NULL,'login-code' FROM team_codes c JOIN user u ON u.email=c.email WHERE c.digest=? AND c.redemption=?`).bind(digest, redemption);
  const [consumed, started] = await db.batch([consume, session.statement, audit]);
  const row = consumed?.results?.[0] as { email: string; kind: Redemption["kind"]; projectId: string | null } | undefined;
  if (!row || !started?.meta?.changes) return null;
  return { cookie: session.cookie, sessionId: session.sessionId, email: row.email, kind: row.kind, projectId: row.projectId };
}
