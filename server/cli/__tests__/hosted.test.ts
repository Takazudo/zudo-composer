import { mkdtemp, readFile, rm, stat, utimes, writeFile, chmod, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertOutsideWorkTree, credentialPath, findBrowserOpener, parseHostedArguments, readCredentialFile, runHostedCli, startLoopbackReceiver, validOrigin, withCredentialLock, writeCredentialFile,
} from "../hosted.mjs";

const ORIGIN = "https://cms.example.test";
const repoRoot = join(import.meta.dirname, "../../..");
let directory: string;
let file: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "composer-hosted-cli-"));
  file = join(directory, "config/zudo-composer/hosted-credentials.json");
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

function fakeProcess() {
  const out: string[] = [], err: string[] = [];
  return { out, err, platform: "linux", env: {} as Record<string, string | undefined>, exitCode: undefined as number | undefined,
    stdout: { write: (value: string) => out.push(value) }, stderr: { write: (value: string) => err.push(value) } };
}

/** A scripted authorization server and publish endpoint behind `fetch`, recording every request. */
function fakeServer() {
  let turn = 0;
  const calls: { url: string; body: string; authorization: string | null }[] = [];
  const live = new Set<string>();
  const state = { failNextRefreshTransport: false, revoked: [] as string[], applyDigest: "", onRefresh: undefined as (() => Promise<void>) | undefined,
    receipt: undefined as ((digest: string) => Record<string, unknown>) | undefined };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const issue = () => { turn++; const pair = { access_token: `zca_access_${turn}`, refresh_token: `zcr_refresh_${turn}`, expires_in: 900, scope: "publish", token_type: "Bearer" }; live.add(pair.access_token); live.add(pair.refresh_token); return pair; };
  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = typeof init.body === "string" ? init.body : "";
    const headers = new Headers(init.headers);
    calls.push({ url: url.href, body, authorization: headers.get("authorization") });
    expect(init.redirect).toBe("error");
    if (url.pathname === "/.well-known/oauth-protected-resource/api/publish") return json(200, { resource: `${ORIGIN}/api/publish`, authorization_servers: [ORIGIN], scopes_supported: ["read", "publish"] });
    if (url.pathname === "/.well-known/oauth-authorization-server") return json(200, { issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/oauth/authorize`, token_endpoint: `${ORIGIN}/oauth/token`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
    if (url.pathname === "/oauth/token") {
      const params = new URLSearchParams(body);
      if (params.get("grant_type") === "authorization_code") return params.get("code") === "good-code" && params.get("code_verifier")!.length === 43 && /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(params.get("redirect_uri")!) ? json(200, issue()) : json(400, { error: "invalid_grant" });
      if (state.onRefresh) await state.onRefresh();
      if (state.failNextRefreshTransport) { state.failNextRefreshTransport = false; throw new TypeError("fetch failed"); }
      const token = params.get("refresh_token")!;
      if (!live.has(token)) return json(400, { error: "invalid_grant" });
      live.delete(token);
      return json(200, issue());
    }
    if (url.pathname === "/oauth/revoke") { state.revoked.push(new URLSearchParams(body).get("token")!); return new Response(null, { status: 200 }); }
    if (url.pathname.startsWith("/api/publish/")) {
      const token = headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      if (!live.has(token)) return json(401, { error: "invalid_token" }, { "www-authenticate": 'Bearer error="invalid_token"' });
      const request = JSON.parse(body);
      if (request.source?.gitSha === "refuse") return json(422, { ok: false, error: { code: "invalid-value", message: "Title \u001b[31mrepeats\u0007 the suffix" } });
      if (url.pathname.endsWith("/plan")) return json(200, { ok: true, plan: { digest: "a".repeat(64), counts: { added: 0, changed: 1, removed: 0, unchanged: 1 }, source: request.source.gitSha } });
      state.applyDigest = request.digest;
      return json(200, { ok: true, receipt: state.receipt ? state.receipt(request.digest) : { status: "applied", digest: request.digest, publishedBy: "member-a" } });
    }
    return json(404, {});
  }) as typeof fetch;
  return { fetcher, calls, state, live };
}

/** The member's browser: follows the authorization URL printed on stderr to the loopback callback. */
function browser(proc: ReturnType<typeof fakeProcess>, query: (authorize: URL) => Record<string, string>) {
  return async () => {
    for (let index = 0; index < 200 && !proc.err.join("").includes("/oauth/authorize"); index++) await new Promise(done => setTimeout(done, 10));
    const authorize = new URL(/https:\/\/\S+\/oauth\/authorize\S+/.exec(proc.err.join(""))![0]);
    const callback = new URL(authorize.searchParams.get("redirect_uri")!);
    for (const [key, value] of Object.entries(query(authorize))) callback.searchParams.set(key, value);
    return fetch(callback);
  };
}
const approve = (authorize: URL) => ({ code: "good-code", state: authorize.searchParams.get("state")!, iss: ORIGIN });

async function loggedIn(server = fakeServer()) {
  const proc = fakeProcess();
  const visit = browser(proc, approve);
  const [, callback] = await Promise.all([runHostedCli(["login", "--origin", ORIGIN, "--client", "composer-cli", "--project", "pinsel", "--no-open"], { proc, fetch: server.fetcher, credentialFile: file }), visit()]);
  return { proc, server, callback };
}

describe("arguments", () => {
  it("accepts https origins and loopback test origins only", () => {
    expect(validOrigin("https://cms.example.test/")).toBe(ORIGIN);
    expect(validOrigin("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
    for (const value of ["http://cms.example.test", "http://localhost:8787", "http://127.0.0.1", "https://cms.example.test/path", "https://user@cms.example.test", "https://cms.example.test/?x", "file:///etc"]) expect(validOrigin(value)).toBeNull();
  });
  it("parses each verb and refuses missing or unknown options", () => {
    expect(parseHostedArguments(["login", "--origin", ORIGIN, "--client", "composer-cli", "--no-open"])).toEqual({ verb: "login", options: { origin: ORIGIN, client: "composer-cli", "no-open": true } });
    expect(parseHostedArguments(["publish", "--remote", ORIGIN, "--plan", "p.json", "--approve", "a".repeat(64)])).toMatchObject({ verb: "publish" });
    expect(parseHostedArguments(["login", "--origin", ORIGIN])).toEqual({ error: "login requires --client." });
    expect(parseHostedArguments(["login", "--origin", "http://evil.test", "--client", "c"])).toHaveProperty("error");
    expect(parseHostedArguments(["login", "--origin", ORIGIN, "--client", "c", "--scope", "admin"])).toHaveProperty("error");
    expect(parseHostedArguments(["publish", "--remote", ORIGIN, "--plan", "p", "--approve", "short"])).toHaveProperty("error");
    expect(parseHostedArguments(["login", "--token", "x"])).toHaveProperty("error");
    expect(parseHostedArguments(["delete"])).toHaveProperty("error");
    expect(parseHostedArguments([])).toEqual({ help: true });
  });
});

describe("credential file", () => {
  it("lives under XDG_CONFIG_HOME, else ~/.config, else APPDATA on Windows", () => {
    expect(credentialPath({ XDG_CONFIG_HOME: "/x/config" }, "linux", "/home/me")).toBe("/x/config/zudo-composer/hosted-credentials.json");
    expect(credentialPath({ XDG_CONFIG_HOME: "relative" }, "linux", "/home/me")).toBe("/home/me/.config/zudo-composer/hosted-credentials.json");
  });
  it("is refused inside a Git work tree", async () => {
    await expect(assertOutsideWorkTree(join(repoRoot, "node_modules/.cache/zudo-composer"))).rejects.toThrow(/inside the Git work tree/);
    await expect(assertOutsideWorkTree(join(directory, "a/b"))).resolves.toBeUndefined();
  });
  it("is written 0600 atomically and refused when others can read it", async () => {
    await mkdir(join(directory, "private"), { mode: 0o700 });
    const path = join(directory, "private/hosted-credentials.json");
    await writeCredentialFile(path, { version: 1, credentials: {} });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    await chmod(path, 0o644);
    await expect(readCredentialFile(path, "linux")).rejects.toThrow(/mode 0600/);
    await writeFile(join(directory, "private/bad.json"), "{}", { mode: 0o600 });
    await expect(readCredentialFile(join(directory, "private/bad.json"), "linux")).rejects.toThrow(/not a valid credential file/);
  });
  it("is refused when another user owns it, except on Windows", async () => {
    await mkdir(join(directory, "private"), { mode: 0o700 });
    const path = join(directory, "private/hosted-credentials.json");
    await writeCredentialFile(path, { version: 1, credentials: {} });
    const mine = (await stat(path)).uid;
    await expect(readCredentialFile(path, "linux", { uid: mine + 1 })).rejects.toThrow(/belongs to another user/);
    await expect(readCredentialFile(path, "win32", { uid: mine + 1 })).resolves.toEqual({ version: 1, credentials: {} });
    await expect(readCredentialFile(path, "linux")).resolves.toEqual({ version: 1, credentials: {} });
  });
  it("removes only its own lock, and never breaks a lock younger than the worst-case hold", async () => {
    await mkdir(join(directory, "private"), { mode: 0o700 });
    const path = join(directory, "private/hosted-credentials.json");
    const lock = `${path}.lock`;
    // Another command broke this lock as stale and now holds it: ours must leave it in place.
    await withCredentialLock(path, async () => {
      expect(await readFile(lock, "utf8")).toMatch(new RegExp(`^${process.pid}:[0-9a-f]{32}\n$`));
      await rm(lock); await writeFile(lock, "999:other\n");
    });
    expect(await readFile(lock, "utf8")).toBe("999:other\n");
    // Held for 90 s (two 30 s refresh attempts and more) is still a live hold, not stale.
    const ninetySecondsAgo = new Date(Date.now() - 90_000);
    await utimes(lock, ninetySecondsAgo, ninetySecondsAgo);
    await expect(withCredentialLock(path, async () => "ran", { waitMs: 300 })).rejects.toThrow(/holds/);
    expect(await readFile(lock, "utf8")).toBe("999:other\n");
    const longAgo = new Date(Date.now() - 6 * 60_000);
    await utimes(lock, longAgo, longAgo);
    expect(await withCredentialLock(path, async () => "ran", { waitMs: 300 })).toBe("ran");
    await expect(stat(lock)).rejects.toThrow();
  });
});

describe("loopback receiver", () => {
  it("binds 127.0.0.1, ignores other paths, accepts one matching callback and closes", async () => {
    const receiver = await startLoopbackReceiver({ state: "s".repeat(43), issuer: ORIGIN, timeoutMs: 5000 });
    expect(receiver.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect((await fetch(receiver.redirectUri.replace("/callback", "/favicon.ico"))).status).toBe(404);
    const answer = await fetch(`${receiver.redirectUri}?code=c1&state=${"s".repeat(43)}&iss=${encodeURIComponent(ORIGIN)}`);
    expect([answer.status, answer.headers.get("cache-control"), answer.headers.get("referrer-policy")]).toEqual([200, "no-store", "no-referrer"]);
    expect(await receiver.result).toEqual({ code: "c1" });
    await expect(fetch(receiver.redirectUri)).rejects.toThrow();
  });
  it("answers 400 to a different state and keeps waiting for the matching one", async () => {
    const receiver = await startLoopbackReceiver({ state: "s".repeat(43), issuer: ORIGIN, timeoutMs: 5000 });
    for (const query of [`code=forged&state=wrong&iss=${encodeURIComponent(ORIGIN)}`, `error=access_denied&state=wrong&iss=${encodeURIComponent(ORIGIN)}`, "code=forged"]) {
      expect((await fetch(`${receiver.redirectUri}?${query}`)).status).toBe(400);
    }
    const answer = await fetch(`${receiver.redirectUri}?code=real&state=${"s".repeat(43)}&iss=${encodeURIComponent(ORIGIN)}`);
    expect(answer.status).toBe(200);
    expect(await receiver.result).toEqual({ code: "real" });
    const ignoredOnly = await startLoopbackReceiver({ state: "s".repeat(43), issuer: ORIGIN, timeoutMs: 300 });
    expect((await fetch(`${ignoredOnly.redirectUri}?code=c&state=wrong`)).status).toBe(400);
    await expect(ignoredOnly.result).rejects.toThrow(/Timed out .*\(1 callback with a different state were ignored\)/);
  });
  it("fails on a foreign issuer, an error answer with the matching state and a timeout", async () => {
    for (const [query, pattern] of [["code=c&state=" + "s".repeat(43) + "&iss=https://evil.test", /different issuer/],
      ["error=access_denied&state=" + "s".repeat(43) + "&iss=" + encodeURIComponent(ORIGIN), /not approved \(access_denied\)/]] as const) {
      const receiver = await startLoopbackReceiver({ state: "s".repeat(43), issuer: ORIGIN, timeoutMs: 5000 });
      expect((await fetch(`${receiver.redirectUri}?${query}`)).status).toBe(400);
      await expect(receiver.result).rejects.toThrow(pattern);
    }
    const slow = await startLoopbackReceiver({ state: "s", issuer: ORIGIN, timeoutMs: 50 });
    await expect(slow.result).rejects.toThrow(/Timed out/);
  });
});

describe("browser opener", () => {
  it("uses no shell and no opener without a desktop session", async () => {
    expect(await findBrowserOpener("linux", { PATH: "/usr/bin" })).toBeNull();
    expect(await findBrowserOpener("darwin", {})).toEqual({ command: "/usr/bin/open", args: [] });
    expect(await findBrowserOpener("win32", {})).toBeNull();
  });
});

describe("hosted commands", () => {
  it("logs in with PKCE through the loopback callback and stores a private credential without printing tokens", async () => {
    const { proc, server, callback } = await loggedIn();
    expect(proc.exitCode).toBeUndefined();
    expect(callback.status).toBe(200);
    const authorize = server.calls.find(call => call.url.includes("/oauth/authorize"));
    expect(authorize).toBeUndefined();
    const exchange = new URLSearchParams(server.calls.find(call => call.url.endsWith("/oauth/token"))!.body);
    expect(exchange.get("redirect_uri")).toBe(new URL(/https:\/\/\S+/.exec(proc.err.join(""))![0]).searchParams.get("redirect_uri"));
    const stored = await readCredentialFile(file, "linux");
    expect(stored.credentials[ORIGIN]).toMatchObject({ client: "composer-cli", project: "pinsel", resource: "/api/publish", accessToken: "zca_access_1", refreshToken: "zcr_refresh_1" });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(join(directory, "config/zudo-composer"))).mode & 0o777).toBe(0o700);
    expect(proc.out.join("") + proc.err.join("")).not.toMatch(/zca_|zcr_|good-code/);
    expect(JSON.parse(proc.out.join(""))).toMatchObject({ ok: true, origin: ORIGIN, client: "composer-cli" });
  });

  it("ignores a callback with a forged state without exchanging it, then completes with the real one", async () => {
    const proc = fakeProcess();
    const server = fakeServer();
    const forgedThenReal = async () => {
      const forged = await browser(proc, authorize => ({ ...approve(authorize), code: "forged-code", state: "forged" }))();
      expect(forged.status).toBe(400);
      expect(server.calls.some(call => call.url.endsWith("/oauth/token"))).toBe(false);
      await expect(stat(file)).rejects.toThrow();
      return browser(proc, approve)();
    };
    const [, real] = await Promise.all([runHostedCli(["login", "--origin", ORIGIN, "--client", "composer-cli", "--no-open"], { proc, fetch: server.fetcher, credentialFile: file }), forgedThenReal()]);
    expect([proc.exitCode, real.status]).toEqual([undefined, 200]);
    const exchanges = server.calls.filter(call => call.url.endsWith("/oauth/token")).map(call => new URLSearchParams(call.body).get("code"));
    expect(exchanges).toEqual(["good-code"]);
    expect((await readCredentialFile(file, "linux")).credentials[ORIGIN]).toMatchObject({ accessToken: "zca_access_1" });
  });

  it("plans, publishes the approved digest, refreshes with rotation and repeats a lost refresh once", async () => {
    const { server } = await loggedIn();
    await writeFile(join(directory, "source.json"), JSON.stringify({ gitSha: "1".repeat(40), providers: [] }));
    const run = async (argv: string[], now?: () => number) => { const proc = fakeProcess(); await runHostedCli(argv, { proc, fetch: server.fetcher, credentialFile: file, ...(now ? { now } : {}) }); return proc; };
    const planned = await run(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "reviewed.json")]);
    expect(planned.exitCode).toBeUndefined();
    const reviewed = JSON.parse(await readFile(join(directory, "reviewed.json"), "utf8"));
    expect(reviewed).toMatchObject({ kind: "zudo-composer-reviewed-publish", remote: ORIGIN, plan: { digest: "a".repeat(64) } });
    expect((await run(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "reviewed.json")])).err.join("")).toMatch(/already exists/);

    const wrong = await run(["publish", "--remote", ORIGIN, "--plan", join(directory, "reviewed.json"), "--approve", "b".repeat(64)]);
    expect([wrong.exitCode, wrong.err.join("")]).toEqual([2, expect.stringMatching(/does not match the reviewed plan; nothing was sent/)]);
    const otherRemote = await run(["publish", "--remote", "https://other.example.test", "--plan", join(directory, "reviewed.json"), "--approve", "a".repeat(64)]);
    expect(otherRemote.err.join("")).toMatch(/was planned against https:\/\/cms\.example\.test/);
    expect(server.state.applyDigest).toBe("");

    // Past the access token's lifetime: a refresh whose answer is lost is repeated once, and the rotated pair is stored.
    server.state.failNextRefreshTransport = true;
    const later = () => Math.floor(Date.now() / 1000) + 3600;
    const published = await run(["publish", "--remote", ORIGIN, "--plan", join(directory, "reviewed.json"), "--approve", "a".repeat(64)], later);
    expect(published.exitCode).toBeUndefined();
    expect(JSON.parse(published.out.join(""))).toMatchObject({ ok: true, receipt: { status: "applied", publishedBy: "member-a" } });
    expect(server.calls.filter(call => call.url.endsWith("/oauth/token")).length).toBe(3);
    expect((await readCredentialFile(file, "linux")).credentials[ORIGIN]).toMatchObject({ accessToken: "zca_access_2", refreshToken: "zcr_refresh_2" });
    expect(published.out.join("") + published.err.join("")).not.toMatch(/zca_|zcr_/);
  });

  it("refreshes once on 401 invalid_token and deletes a dead connection on invalid_grant", async () => {
    const { server } = await loggedIn();
    await writeFile(join(directory, "source.json"), "{}");
    server.live.delete("zca_access_1");
    const proc = fakeProcess();
    await runHostedCli(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "r1.json")], { proc, fetch: server.fetcher, credentialFile: file });
    expect(proc.exitCode).toBeUndefined();
    server.live.clear();
    const dead = fakeProcess();
    await runHostedCli(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "r2.json")], { proc: dead, fetch: server.fetcher, credentialFile: file });
    expect(dead.err.join("")).toMatch(/connection to https:\/\/cms\.example\.test has ended/);
    expect((await readCredentialFile(file, "linux")).credentials).toEqual({});
  });

  it("shows the server's refusal message without control characters", async () => {
    const { server } = await loggedIn();
    await writeFile(join(directory, "source.json"), JSON.stringify({ gitSha: "refuse" }));
    const proc = fakeProcess();
    await runHostedCli(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "r.json")], { proc, fetch: server.fetcher, credentialFile: file });
    expect(proc.exitCode).toBe(2);
    expect(proc.err.join("")).toContain("(422 invalid-value). Title  [31mrepeats  the suffix");
    expect(proc.err.join("")).not.toMatch(/\p{Cc}(?!$)/u);
  });

  it("logs out by revoking the refresh token and deleting the credential", async () => {
    const { server } = await loggedIn();
    const proc = fakeProcess();
    await runHostedCli(["logout", "--origin", ORIGIN], { proc, fetch: server.fetcher, credentialFile: file });
    expect(JSON.parse(proc.out.join(""))).toEqual({ ok: true, origin: ORIGIN, revoked: true, deleted: true });
    expect(server.state.revoked).toEqual(["zcr_refresh_1"]);
    expect((await readCredentialFile(file, "linux")).credentials).toEqual({});
  });

  it("refuses a refresh write into a directory that became a Git work tree, and logout there too", async () => {
    const { server } = await loggedIn();
    await writeFile(join(directory, "source.json"), "{}");
    // The directory turns into a work tree while the refresh is in flight: the rotated tokens must not be written.
    server.state.onRefresh = async () => { await mkdir(join(directory, ".git")); server.state.onRefresh = undefined; };
    const later = () => Math.floor(Date.now() / 1000) + 3600;
    const proc = fakeProcess();
    await runHostedCli(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "r.json")], { proc, fetch: server.fetcher, credentialFile: file, now: later });
    expect([proc.exitCode, proc.err.join("")]).toEqual([2, expect.stringMatching(/inside the Git work tree/)]);
    expect(await readFile(file, "utf8")).not.toMatch(/zca_access_2|zcr_refresh_2/);
    expect(server.calls.filter(call => call.url.endsWith("/oauth/token")).length).toBe(2);
    const before = await readFile(file, "utf8");
    const out = fakeProcess();
    await runHostedCli(["logout", "--origin", ORIGIN], { proc: out, fetch: server.fetcher, credentialFile: file });
    expect([out.exitCode, out.err.join("")]).toEqual([2, expect.stringMatching(/inside the Git work tree/)]);
    expect(server.state.revoked).toEqual([]);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("checks the receipt's digest and says who published an already-applied digest", async () => {
    const { server } = await loggedIn();
    await writeFile(join(directory, "source.json"), JSON.stringify({ gitSha: "1".repeat(40), providers: [] }));
    const run = async (argv: string[]) => { const proc = fakeProcess(); await runHostedCli(argv, { proc, fetch: server.fetcher, credentialFile: file }); return proc; };
    await run(["plan", "--remote", ORIGIN, "--source", join(directory, "source.json"), "--output", join(directory, "reviewed.json")]);
    const publish = () => run(["publish", "--remote", ORIGIN, "--plan", join(directory, "reviewed.json"), "--approve", "a".repeat(64)]);
    server.state.receipt = () => ({ status: "applied", digest: "c".repeat(64), publishedBy: "member-a" });
    const mismatched = await publish();
    expect([mismatched.exitCode, mismatched.err.join("")]).toEqual([2, expect.stringMatching(/receipt for a different digest/)]);
    expect(mismatched.out.join("")).toBe("");
    server.state.receipt = digest => ({ status: "already-applied", digest, publishedBy: "member-b" });
    const already = await publish();
    expect(already.exitCode).toBeUndefined();
    expect(already.err.join("")).toContain("already-applied (published by member-b). This digest was already published by member-b; nothing new was written.");
    expect(JSON.parse(already.out.join(""))).toMatchObject({ ok: true, status: "already-applied", publishedBy: "member-b" });
    server.state.receipt = digest => ({ status: "up-to-date", digest, publishedBy: "member-a" });
    expect((await publish()).err.join("")).toMatch(/up-to-date \(published by member-a\)\. The remote store already matches this plan/);
    server.state.receipt = digest => ({ status: "overwritten", digest });
    expect((await publish()).exitCode).toBe(2);
  });

  it("refuses to store credentials inside a repository", async () => {
    const proc = fakeProcess();
    await runHostedCli(["login", "--origin", ORIGIN, "--client", "composer-cli", "--no-open"], { proc, fetch: fakeServer().fetcher, credentialFile: join(repoRoot, "node_modules/.cache/zc-test/hosted-credentials.json") });
    expect([proc.exitCode, proc.err.join("")]).toEqual([2, expect.stringMatching(/inside the Git work tree/)]);
  });
});
