// @vitest-environment node
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createTeamsConsole } from "../console";
import { admit, issuePasswordCode, passwordLogin, replacePassword, validPassword } from "../credentials";
import {
  applyTeamsCredentialMigrations, applyTeamsMigrations, issueLoginCode, readTeamsCredentialMigrationStatus, readTeamsMigrationStatus,
  redeemCode, resolveIdentity, teamsReady, type HostedTeamsEnv, type TeamsPasswordOptions,
} from "../index";
import { sqliteD1 } from "./sqlite-d1";

const email = "member+test@teams.test";
const origin = "https://teams.test";
const password = " synthetic λ ⛄ example ";
const adapter: TeamsPasswordOptions = {
  mailPurpose: "password-set",
  async hash(input, { salt, N, r, p }) {
    return scryptSync(input, Buffer.from(salt, "hex"), 32, { N, r, p }).toString("hex");
  },
  async verify(input, record) {
    const actual = await adapter.hash(input, record);
    return timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(record.result, "hex"));
  },
};

async function fixture() {
  const DB = sqliteD1();
  await applyTeamsMigrations(DB);
  let now = Math.floor(Date.now() / 1000);
  DB.raw.function("unixepoch", () => now);
  const messages: { code: string; purpose?: string }[] = [];
  const env: HostedTeamsEnv = {
    AUTH_ORIGIN: origin, AUTH_SECRET: randomBytes(32).toString("hex"), BOOTSTRAP_EMAIL: email, DB,
    MAIL: { async fetch(request) { messages.push(await request.json() as typeof messages[number]); return new Response(null, { status: 202 }); } },
  };
  const latest = () => messages.at(-1)!.code;
  const proof = { email, network: "local", token: randomBytes(32).toString("base64url"), viewer: null };
  const issue = () => issuePasswordCode(env, proof, {});
  const setup = async () => {
    await applyTeamsCredentialMigrations(DB);
    await issueLoginCode(env, email, { bootstrapProject: { id: "test", name: "Test" } });
    return (await redeemCode(env, latest()))!.cookie.split(";")[0];
  };
  const identity = (cookie: string) => resolveIdentity(new Request(origin, { headers: { Cookie: cookie } }), env);
  const advance = (seconds: number) => {
    now += seconds;
    DB.raw.exec(`UPDATE verification SET createdAt=datetime(createdAt,'-${seconds} seconds'), expiresAt=datetime(expiresAt,'-${seconds} seconds')`);
  };
  return { DB, env, messages, latest, setup, issue, proof, identity, advance };
}

it("isolates both ledgers, refuses drift and only reverses in an empty fixture", async () => {
  const { DB, env, setup } = await fixture();
  const options = { passwords: adapter };
  expect(await teamsReady(env)).toBe(true);
  expect(await teamsReady(env, options)).toBe(false);
  const old = await readTeamsMigrationStatus(DB);
  expect(old.applied).toEqual(["0001","0002","0003","0004"]);
  expect((await applyTeamsCredentialMigrations(DB)).applied).toEqual(["0001"]);
  expect((await applyTeamsCredentialMigrations(DB)).applied).toEqual([]);
  expect((await applyTeamsMigrations(DB)).applied).toEqual([]);
  expect(await readTeamsMigrationStatus(DB)).toEqual(old);
  expect(await teamsReady(env, options)).toBe(true);
  expect(await teamsReady(env, { passwords: { ...adapter, verify: undefined } as unknown as TeamsPasswordOptions })).toBe(false);
  expect(await teamsReady({ ...env, MAIL: undefined! }, options)).toBe(false);
  expect((await applyTeamsCredentialMigrations(DB, { down: true })).applied).toEqual(["0001"]);
  await applyTeamsMigrations(DB, { down: true });
  expect((await readTeamsMigrationStatus(DB)).applied).toEqual([]);
  await applyTeamsMigrations(DB);
  const cookie = await setup();
  await expect(applyTeamsCredentialMigrations(DB, { down: true })).rejects.toThrow();
  const request = new Request(origin + "/settings", { headers: { Cookie: cookie } });
  DB.raw.exec("UPDATE team_credential_migrations SET checksum='changed'");
  expect((await readTeamsCredentialMigrationStatus(DB)).mismatched).toEqual(["0001"]);
  await expect(applyTeamsCredentialMigrations(DB)).rejects.toThrow();
  expect((await createTeamsConsole(options).fetch(request, env)).status).toBe(503);
  expect((await createTeamsConsole().fetch(request, env)).status).toBe(200);
  expect(await teamsReady(env)).toBe(true);
});

