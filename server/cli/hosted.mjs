// @ts-check
// `zudo-composer hosted <verb>`: sign in to a hosted Composer installation as a team member (OAuth 2.1 Authorization
// Code + PKCE S256 with a one-shot loopback listener on 127.0.0.1, RFC 8252) and send a reviewed publish plan to its
// publish endpoint. Tokens live only in a private per-user file (0600, directory 0700) outside every Git work tree;
// they are never printed, logged or passed on a command line. Network only: no host project, config or CMS state.
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lstat, link, mkdir, open, readFile, realpath, rename, rm, chmod, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";

export const HOSTED_USAGE = `Usage: zudo-composer hosted <verb> [options]

Verbs:
  login    Sign in through the browser and store a private credential.
           --origin <https origin>  The installation (http://127.0.0.1:<port> only for local tests).
           --client <id>            The registered app client, e.g. composer-cli.
           --project <id>           Optional: the project this client belongs to (recorded only).
           --resource <path>        The publish endpoint base path (default /api/publish).
           --scope <scopes>         Space-separated scopes to request (default "publish").
           --no-open                Print the sign-in URL without opening a browser.
           --timeout <seconds>      How long to wait for the browser (default 300).
  logout   Revoke the stored connection and delete it.  --origin <origin>
  plan     Plan a publish against the remote store and write the reviewed plan file.
           --remote <origin> --source <source.json> --output <reviewed-plan.json>
  publish  Apply a reviewed plan file with its approved digest.
           --remote <origin> --plan <reviewed-plan.json> --approve <digest>

Credentials: $XDG_CONFIG_HOME/zudo-composer/hosted-credentials.json (default
~/.config/zudo-composer/; %APPDATA%\\zudo-composer on Windows), mode 0600,
refused inside a Git work tree. Tokens are never printed.
`;

const REVIEWED_KIND = "zudo-composer-reviewed-publish";
const SCOPES = ["read", "propose", "publish"];
const PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/;
const FETCH_TIMEOUT_MS = 30_000;
const REFRESH_MARGIN_SECONDS = 30;
// Longer than any hold: a refresh holds the lock for at most two FETCH_TIMEOUT_MS requests plus local file writes.
const LOCK_STALE_MS = 5 * 60_000;
const LOCK_WAIT_MS = 15_000;

/** A hosted-command failure whose message is safe to print (it never carries a token or code). */
export class HostedCliError extends Error {
  /** @param {string} message @param {number} [exitCode] */
  constructor(message, exitCode = 2) { super(message); this.name = "HostedCliError"; this.exitCode = exitCode; }
}
/** @param {string} message @returns {never} */
const fail = message => { throw new HostedCliError(message); };

/**
 * The canonical origin for an https origin, or a loopback `http://127.0.0.1:<port>` for local tests; else null.
 * @param {unknown} value @returns {string | null}
 */
export function validOrigin(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  if (url.protocol === "https:" && url.hostname) return url.origin;
  if (url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port) return url.origin;
  return null;
}

/**
 * @param {string[]} argv
 * @returns {{ help: true } | { error: string } | { verb: "login" | "logout" | "plan" | "publish", options: Record<string, string | boolean> }}
 */
