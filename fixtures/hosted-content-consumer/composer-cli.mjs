// Proof-only Node helpers: run the installed `zudo-composer` CLI as a separate process and drive `hosted login` the
// way a member's browser would (open the printed authorization URL with their session, choose scopes on the consent
// page, follow the redirect to the CLI's loopback callback). Every byte the CLI prints is kept, so a proof can show
// that no token ever appears in its output.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The installed package's bin, found from its public export (the package root is three levels above it). */
export const COMPOSER_BIN = join(dirname(fileURLToPath(import.meta.resolve("zudo-composer/hosted-content"))), "../../bin/zudo-composer.mjs");

/** Start the CLI; resolves to `{ code, stdout, stderr }`. `onStderr` sees stderr as it arrives. */
export function startCli(args, { env, onStderr } = {}) {
  const child = spawn(process.execPath, [COMPOSER_BIN, ...args], { env: { PATH: process.env.PATH, HOME: env?.HOME ?? process.env.HOME, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; onStderr?.(stderr); });
  const done = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", code => resolve({ code, stdout, stderr })); });
  return { child, done };
}
export const runCli = (args, options) => startCli(args, options).done;

/**
 * `zudo-composer hosted login --no-open` as `browser`'s member: consent to `scopes` (a subset of what the CLI asked
 * for) and deliver the code to the loopback callback. Answers the CLI's result plus what the browser saw.
 */
export async function cliLogin({ origin, browser, env, client = "composer-cli", scope = "read publish", scopes = ["publish"], extra = [] }) {
  let found;
  const seen = new Promise(resolve => { found = resolve; });
  const cli = startCli(["hosted", "login", "--origin", origin, "--client", client, "--scope", scope, "--no-open", "--timeout", "60", ...extra], {
    env, onStderr: text => { const match = /(https?:\/\/\S+\/oauth\/authorize\?\S+)/.exec(text); if (match) found(match[1]); },
  });
  const authorizeUrl = await Promise.race([seen, cli.done.then(result => { throw new Error(`hosted login exited before printing the sign-in URL: ${result.stderr}`); })]);
  const authorize = new URL(authorizeUrl);
  const page = await browser.request(authorize.pathname + authorize.search);
  const consentHtml = await page.text();
  const consented = await browser.request(authorize.pathname + authorize.search, { method: "POST", form: { decision: "allow", scope: scopes } });
  const location = consented.headers.get("location") ?? "";
  // The browser follows the 303 to the CLI's loopback listener, without the site's cookie.
  const callback = location.startsWith("http://127.0.0.1:") ? await fetch(location, { redirect: "manual" }) : null;
  const result = await cli.done;
  return { ...result, authorize, consentStatus: page.status, consentHtml, consentedStatus: consented.status, location, callbackStatus: callback?.status ?? null, callbackBody: callback ? await callback.text() : "" };
}