it("counts Unicode code points and preserves the versioned synthetic scrypt vector byte for byte", async () => {
  for (const n of [14, 15, 128, 129]) expect(validPassword("🍏".repeat(n))).toBe(n === 15 || n === 128);
  expect(validPassword("\ud800".repeat(15))).toBe(false);
  const record = { version: "scrypt-v1", N: 16384, r: 8, p: 5, salt: "000102030405060708090a0b0c0d0e0f",
    result: "50b69512bad58bdc834bdc3fc42c9a3dc991858bbfa4bdbf7efd06c3fdeabd07" } as const;
  expect(await adapter.verify(password, record)).toBe(true);
  expect(await adapter.verify(password.trim(), record)).toBe(false);
});

it("requires the original browser and latest password proof, consumes once and makes concurrent old logins lose", async () => {
  const { env, DB, issue, proof, latest, setup, identity, messages, advance } = await fixture();
  const original = await setup();
  await issueLoginCode(env, email);
  const ordinary = latest();
  expect(await issue()).toBe("accepted");
  const first = latest();
  expect(messages.at(-1)?.purpose).toBe("password-set");
  expect(await redeemCode(env, first)).toBeNull();
  expect(await replacePassword(env, adapter, proof, ordinary, password)).toBe(false);
  expect(await replacePassword(env, adapter, { ...proof, token: "different" }, first, password)).toBe(false);
  expect(await issue()).toBe("suppressed");
  advance(61);
  await issue();
  expect(await replacePassword(env, adapter, proof, first, password)).toBe(false);
  const code = latest();
  const save = () => replacePassword(env, adapter, proof, code, password);
  expect((await Promise.all([save(), save()])).filter(Boolean)).toHaveLength(1);
  expect(await save()).toBe(false);
  expect(await identity(original)).toBeNull();
  expect(await redeemCode(env, ordinary)).toBeNull();
  const before = DB.raw.prepare("SELECT record FROM team_credentials").get()!.record as string;
  expect(before.includes(password)).toBe(false);
  const login = (input: string) => passwordLogin(env, adapter, email, input, proof.network);
  expect(await login(password.trim())).toBeNull();
  const session = await login(password);
  expect(session?.includes("Max-Age=28800")).toBe(true);
  const cookie = session!.split(";")[0];
  expect((await identity(cookie))?.email).toBe(email);
  advance(61);
  await issue();
  const racing = { ...adapter, async verify() {
    expect(await replacePassword(env, adapter, proof, latest(), password + "!")).toBe(true);
    return true;
  } };
  expect(await passwordLogin(env, racing, email, password, proof.network)).toBeNull();
  expect(await identity(cookie)).toBeNull();
  expect(await login(password)).toBeNull();
  expect(!!await login(password + "!")).toBe(true);
  const after = DB.raw.prepare("SELECT record,revision FROM team_credentials").get()!;
  expect(after.revision).toBe(2);
  expect(JSON.parse(after.record as string).salt === JSON.parse(before).salt).toBe(false);
  expect(DB.raw.prepare("SELECT count(*) n FROM user").get()?.n).toBe(1);
  expect(DB.raw.prepare("SELECT count(*) n FROM account").get()?.n).toBe(0);
  expect(DB.raw.prepare("SELECT role FROM team_project_members").get()?.role).toBe("admin");
});

it("limits failed guesses, expiry, hourly sends, network and address budgets before expensive work", async () => {
  const { env, issue, proof, setup, latest, advance, DB } = await fixture();
  await setup();
  await issue();
  const hash = vi.fn(adapter.hash);
  const save = (code: string) => replacePassword(env, { ...adapter, hash }, proof, code, password);
  for (let i = 0; i < 5; i++) expect(await save("invalid")).toBe(false);
  expect(await save(latest())).toBe(false);
  expect(DB.raw.prepare("SELECT failures FROM team_password_challenges").get()?.failures).toBe(5);
  advance(61);
  await issue();
  advance(901);
  expect(await save(latest())).toBe(false);
  expect(await issue()).toBe("accepted");
  advance(61);
  expect(await issue()).toBe("suppressed");
  expect(hash).not.toHaveBeenCalled();
  for (let i = 0; i < 60; i++) expect(await admit(env, "login", i + "@teams.test", "shared")).toBe(true);
  const verify = vi.fn(async () => true);
  const login = (network: string) => passwordLogin(env, { ...adapter, verify }, "unknown@teams.test", password, network);
  expect(await login("shared")).toBeNull();
  expect(verify).not.toHaveBeenCalled();
  for (let i = 0; i < 16; i++) expect(await login(String(i))).toBeNull();
  expect(verify).toHaveBeenCalledTimes(15);
});