export function parseHostedArguments(argv) {
  const [verb, ...rest] = argv;
  if (verb === undefined || verb === "--help" || verb === "-h" || verb === "help") return { help: true };
  /** @type {Record<string, string[]>} */
  const accepted = {
    login: ["--origin", "--client", "--project", "--resource", "--scope", "--timeout", "--no-open"],
    logout: ["--origin"], plan: ["--remote", "--source", "--output"], publish: ["--remote", "--plan", "--approve"],
  };
  if (!Object.hasOwn(accepted, verb)) return { error: `Unknown hosted verb "${verb}".` };
  /** @type {Record<string, string | boolean>} */
  const options = {};
  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index];
    if (argument === "--help" || argument === "-h") return { help: true };
    if (!accepted[verb].includes(argument)) return { error: `Unknown ${verb} option "${argument}".` };
    const key = argument.slice(2);
    if (Object.hasOwn(options, key)) return { error: `${argument} may be given only once.` };
    if (argument === "--no-open") { options[key] = true; continue; }
    const value = rest[++index];
    if (value === undefined || value === "" || value.startsWith("--")) return { error: `${argument} requires a value.` };
    options[key] = value;
  }
  const required = { login: ["origin", "client"], logout: ["origin"], plan: ["remote", "source", "output"], publish: ["remote", "plan", "approve"] }[verb] ?? [];
  for (const key of required) if (options[key] === undefined) return { error: `${verb} requires --${key}.` };
  for (const key of ["origin", "remote"]) if (typeof options[key] === "string") {
    const origin = validOrigin(options[key]);
    if (!origin) return { error: `--${key} must be an https origin (or http://127.0.0.1:<port> for local tests) without a path.` };
    options[key] = origin;
  }
  if (typeof options.client === "string" && !/^[\w.-]{1,100}$/.test(options.client)) return { error: "--client must be a registered client id." };
  if (typeof options.project === "string" && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(options.project)) return { error: "--project must be a project id." };
  if (typeof options.resource === "string" && !PATH.test(options.resource)) return { error: "--resource must be an absolute path without a trailing slash." };
  if (typeof options.scope === "string" && !options.scope.split(" ").every(scope => SCOPES.includes(scope))) return { error: `--scope accepts ${SCOPES.join(", ")}.` };
  if (typeof options.timeout === "string" && (!/^\d{1,4}$/.test(options.timeout) || Number(options.timeout) < 10 || Number(options.timeout) > 3600)) return { error: "--timeout must be 10 to 3600 seconds." };
  if (typeof options.approve === "string" && !/^[A-Za-z0-9_-]{16,200}$/.test(options.approve)) return { error: "--approve must be the reviewed plan digest." };
  return { verb: /** @type {"login" | "logout" | "plan" | "publish"} */ (verb), options };
}

// ---------------------------------------------------------------------------------------------------------------
// The private credential file.

/**
 * Where credentials live for this user: `$XDG_CONFIG_HOME/zudo-composer` (absolute values only), else
 * `~/.config/zudo-composer`, or `%APPDATA%\zudo-composer` on Windows.
 * @param {Record<string, string | undefined>} env @param {string} platform @param {string} [home]
 */
export function credentialPath(env, platform, home = homedir()) {
  const base = platform === "win32" && env.APPDATA && isAbsolute(env.APPDATA) ? env.APPDATA
    : env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, ".config");
  return join(base, "zudo-composer", "hosted-credentials.json");
}

