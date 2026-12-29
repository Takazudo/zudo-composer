import { normalizeCode, type CodeDeliveryOptions } from "./codes";
import { hmacSign, randomHex, randomToken, sha256Hex } from "./crypto";
import { deliverCode } from "./mail";
import { ACTIVE_USER_SQL, prepareSession, readCookie } from "./session";
import type { CodeIssuance, HostedTeamsEnv, TeamsIdentity, TeamsPasswordOptions, TeamsPasswordRecord } from "./types";

// Atomic rolling windows, including requests for unknown addresses. Use the base verification table
// so Settings and Google confirmation also work on installations without the credential extension.
export async function admit(env: HostedTeamsEnv, action: "send" | "login" | "verify", email: string, network: string) {
  if (!network || network.length > 256) return false;
  const address = await hmacSign(env.AUTH_SECRET, "address", email);
  const bucket = await hmacSign(env.AUTH_SECRET, "network", network);
  const prefix = "limit:" + action + ":";
  const send = action === "send";
  const [, result] = await env.DB.batch([
    env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'limit:%' AND expiresAt<=datetime('now')"),
    env.DB.prepare(`INSERT INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 SELECT ?1,?2||?3||':'||?1,?4,datetime('now'),datetime('now'),datetime('now','+1 hour')
 WHERE (SELECT count(*) FROM verification WHERE identifier BETWEEN ?2||?3||':' AND ?2||?3||':~')<?5
 AND (SELECT count(*) FROM verification WHERE identifier BETWEEN ?2 AND ?2||'~' AND value=?4)<?6
 AND (?7=0 OR NOT EXISTS(SELECT 1 FROM verification WHERE identifier BETWEEN ?2||?3||':' AND ?2||?3||':~' AND createdAt>datetime('now','-60 seconds')))`)
      .bind(randomHex(), prefix, address, bucket, send ? 3 : 15, send ? 30 : 60, send ? 1 : 0),
  ]);
  return !!result?.meta?.changes;
}

const parameters = { version: "scrypt-v1", N: 16384, r: 8, p: 5 } as const;
function validRecord(record: TeamsPasswordRecord) {
  return record?.version === parameters.version && record.N === parameters.N && record.r === parameters.r && record.p === parameters.p
    && typeof record.salt === "string" && /^[a-f0-9]{32}$/.test(record.salt)
    && typeof record.result === "string" && /^[a-f0-9]{64}$/.test(record.result);
}
export function validPassword(input: unknown): input is string {
  if (typeof input !== "string" || input.length < 15 || input.length > 256 || /[\uD800-\uDFFF]/u.test(input)) return false;
  const length = Array.from(input).length;
  return length >= 15 && length <= 128;
}

// Bound concurrent KDF calls per isolate, without an unbounded waiting queue.
let busy = 0;
async function bounded<T>(work: () => Promise<T>) {
  if (busy >= 2) return null;
  busy++;
  try { return await work(); } catch { return null; } finally { busy--; }
}

export async function passwordLogin(env: HostedTeamsEnv, adapter: TeamsPasswordOptions, email: string, password: unknown, network: string) {
  if (!validPassword(password) || !await admit(env, "login", email, network)) return null;
  const db = env.DB;
  const row = await db.prepare(`SELECT c.user_id,c.record,c.revision FROM team_credentials c JOIN user u ON u.id=c.user_id
 WHERE u.email=? AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}`).bind(email).first<{user_id: string; record: string; revision: number}>();
  let record: TeamsPasswordRecord | undefined;
  try { if (row) record = JSON.parse(row.record) as TeamsPasswordRecord; } catch { /* dummy verification below */ }
  const dummy = { ...parameters, salt: randomHex(16), result: randomHex(32) };
  const candidate = record && validRecord(record) ? record : dummy;
  const matches = await bounded(() => adapter.verify(password, candidate));
  if (matches !== true || candidate === dummy || !row) return null;
  const session = await prepareSession(env, {
    from: "team_credentials c JOIN user u ON u.id=c.user_id", userColumn: "u.id",
    where: `u.id=? AND u.email=? AND u.emailVerified=1 AND c.revision=? AND c.record=? AND ${ACTIVE_USER_SQL("u.id")}`,
    params: [row.user_id, email, row.revision, row.record],
  });
  const [started] = await db.batch([session.statement, db.prepare(`INSERT INTO team_audit(actor,subject,event)
 SELECT userId,userId,'login-password' FROM session WHERE id=?`).bind(session.sessionId)]);
  return started?.meta?.changes ? session.cookie : null;
}