it("retains uncertain mail outcomes and never enrolls, confirms unverified users or grants an invitation", async () => {
  const { env, issue, proof, setup, latest, advance, DB, messages } = await fixture();
  await applyTeamsCredentialMigrations(DB);
  expect(await issue()).toBe("suppressed");
  expect(messages).toHaveLength(0);
  await setup();
  advance(61);
  const binding = env.MAIL;
  env.MAIL = { fetch: async () => { throw new Error("unavailable"); } };
  expect(await issue()).toBe("unconfirmed");
  advance(61);
  env.MAIL = binding;
  await issue();
  DB.raw.exec("UPDATE user SET emailVerified=0");
  expect(await replacePassword(env, adapter, proof, latest(), password)).toBe(false);
  expect(DB.raw.prepare("SELECT count(*) n FROM team_credentials").get()?.n).toBe(0);
});

it("refuses an invitation and a revoked member even when membership changes during KDF work", async () => {
  const { env, DB, setup, latest, messages, advance } = await fixture();
  await setup();
  const target = "invitee@teams.test";
  const proof = { email: target, network: "local", token: randomBytes(32).toString("base64url"), viewer: null };
  const { invite } = await import("../projects");
  const admin = DB.raw.prepare("SELECT founder FROM team_installation").get()!.founder as string;
  await invite(env, admin, "test", target);
  const inviteCode = latest();
  const count = messages.length;
  expect(await issuePasswordCode(env, proof, {})).toBe("suppressed");
  expect(messages.length).toBe(count);
  expect(await passwordLogin(env, adapter, target, password, "local")).toBeNull();
  expect(DB.raw.prepare("SELECT status FROM team_invitations").get()?.status).toBe("pending");
  await redeemCode(env, inviteCode);
  advance(61);
  const member = DB.raw.prepare("SELECT id FROM user WHERE email=?").get(target)!.id as string;
  const role = (value: string) => DB.raw.prepare("UPDATE team_project_members SET role=? WHERE user_id=?").run(value, member);
  expect(await issuePasswordCode(env, proof, {})).toBe("accepted");
  expect(await replacePassword(env, adapter, proof, inviteCode, password)).toBe(false);
  const drift = { ...adapter, async hash() { role("revoked"); return randomBytes(32).toString("hex"); } };
  expect(await replacePassword(env, drift, proof, latest(), password)).toBe(false);
  role("member");
  advance(61);
  expect(await issuePasswordCode(env, proof, {})).toBe("accepted");
  expect(await replacePassword(env, adapter, proof, latest(), password)).toBe(true);
  const revoke = { ...adapter, async verify() { role("revoked"); return true; } };
  expect(await passwordLogin(env, revoke, target, password, "local")).toBeNull();
  expect(DB.raw.prepare("SELECT count(*) n FROM session WHERE userId=?").get(member)?.n).toBe(0);
  expect(DB.raw.prepare("SELECT count(*) n FROM team_project_members WHERE role='admin'").get()?.n).toBe(1);
});

it("keeps public answers uniform and enforces origin, disabled state and local return paths", async () => {
  const { env, setup, latest } = await fixture();
  await setup();
  const console = createTeamsConsole({ passwords: adapter });
  const post = (path: string, data: Record<string, string>, cookie = "", from = origin) => console.fetch(new Request(origin + path, {
    method: "POST", headers: { Origin: from, Cookie: cookie }, body: new URLSearchParams(data),
  }), env);
  const path = "/signin/reset";
  expect((await createTeamsConsole().fetch(new Request(origin + path), env)).status).toBe(404);
  expect((await post(path, { email, action: "request" }, "", "https://other.test")).status).toBe(403);
  const unknown = "unknown@teams.test";
  const guest = await post(path, { email: unknown, action: "request" });
  const member = await post(path, { email, action: "request" });
  expect((await guest.text()).replaceAll(unknown, "address") === (await member.text()).replaceAll(email, "address")).toBe(true);
  const cookie = member.headers.getSetCookie()[0].split(";")[0];
  const form = { email, action: "replace", code: latest(), password, back: "//other.test" };
  expect((await post(path, form)).status).toBe(400);
  expect((await post(path, form, cookie)).headers.get("Location")).toBe("/signin?password=saved");
  const login = await post("/signin/password", { email, password, back: "/.//other.test" });
  expect(login.headers.get("Location")).toBe("/?notice=signed-in");
  expect(login.headers.get("Cache-Control")).toContain("no-store");
});