/** Refuse a credential directory inside any Git work tree (a `.git` entry in it or an ancestor). @param {string} directory */
export async function assertOutsideWorkTree(directory) {
  let existing = resolve(directory);
  for (;;) {
    try { await stat(existing); break; } catch { const parent = dirname(existing); if (parent === existing) break; existing = parent; }
  }
  let current = await realpath(existing);
  for (;;) {
    const found = await lstat(join(current, ".git")).then(() => true, () => false);
    if (found) fail(`Refusing to store credentials inside the Git work tree at ${current}. Set XDG_CONFIG_HOME to a private directory outside every repository.`);
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

/** @param {string} directory @param {string} platform */
async function ensurePrivateDirectory(directory, platform) {
  await assertOutsideWorkTree(directory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) fail(`${directory} must be a real directory.`);
  if (platform !== "win32") {
    if (typeof process.getuid === "function" && info.uid !== process.getuid()) fail(`${directory} belongs to another user.`);
    if (info.mode & 0o077) await chmod(directory, 0o700);
  }
}

/** @typedef {{ client: string, project: string | null, scope: string, resource: string, issuer: string, tokenEndpoint: string, revocationEndpoint: string | null, accessToken: string, accessExpires: number, refreshToken: string, updated: string }} StoredCredential */
/** @typedef {{ version: 1, credentials: Record<string, StoredCredential> }} CredentialFile */

/**
 * @param {string} path @param {string} platform @param {{ uid?: number | undefined }} [owner] the expected owner (default: this process)
 * @returns {Promise<CredentialFile>}
 */
export async function readCredentialFile(path, platform, { uid = typeof process.getuid === "function" ? process.getuid() : undefined } = {}) {
  let info;
  try { info = await lstat(path); } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return { version: 1, credentials: {} };
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) fail(`${path} must be a regular file.`);
  if (platform !== "win32" && uid !== undefined && info.uid !== uid) fail(`${path} belongs to another user; refusing to read it.`);
  if (platform !== "win32" && (info.mode & 0o077)) fail(`${path} is readable by other users; it must be mode 0600. Fix its permissions or log in again after deleting it.`);
  let parsed;
  try { parsed = JSON.parse(await readFile(path, "utf8")); } catch { fail(`${path} is not a valid credential file.`); }
  if (!parsed || parsed.version !== 1 || !parsed.credentials || typeof parsed.credentials !== "object") fail(`${path} is not a valid credential file.`);
  return parsed;
}

/** Atomic replace: a fresh 0600 file in the same private directory, then rename. @param {string} path @param {CredentialFile} data */
export async function writeCredentialFile(path, data) {
  const temporary = join(dirname(path), `.hosted-credentials.${randomBytes(8).toString("hex")}.tmp`);
  try {
    const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`); await handle.sync(); } finally { await handle.close(); }
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

/**
 * Every credential write goes through here: the directory is rechecked (outside every Git work tree, private, ours)
 * right before the tokens are written, because it may have changed since the command started.
 * @param {string} path @param {string} platform @param {CredentialFile} data
 */
async function storeCredentialFile(path, platform, data) {
  await ensurePrivateDirectory(dirname(path), platform);
  await writeCredentialFile(path, data);
}

/** @param {string} path @returns {Promise<string | null>} */
const readLockOwner = path => readFile(path, "utf8").then(text => text, () => null);

/**
 * Run `work` holding an exclusive lock file next to the credentials, so two commands never rotate one refresh token
 * at once (the second would look like token theft and end the connection). The lock file holds this command's owner
 * token (pid and a random value); a lock older than `staleMs` is treated as abandoned.
 * @template T @param {string} path @param {() => Promise<T>} work @param {{ waitMs?: number, staleMs?: number }} [timing]
 * @returns {Promise<T>}
 */
export async function withCredentialLock(path, work, { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = {}) {
  const lock = `${path}.lock`;
  const owner = `${process.pid}:${randomBytes(16).toString("hex")}\n`;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const handle = await open(lock, "wx", 0o600);
      try { await handle.writeFile(owner); } finally { await handle.close(); }
      break;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") throw error;
      const age = await stat(lock).then(info => Date.now() - info.mtimeMs, () => 0);
      if (age > staleMs) { await breakStaleLock(lock); continue; }
      if (Date.now() > deadline) fail(`Another zudo-composer hosted command holds ${lock}.`);
      await new Promise(done => globalThis.setTimeout(done, 100));
    }
  }
  try { return await work(); } finally {
    // Only our own lock is removed: if it was broken as stale and taken by another command, that one keeps it.
    if (await readLockOwner(lock) === owner) await rm(lock, { force: true });
  }
}

/**
 * Remove a stale lock without taking a fresh one by mistake: move it aside atomically (only one breaker wins), and
 * put it back if what was moved is no longer the lock that was judged stale.
 * @param {string} lock
 */
async function breakStaleLock(lock) {
  const judged = await readLockOwner(lock);
  const aside = `${lock}.${randomBytes(8).toString("hex")}.stale`;
  try { await rename(lock, aside); } catch { return; }
  try {
    if (await readLockOwner(aside) !== judged) await link(aside, lock).catch(() => undefined);
  } finally { await rm(aside, { force: true }); }
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP helpers. Bodies from the server are summarized to their OAuth `error` / Composer `error.code`, never echoed.

/** @param {typeof fetch} fetcher @param {string} url @param {RequestInit} [init] */
async function request(fetcher, url, init = {}) {
  return fetcher(url, { ...init, redirect: "error", signal: globalThis.AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}
/** @param {Response} response @returns {Promise<any>} */
async function json(response) {
  try { return await response.json(); } catch { return null; }
}
/** @param {unknown} value */
const safeWord = value => typeof value === "string" && /^[a-z0-9_-]{1,64}$/i.test(value) ? value : "unexpected answer";
const form = (/** @type {Record<string, string>} */ values) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new globalThis.URLSearchParams(values).toString() });

/** @param {typeof fetch} fetcher @param {string} origin @param {string} resource */
async function discover(fetcher, origin, resource) {
  const resourceResponse = await request(fetcher, `${origin}/.well-known/oauth-protected-resource${resource}`, { headers: { accept: "application/json" } });
  const resourceMetadata = resourceResponse.ok ? await json(resourceResponse) : null;
  if (!resourceMetadata || resourceMetadata.resource !== origin + resource) fail(`${origin} does not offer ${resource} as an OAuth-protected resource (${resourceResponse.status}).`);
  if (!Array.isArray(resourceMetadata.authorization_servers) || resourceMetadata.authorization_servers[0] !== origin) fail(`${origin}${resource} names a foreign authorization server; refusing.`);
  const serverResponse = await request(fetcher, `${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
  const server = serverResponse.ok ? await json(serverResponse) : null;
  const own = (/** @type {unknown} */ value) => typeof value === "string" && value.startsWith(`${origin}/`);
  if (!server || server.issuer !== origin || !own(server.authorization_endpoint) || !own(server.token_endpoint) || (server.revocation_endpoint !== undefined && !own(server.revocation_endpoint))) fail(`${origin} has no usable authorization-server metadata.`);
  if (!Array.isArray(server.code_challenge_methods_supported) || !server.code_challenge_methods_supported.includes("S256")) fail(`${origin} does not support PKCE S256.`);
  return { resourceUrl: /** @type {string} */ (resourceMetadata.resource), issuer: origin, authorizationEndpoint: /** @type {string} */ (server.authorization_endpoint),
    tokenEndpoint: /** @type {string} */ (server.token_endpoint), revocationEndpoint: /** @type {string | null} */ (server.revocation_endpoint ?? null) };
}

/** @param {string} a @param {string} b */
function sameSecret(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * A one-shot loopback listener on 127.0.0.1 (never another interface) for the authorization response. Other paths
 * get 404. A `/callback` without this sign-in's state (another tab, a stale or forged request) gets 400 and is ignored,
 * so it cannot cancel the sign-in; the first `/callback` carrying the matching state settles it (a code, or a refusal
 * such as `error=access_denied` or a foreign issuer) and the listener closes. Otherwise it ends at the timeout.
 * @param {{ state: string, issuer: string, timeoutMs: number }} options
 */
export async function startLoopbackReceiver({ state, issuer, timeoutMs }) {
  /** @type {(value: { code: string }) => void} */ let settle = () => undefined;
  /** @type {(error: Error) => void} */ let reject = () => undefined;
  const result = new Promise((done, failed) => { settle = done; reject = failed; });
  result.catch(() => undefined);
  let finished = false, ignored = 0;
  const page = (/** @type {import("node:http").ServerResponse} */ response, /** @type {number} */ status, /** @type {string} */ text) => response.writeHead(status, {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'", connection: "close",
  }).end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>zudo-composer</title><p>${text}</p></html>`);
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
    if (finished || incoming.method !== "GET" || url.pathname !== "/callback") { page(response, 404, "Not found."); return; }
    const params = url.searchParams;
    if (!sameSecret(params.get("state") ?? "", state)) { ignored++; page(response, 400, "This is not the sign-in the terminal is waiting for."); return; }
    finished = true;
    const done = (/** @type {Error | null} */ error, /** @type {string} */ code = "") => {
      page(response, error ? 400 : 200, error ? "Sign-in did not complete. Return to the terminal." : "Signed in. You can close this tab and return to the terminal.");
      close();
      if (error) reject(error); else settle({ code });
    };
    if (params.get("iss") !== issuer) return done(new HostedCliError("The authorization response came from a different issuer; nothing was stored."));
    if (params.has("error")) return done(new HostedCliError(`Sign-in was not approved (${safeWord(params.get("error"))}).`));
    const code = params.get("code");
    if (!code) return done(new HostedCliError("The authorization response carried no code."));
    done(null, code);
  });
  server.on("connection", socket => socket.setTimeout(10_000, () => socket.destroy()));
  await new Promise((ready, failed) => { server.once("error", failed); server.listen(0, "127.0.0.1", () => ready(undefined)); });
  const address = server.address();
  if (!address || typeof address === "string") fail("The loopback listener has no port.");
  const timer = globalThis.setTimeout(() => { if (!finished) { finished = true; close(); reject(new HostedCliError(`Timed out waiting for the browser sign-in${ignored ? ` (${ignored} callback${ignored === 1 ? "" : "s"} with a different state were ignored)` : ""}; nothing was stored.`)); } }, timeoutMs);
  function close() { globalThis.clearTimeout(timer); server.close(); server.closeAllConnections(); }
  return { redirectUri: `http://127.0.0.1:${address.port}/callback`, result: /** @type {Promise<{ code: string }>} */ (result),
    cancel() { if (!finished) { finished = true; close(); reject(new HostedCliError("Sign-in was cancelled.")); } } };
}

/**
 * The browser opener for this platform, run without a shell: `open` on macOS, `rundll32` on Windows, `xdg-open` from
 * an absolute PATH entry on a Linux desktop. Null when none is safe to use; the URL is printed either way.
 * @param {string} platform @param {Record<string, string | undefined>} env
 * @returns {Promise<{ command: string, args: string[] } | null>}
 */
export async function findBrowserOpener(platform, env) {
  if (platform === "darwin") return { command: "/usr/bin/open", args: [] };
  if (platform === "win32") return env.SystemRoot && isAbsolute(env.SystemRoot) ? { command: join(env.SystemRoot, "System32", "rundll32.exe"), args: ["url.dll,FileProtocolHandler"] } : null;
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
  for (const directory of (env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, "xdg-open");
    if (await stat(candidate).then(info => info.isFile() && (info.mode & 0o111) !== 0, () => false)) return { command: candidate, args: [] };
  }
  return null;
}

/**
 * Start a browser opener found by `findBrowserOpener` (a fixed system path, never a shell) with the sign-in URL as
 * one argument, detached and silent; failures are ignored because the URL was already printed.
 * @param {string} command @param {string[]} args @param {string} url
 */
function launchBrowser(command, args, url) {
  const child = spawn(command, [...args, url], { stdio: "ignore", detached: true, shell: false });
  child.on("error", () => undefined);
  child.unref();
}

// ---------------------------------------------------------------------------------------------------------------
// Commands.

/**
 * @typedef {{ stdout: { write(value: string): unknown }, stderr: { write(value: string): unknown }, exitCode?: number | undefined, platform: string, env: Record<string, string | undefined> }} HostedProcess
 * @typedef {{ proc?: HostedProcess, fetch?: typeof fetch, openBrowser?: (url: string) => void | Promise<void>, now?: () => number, credentialFile?: string }} HostedDeps
 */

/** @param {string[]} argv @param {HostedDeps} [deps] */
export async function runHostedCli(argv, deps = {}) {
  const proc = deps.proc ?? /** @type {HostedProcess} */ (/** @type {unknown} */ (process));
  const parsed = parseHostedArguments(argv);
  if ("help" in parsed) { proc.stdout.write(HOSTED_USAGE); return; }
  if ("error" in parsed) { proc.stderr.write(`[zudo-composer] ${parsed.error}\n\n${HOSTED_USAGE}`); proc.exitCode = 1; return; }
  const context = {
    proc, fetch: deps.fetch ?? globalThis.fetch, now: deps.now ?? (() => Math.floor(Date.now() / 1000)),
    path: deps.credentialFile ?? credentialPath(proc.env, proc.platform), openBrowser: deps.openBrowser,
  };
  try {
    const output = parsed.verb === "login" ? await login(context, parsed.options) : parsed.verb === "logout" ? await logout(context, parsed.options)
      : parsed.verb === "plan" ? await plan(context, parsed.options) : await publish(context, parsed.options);
    proc.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  } catch (error) {
    const message = error instanceof HostedCliError ? error.message
      : error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "The installation did not answer in time."
      : error instanceof TypeError ? "The installation could not be reached." : "The hosted command failed unexpectedly.";
    proc.stderr.write(`[zudo-composer] hosted ${parsed.verb}: ${message}\n`);
    proc.exitCode = error instanceof HostedCliError ? error.exitCode : 2;
  }
}

/** @typedef {{ proc: HostedProcess, fetch: typeof fetch, now: () => number, path: string, openBrowser?: (url: string) => void | Promise<void> }} Context */

/** @param {Context} context @param {Record<string, string | boolean>} options */
async function login(context, options) {
  const origin = /** @type {string} */ (options.origin), client = /** @type {string} */ (options.client);
  const resource = typeof options.resource === "string" ? options.resource : "/api/publish";
  const scope = typeof options.scope === "string" ? options.scope : "publish";
  await ensurePrivateDirectory(dirname(context.path), context.proc.platform);
  await readCredentialFile(context.path, context.proc.platform);
  const metadata = await discover(context.fetch, origin, resource);
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const receiver = await startLoopbackReceiver({ state, issuer: metadata.issuer, timeoutMs: (typeof options.timeout === "string" ? Number(options.timeout) : 300) * 1000 });
  try {
    const authorize = new URL(metadata.authorizationEndpoint);
    for (const [key, value] of Object.entries({ response_type: "code", client_id: client, redirect_uri: receiver.redirectUri, scope, resource: metadata.resourceUrl, state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })) authorize.searchParams.set(key, value);
    context.proc.stderr.write(`[zudo-composer] Open this address to sign in and approve access, then return here:\n${authorize.href}\n`);
    if (!options["no-open"]) {
      const opener = context.openBrowser ?? (async (/** @type {string} */ url) => {
        const found = await findBrowserOpener(context.proc.platform, context.proc.env);
        if (!found) return;
        launchBrowser(found.command, found.args, url);
      });
      await Promise.resolve(opener(authorize.href)).catch(() => undefined);
    }
    const { code } = await receiver.result;
    const answer = await request(context.fetch, metadata.tokenEndpoint, form({ grant_type: "authorization_code", client_id: client, redirect_uri: receiver.redirectUri, code, code_verifier: verifier, resource: metadata.resourceUrl }));
    const tokens = await json(answer);
    if (!answer.ok || !tokens || typeof tokens.access_token !== "string" || typeof tokens.refresh_token !== "string" || !Number.isSafeInteger(tokens.expires_in)) {
      fail(`The code exchange was refused (${answer.status} ${safeWord(tokens?.error)}); nothing was stored.`);
    }
    const now = context.now();
    /** @type {StoredCredential} */
    const credential = { client, project: typeof options.project === "string" ? options.project : null, scope: typeof tokens.scope === "string" ? tokens.scope : scope, resource,
      issuer: metadata.issuer, tokenEndpoint: metadata.tokenEndpoint, revocationEndpoint: metadata.revocationEndpoint,
      accessToken: tokens.access_token, accessExpires: now + tokens.expires_in, refreshToken: tokens.refresh_token, updated: new Date(now * 1000).toISOString() };
    await withCredentialLock(context.path, async () => {
      const file = await readCredentialFile(context.path, context.proc.platform);
      file.credentials[origin] = credential;
      await storeCredentialFile(context.path, context.proc.platform, file);
    });
    return { ok: true, origin, client, project: credential.project, scope: credential.scope, connectionStored: context.path };
  } finally { receiver.cancel(); }
}

/** @param {Context} context @param {Record<string, string | boolean>} options */
async function logout(context, options) {
  const origin = /** @type {string} */ (options.origin);
  await ensurePrivateDirectory(dirname(context.path), context.proc.platform);
  return withCredentialLock(context.path, async () => {
    const file = await readCredentialFile(context.path, context.proc.platform);
    const credential = file.credentials[origin];
    if (!credential) return { ok: true, origin, revoked: false, deleted: false };
    let revoked = false;
    if (credential.revocationEndpoint) {
      try { revoked = (await request(context.fetch, credential.revocationEndpoint, form({ token: credential.refreshToken, token_type_hint: "refresh_token", client_id: credential.client }))).ok; }
      catch { revoked = false; }
    }
    delete file.credentials[origin];
    await storeCredentialFile(context.path, context.proc.platform, file);
    return { ok: true, origin, revoked, deleted: true };
  });
}

/**
 * The stored credential for `origin` with a usable access token, refreshed (and its rotated refresh token stored)
 * when it is close to expiry or `force` is set. A refresh whose answer was lost is repeated once with the same
 * refresh token: the server answers the same successor pair while neither new token has been used.
 * @param {Context} context @param {string} origin @param {boolean} [force]
 */
async function freshCredential(context, origin, force = false) {
  return withCredentialLock(context.path, async () => {
    const file = await readCredentialFile(context.path, context.proc.platform);
    const credential = file.credentials[origin];
    if (!credential) fail(`Not signed in to ${origin}. Run: zudo-composer hosted login --origin ${origin} --client <id>`);
    if (!force && credential.accessExpires - REFRESH_MARGIN_SECONDS > context.now()) return credential;
    // Refuse before rotating: a rotated refresh token that cannot be stored would end the connection.
    await ensurePrivateDirectory(dirname(context.path), context.proc.platform);
    const body = form({ grant_type: "refresh_token", client_id: credential.client, refresh_token: credential.refreshToken });
    let answer;
    try { answer = await request(context.fetch, credential.tokenEndpoint, body); }
    catch { answer = await request(context.fetch, credential.tokenEndpoint, body); }
    const tokens = await json(answer);
    if (answer.status === 400 && tokens?.error === "invalid_grant") {
      delete file.credentials[origin];
      await storeCredentialFile(context.path, context.proc.platform, file);
      fail(`The connection to ${origin} has ended (revoked, expired or no longer a member); the stored credential was deleted. Sign in again.`);
    }
    if (!answer.ok || !tokens || typeof tokens.access_token !== "string" || typeof tokens.refresh_token !== "string" || !Number.isSafeInteger(tokens.expires_in)) fail(`Refreshing the connection failed (${answer.status} ${safeWord(tokens?.error)}).`);
    const now = context.now();
    const next = { ...credential, accessToken: tokens.access_token, refreshToken: tokens.refresh_token, accessExpires: now + tokens.expires_in,
      scope: typeof tokens.scope === "string" ? tokens.scope : credential.scope, updated: new Date(now * 1000).toISOString() };
    file.credentials[origin] = next;
    await storeCredentialFile(context.path, context.proc.platform, file);
    return next;
  });
}

/**
 * POST JSON to the publish endpoint with the bearer token. A 401 `invalid_token` (an access token that expired in
 * flight) is answered by one refresh and one repeat: the endpoint refuses before acting, so the repeat is safe.
 * @param {Context} context @param {string} origin @param {"plan" | "apply"} action @param {unknown} payload
 */
async function callEndpoint(context, origin, action, payload) {
  const body = JSON.stringify(payload);
  let credential = await freshCredential(context, origin);
  for (let attempt = 0; ; attempt++) {
    const response = await request(context.fetch, `${origin}${credential.resource}/${action}`, { method: "POST", body,
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${credential.accessToken}` } });
    const answer = await json(response);
    if (response.status === 401 && attempt === 0 && /error="invalid_token"/.test(response.headers.get("www-authenticate") ?? "")) { credential = await freshCredential(context, origin, true); continue; }
    if (response.status === 401) fail(`${origin} refused the stored credential (401): the connection or membership has ended. Sign in again.`);
    if (response.status === 403) fail(`${origin} refused the request (403 ${safeWord(answer?.error?.code ?? answer?.error)}): this connection lacks the scope for ${action}.`);
    if (!response.ok || !answer || answer.ok !== true) {
      const error = answer?.error && typeof answer.error === "object" ? answer.error : null;
      // The server's reviewer-facing message, without control characters (no terminal escape sequences).
      const message = typeof error?.message === "string" ? ` ${Array.from(error.message.slice(0, 2000), character => /\p{Cc}/u.test(character) ? " " : character).join("")}` : "";
      fail(`${action === "plan" ? "Planning" : "Publishing"} was refused (${response.status} ${safeWord(error?.code ?? answer?.error)}).${message}`);
    }
    return answer;
  }
}

/** @param {string} path */
async function readJsonFile(path) {
  let text;
  try { text = await readFile(resolve(path), "utf8"); } catch { fail(`Cannot read ${path}.`); }
  try { return JSON.parse(text); } catch { fail(`${path} is not valid JSON.`); }
}

/** @param {Context} context @param {Record<string, string | boolean>} options */
async function plan(context, options) {
  const origin = /** @type {string} */ (options.remote);
  const source = await readJsonFile(/** @type {string} */ (options.source));
  const output = resolve(/** @type {string} */ (options.output));
  if (await stat(output).then(() => true, () => false)) fail(`${options.output} already exists; choose a new reviewed plan file.`);
  const { plan: remotePlan } = await callEndpoint(context, origin, "plan", { source });
  const handle = await open(output, "wx", 0o644);
  try { await handle.writeFile(`${JSON.stringify({ kind: REVIEWED_KIND, version: 1, remote: origin, source, plan: remotePlan }, null, 2)}\n`); } finally { await handle.close(); }
  return { ok: true, remote: origin, reviewedPlan: output, plan: remotePlan, approve: `zudo-composer hosted publish --remote ${origin} --plan ${JSON.stringify(output)} --approve ${remotePlan.digest}` };
}

/** @param {Context} context @param {Record<string, string | boolean>} options */
async function publish(context, options) {
  const origin = /** @type {string} */ (options.remote);
  const reviewed = await readJsonFile(/** @type {string} */ (options.plan));
  if (!reviewed || reviewed.kind !== REVIEWED_KIND || reviewed.version !== 1 || !reviewed.plan || typeof reviewed.plan.digest !== "string" || !reviewed.source) fail(`${options.plan} is not a reviewed plan file from \`zudo-composer hosted plan\`.`);
  if (reviewed.remote !== origin) fail(`${options.plan} was planned against ${safeOrigin(reviewed.remote)}, not ${origin}.`);
  if (reviewed.plan.digest !== options.approve) fail("The approved digest does not match the reviewed plan; nothing was sent.");
  const { receipt } = await callEndpoint(context, origin, "apply", { source: reviewed.source, digest: options.approve });
  if (!receipt || typeof receipt !== "object" || receipt.digest !== options.approve) fail("The installation answered a receipt for a different digest than the one approved; treat the outcome as unknown and plan again.");
  const status = safeWord(receipt.status);
  if (!["applied", "already-applied", "up-to-date"].includes(status)) fail(`The installation answered an unknown publish status (${status}).`);
  const publishedBy = typeof receipt.publishedBy === "string" && /^[\w.@-]{1,100}$/.test(receipt.publishedBy) ? receipt.publishedBy : null;
  if (status !== "applied") {
    const note = status === "up-to-date" ? "The remote store already matches this plan; nothing was written."
      : `This digest was already published${publishedBy ? ` by ${publishedBy}` : ""}; nothing new was written.`;
    context.proc.stderr.write(`[zudo-composer] hosted publish: ${status} (published by ${publishedBy ?? "unknown"}). ${note}\n`);
    return { ok: true, remote: origin, status, publishedBy, note, receipt };
  }
  return { ok: true, remote: origin, status, publishedBy, receipt };
}
/** @param {unknown} value */
const safeOrigin = value => validOrigin(value) ?? "another installation";