const resetName = (env: HostedTeamsEnv) => env.AUTH_ORIGIN.startsWith("https:") ? "__Host-zc-reset" : "zc-reset";
export function resetBrowser(request: Request, env: HostedTeamsEnv) {
  const value = readCookie(request, resetName(env));
  const token = value && /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : randomToken();
  const cookie = (clear = false) => `${resetName(env)}=${clear ? "" : token}; Path=/; Max-Age=${clear ? 0 : 900}; Secure; HttpOnly; SameSite=Lax`;
  return { token, cookie };
}
const browserDigest = (token: string, email: string) => sha256Hex("password-set:" + token + ":" + email);
interface PasswordProof { email: string; viewer: TeamsIdentity | null; token: string; network: string }

export async function issuePasswordCode(env: HostedTeamsEnv, { email, viewer, token, network }: PasswordProof, delivery: CodeDeliveryOptions): Promise<CodeIssuance> {
  if (!await admit(env, "send", email, network)) return "suppressed";
  const code = randomHex();
  const browser = await browserDigest(token, email);
  const [issued] = await env.DB.batch([env.DB.prepare(`INSERT INTO team_password_challenges(user_id,email,purpose,browser,session_id,revision,digest,expires)
 SELECT u.id,u.email,'password-set',?2,?3,coalesce(c.revision,0),?4,unixepoch()+900
 FROM user u LEFT JOIN team_credentials c ON c.user_id=u.id
 WHERE u.email=?1 AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}
 AND (?3 IS NULL OR EXISTS(SELECT 1 FROM session WHERE id=?3 AND userId=u.id AND expiresAt>datetime('now')))
 ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,browser=excluded.browser,session_id=excluded.session_id,
 revision=excluded.revision,digest=excluded.digest,expires=excluded.expires,failures=0`)
    .bind(email, browser, viewer?.sessionId ?? null, await sha256Hex(browser + ":" + code))]);
  if (!issued.meta?.changes) return "suppressed";
  const handoff = deliverCode(env, email, code, "password-set");
  if (!delivery.waitUntil) return handoff;
  delivery.waitUntil(handoff);
  return "queued";
}

export async function replacePassword(env: HostedTeamsEnv, adapter: TeamsPasswordOptions, { email, viewer, token, network }: PasswordProof,
  input: unknown, password: unknown) {
  if (!validPassword(password) || !await admit(env, "verify", email, network)) return false;
  const browser = await browserDigest(token, email);
  const digest = await sha256Hex(browser + ":" + (normalizeCode(input) ?? ""));
  const db = env.DB;
  const params = [browser, viewer?.sessionId ?? null, digest, email];
  const live = `browser=?1 AND session_id IS ?2 AND purpose='password-set' AND expires>unixepoch() AND failures<5`;
  const eligible = `${live} AND digest=?3 AND p.email=?4 AND u.email=p.email AND u.emailVerified=1 AND ${ACTIVE_USER_SQL("u.id")}
 AND (?2 IS NULL OR EXISTS(SELECT 1 FROM session WHERE id=?2 AND userId=u.id AND expiresAt>datetime('now')))
 AND p.revision=coalesce((SELECT revision FROM team_credentials WHERE user_id=u.id),0)`;
  const from = "team_password_challenges p JOIN user u ON u.id=p.user_id";
  const [, valid] = await db.batch([
    db.prepare(`UPDATE team_password_challenges SET failures=failures+1 WHERE ${live} AND digest<>?3 AND email=?4`).bind(...params),
    db.prepare(`SELECT u.id FROM ${from} WHERE ${eligible}`).bind(...params),
  ]);
  const user = valid.results?.[0] as { id: string } | undefined;
  if (!user) return false;
  const salt = randomHex(16);
  const result = await bounded(() => adapter.hash(password, { ...parameters, salt }));
  if (!result || !validRecord({ ...parameters, salt, result })) return false;
  const record = JSON.stringify({ ...parameters, salt, result });
  // The random new record is unique to this batch. Losing a race cannot clear a winner's new session.
  const won = "EXISTS(SELECT 1 FROM team_credentials WHERE user_id=?1 AND record=?2)";
  const [written] = await db.batch([
    db.prepare(`INSERT INTO team_credentials(user_id,record,revision)
 SELECT u.id,?5,p.revision+1 FROM ${from} WHERE ${eligible} AND u.id=?6
 ON CONFLICT(user_id) DO UPDATE SET record=excluded.record,revision=excluded.revision,changed=unixepoch()`).bind(...params, record, user.id),
    db.prepare(`DELETE FROM team_password_challenges WHERE user_id=?1 AND ${won}`).bind(user.id, record),
    db.prepare(`DELETE FROM team_codes WHERE email=?3 AND kind='login' AND consumed IS NULL AND ${won}`).bind(user.id, record, email),
    db.prepare(`DELETE FROM verification WHERE identifier GLOB 'account-link:*' AND json_extract(value,'$.userId')=?1 AND ${won}`).bind(user.id, record),
    db.prepare(`DELETE FROM verification WHERE identifier='settings-google:'||?1 AND ${won}`).bind(user.id, record),
    db.prepare(`DELETE FROM session WHERE userId=?1 AND ${won}`).bind(user.id, record),
    db.prepare(`INSERT INTO team_audit(actor,subject,event) SELECT ?1,?1,'password-set' WHERE ${won}`).bind(user.id, record),
  ]);
  return !!written.meta?.changes;
}

