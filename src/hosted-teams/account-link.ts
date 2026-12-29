// A verified provider response is a candidate, never authority over a local account.
// Keep it server-side. A random HttpOnly capability and a separate form id bind
// the decision to one browser and one specific attempt (including across tabs).
import { issueCode, linkCodeDigest, normalizeCode, type CodeDeliveryOptions } from "./codes";
import { randomHex, randomToken, sha256Hex } from "./crypto";
import { safeReturnPath, seeOther } from "./http";
import { ACTIVE_USER_SQL, prepareSession, readCookie } from "./session";
import type { HostedTeamsEnv } from "./types";

interface ProviderIdentity { provider: "google"; subject: string; email: string }
interface Candidate extends ProviderIdentity { userId: string | null; back: string }
interface PendingLink extends Candidate { id: string; identifier: string }
const lifetime = 600;
const cookieName = (env: HostedTeamsEnv) => env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-link" : "zc-link";
function cookie(env: HostedTeamsEnv, token = "") {
  return `${cookieName(env)}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${token ? lifetime : 0}`;
}
const identifierFor = async (token: string) => `account-link:${await sha256Hex(token)}`;

// Both the subject and the member must be free. Recheck at the write, even if
// the subject was available when the provider returned.
const eligible = `u.email=?1 AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}
 AND NOT EXISTS(SELECT 1 FROM account WHERE providerId=?2 AND (accountId=?3 OR userId=u.id))`;

export async function beginLink(env: HostedTeamsEnv, identity: ProviderIdentity, back: string, path: string, cleared: string): Promise<Response> {
  const token = randomToken();
  const member = await env.DB.prepare(`SELECT u.id FROM user u WHERE ${eligible}`)
    .bind(identity.email, identity.provider, identity.subject).first<{ id: string }>();
  // The same page and code-request response for unknown, invited, conflicting
  // and eligible identities. Only the provider's own verified address is shown.
  const candidate: Candidate = { ...identity, back, userId: member?.id ?? null };
  await env.DB.batch([env.DB.prepare(`INSERT INTO verification(id,identifier,value,expiresAt,createdAt,updatedAt)
 VALUES(?,?,?,datetime('now','+${lifetime} seconds'),datetime('now'),datetime('now'))`)
    .bind(randomHex(), await identifierFor(token), JSON.stringify(candidate))]);
  return seeOther(path, [cleared, cookie(env, token)]);
}

export async function pendingLink(request: Request, env: HostedTeamsEnv): Promise<PendingLink | null> {
  const token = readCookie(request, cookieName(env));
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const identifier = await identifierFor(token);
  const row = await env.DB.prepare("SELECT id,value FROM verification WHERE identifier=? AND expiresAt>datetime('now')")
    .bind(identifier).first<{ id: string; value: string }>();
  if (!row) return null;
  const candidate = JSON.parse(row.value) as Candidate;
  return { ...candidate, id: row.id, identifier, back: safeReturnPath(candidate.back, env.AUTH_ORIGIN, "/") };
}

export async function cancelLink(env: HostedTeamsEnv, link: PendingLink, destination: string): Promise<Response> {
  await env.DB.batch([env.DB.prepare("DELETE FROM verification WHERE identifier=? AND id=?").bind(link.identifier, link.id)]);
  return seeOther(destination, [cookie(env)]);
}

export async function sendLinkCode(env: HostedTeamsEnv, link: PendingLink, delivery: CodeDeliveryOptions) {
  await issueCode(env, link.email, {}, delivery, link);
}

export async function confirmLink(env: HostedTeamsEnv, link: PendingLink, input: unknown): Promise<Response | null> {
  const code = normalizeCode(input);

  const db = env.DB;
  const digest = await linkCodeDigest(link.id, code ?? "");
  const accountId = randomHex();
  // D1 serializes the batch. Only a newly inserted account can consume this
  // proof, start a session or write audit events. No invite/bootstrap redemption.
  const insert = db.prepare(`INSERT INTO account(id,userId,accountId,providerId,createdAt,updatedAt)
 SELECT ?4,u.id,?3,?2,datetime('now'),datetime('now') FROM user u
 WHERE ${eligible} AND u.id=?5
 AND EXISTS(SELECT 1 FROM verification WHERE identifier=?6 AND id=?7 AND expiresAt>datetime('now') AND coalesce(json_extract(value,'$.failures'),0)<5)
 AND EXISTS(SELECT 1 FROM team_codes WHERE digest=?8 AND email=u.email AND kind='login' AND consumed IS NULL AND expires>unixepoch())`)
    .bind(link.email, link.provider, link.subject, accountId, link.userId, link.identifier, link.id, digest);
  const session = await prepareSession(env, { from: "account a", where: "a.id=?", userColumn: "a.userId", params: [accountId] });
  const [linked] = await db.batch([
    insert,
    db.prepare(`UPDATE verification SET value=json_set(value,'$.failures',coalesce(json_extract(value,'$.failures'),0)+1)
 WHERE identifier=? AND id=? AND coalesce(json_extract(value,'$.failures'),0)<5 AND NOT EXISTS(SELECT 1 FROM account WHERE id=?)`)
      .bind(link.identifier, link.id, accountId),
    db.prepare("UPDATE team_codes SET consumed=unixepoch(),redemption=? WHERE digest=? AND EXISTS(SELECT 1 FROM account WHERE id=?)")
      .bind(randomHex(), digest, accountId),
    session.statement,
    db.prepare("DELETE FROM verification WHERE identifier=? AND EXISTS(SELECT 1 FROM account WHERE id=?)").bind(link.identifier, accountId),
    db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event)
 SELECT userId,userId,NULL,'google-connected' FROM account WHERE id=?
 UNION ALL SELECT userId,userId,NULL,'login-code' FROM account WHERE id=?`).bind(accountId, accountId),
  ]);
  return linked?.meta?.changes ? seeOther(link.back, [cookie(env), session.cookie]) : null;
}