// A stale session can request a code but cannot start provider authorization. This proof rotates
// that session only, and cannot enroll, redeem an invitation, or confirm a provider by itself.
const refreshKey = (viewer: TeamsIdentity) => "settings-google:" + viewer.userId;
const refreshDigest = (viewer: TeamsIdentity, code: string) => sha256Hex("settings-google:" + viewer.sessionId + ":" + code);
const liveViewer = `s.id=? AND u.id=? AND u.email=? AND u.emailVerified=1 AND s.expiresAt>datetime('now') AND ${ACTIVE_USER_SQL("u.id")}`;
export async function sendSettingsCode(env: HostedTeamsEnv, viewer: TeamsIdentity, network: string, delivery: CodeDeliveryOptions) {
  if (!await admit(env, "send", viewer.email, network)) return;
  const code = randomHex();
  const [start] = await env.DB.batch([env.DB.prepare(`INSERT INTO verification(id,identifier,value,createdAt,updatedAt,expiresAt)
 SELECT ?,?,json_object('digest',?,'failures',0,'email',u.email,'session',s.id),datetime('now'),datetime('now'),datetime('now','+5 minutes')
 FROM session s JOIN user u ON s.userId=u.id WHERE ${liveViewer}
 ON CONFLICT(identifier) DO UPDATE SET id=excluded.id,value=excluded.value,createdAt=excluded.createdAt,
 updatedAt=excluded.updatedAt,expiresAt=excluded.expiresAt`)
    .bind(randomHex(), refreshKey(viewer), await refreshDigest(viewer, code), viewer.sessionId, viewer.userId, viewer.email)]);
  if (!start.meta?.changes) return;
  const handoff = deliverCode(env, viewer.email, code);
  if (delivery.waitUntil) delivery.waitUntil(handoff);
  else await handoff;
}
export async function refreshSettings(env: HostedTeamsEnv, viewer: TeamsIdentity, network: string, input: unknown) {
  if (!await admit(env, "verify", viewer.email, network)) return null;
  const digest = await refreshDigest(viewer, normalizeCode(input) ?? "");
  const db = env.DB;
  const key = refreshKey(viewer);
  const session = await prepareSession(env, {
    from: "session s JOIN user u ON u.id=s.userId JOIN verification v ON v.identifier=?", userColumn: "u.id",
    where: `${liveViewer} AND v.expiresAt>datetime('now') AND json_extract(v.value,'$.email')=u.email
 AND json_extract(v.value,'$.session')=s.id AND json_extract(v.value,'$.digest')=? AND json_extract(v.value,'$.failures')<5`,
    params: [key, viewer.sessionId, viewer.userId, viewer.email, digest],
  });
  const [started] = await db.batch([
    session.statement,
    db.prepare(`UPDATE verification SET value=json_set(value,'$.failures',json_extract(value,'$.failures')+1)
 WHERE identifier=? AND json_extract(value,'$.session')=? AND json_extract(value,'$.digest')<>? AND json_extract(value,'$.failures')<5`)
      .bind(key, viewer.sessionId, digest),
    db.prepare("DELETE FROM verification WHERE identifier=? AND EXISTS(SELECT 1 FROM session WHERE id=?)").bind(key, session.sessionId),
    db.prepare("DELETE FROM session WHERE id=? AND EXISTS(SELECT 1 FROM session WHERE id=?)").bind(viewer.sessionId, session.sessionId),
  ]);
  return started.meta?.changes ? session.cookie : null;
}
