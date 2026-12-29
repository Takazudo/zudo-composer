// Reference host for the teams console: a Worker that mounts `zudo-composer/hosted-teams/console`, served by local
// workerd (Miniflare) with local D1 on a loopback port. MAIL is an in-memory sink, Google is simulated, and every other
// outbound request from the Worker is blocked and recorded. No Cloudflare account, remote binding or deployment.
import { Buffer } from "node:buffer";
import { scrypt, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { Miniflare } from "miniflare";
import { applyTeamsMigrations, applyTeamsCredentialMigrations } from "zudo-composer/hosted-teams";
import { createMemoryMailSink, createRecordingOutbound, createSimulatedGoogle } from "zudo-composer/hosted-teams/testing";

export const GOOGLE = { clientId: "console-google-client", clientSecret: "console-google-secret" };
/** The synthetic registered app: a native-app loopback callback, which matches any port (RFC 8252 §7.3). */
export const APP_CLIENT = { id: "desk-agent", project: "pinsel", redirect: "http://127.0.0.1/callback", scopes: ["read", "propose"] };
export const APP_RESOURCE_PATH = "/mcp";
const SECRET = "console-fixture-secret-0123456789abcdefgh";

const WORKER = `
import { readinessResponse } from "zudo-composer/hosted-teams";
import { createTeamsConsole } from "zudo-composer/hosted-teams/console";
import { createOAuthServer } from "zudo-composer/hosted-teams/oauth";
import stylesheet from "zudo-composer/hosted-teams/console.css?raw";
function consoleFor(env) {
const passwords = env.KDF ? {
  mailPurpose: "password-set",
  hash: async (input, params) => (await env.KDF.fetch("https://kdf.test/hash", { method: "POST", body: JSON.stringify([input, params]) })).json(),
  verify: async (input, record) => (await env.KDF.fetch("https://kdf.test/verify", { method: "POST", body: JSON.stringify([input, record]) })).json(),
} : undefined;
const teamsConsole = createTeamsConsole({
  passwords, locale: env.LOCALE,
  stylesheet, projectCreation: "founders", bootstrapProject: { id: "pinsel", name: "Pinsel" },
});
// Consent, OAuth errors and Connected apps in the console's look; the authorization server keeps its own headers and CSP.
const oauth = createOAuthServer({ resources: [{ path: "${APP_RESOURCE_PATH}", projectId: "pinsel", scopes: ["read", "propose"] }], ...teamsConsole.oauthPages });
return { teamsConsole, oauth, passwords };
}
export default {
  async fetch(request, env, ctx) {
    const { teamsConsole, oauth, passwords } = consoleFor(env);
    if (new URL(request.url).pathname === "/ready") return readinessResponse(request, env, { passwords });
    return await oauth.handle(request, env) ?? teamsConsole.fetch(request, env, ctx);
  },
};
`;

/** Bundle the reference Worker from the packaged public entries with the repository's Vite (Rolldown). */
export async function bundleConsoleWorker() {
  const entry = "\0teams-console-worker.js";
  const result = await build({ configFile: false, root: import.meta.dirname, logLevel: "error",
    plugins: [{ name: "teams-console-entry", resolveId: id => id === entry ? entry : null, load: id => id === entry ? WORKER : null }],
    build: { write: false, target: "es2022", minify: false, ssr: true, rolldownOptions: { input: entry, output: { format: "es", codeSplitting: false } } },
    ssr: { noExternal: true, target: "webworker" } });
  const chunk = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === "chunk");
  const inputs = Object.keys(chunk.modules);
  if (!inputs.some(input => /server\/hosted-teams\/console\.mjs$/.test(input))) throw new Error("The Worker does not bundle the packaged console entry.");
  if (!inputs.some(input => /server\/hosted-teams\/oauth\.mjs$/.test(input))) throw new Error("The Worker does not bundle the packaged OAuth entry.");
  for (const input of inputs) if (/node:|preact|zudo-react|codemirror|zudo-composer\/src\//.test(input)) throw new Error(`Worker graph leak ${input}`);
  return chunk.code;
}

/**
 * Start the host on `127.0.0.1:<port>` with fresh local D1 and the migrations applied.
 * @param {{ port: number, bootstrapEmail: string, directory?: string, passwords?: boolean, locale?: string, enableGoogle?: boolean }} options
 */
export async function startConsoleHost({ port, bootstrapEmail, directory, passwords = false, locale = "en", enableGoogle = true }) {
  const persist = directory ?? await mkdtemp(join(tmpdir(), "hosted-teams-console-"));
  await rm(persist, { recursive: true, force: true });
  const origin = `http://127.0.0.1:${port}`;
  const mail = createMemoryMailSink();
  const google = await createSimulatedGoogle(GOOGLE);
  const outbound = createRecordingOutbound([google]);
  const runtime = new Miniflare({
    host: "127.0.0.1", port,
    resourcePersistencePath: persist,
    workers: [{
      config: {
        name: "hosted-teams-console", compatibilityDate: "2026-10-01",
        manifest: { mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm", contents: await bundleConsoleWorker() } } },
        env: {
          DB: { type: "d1", id: "hosted-teams-console" },
          ...(passwords ? { KDF: { type: "fetcher", handler: localKdf } } : {}),
          MAIL: { type: "fetcher", handler: async request => {
            const message = await request.clone().json();
            if (!passwords || message.purpose !== "password-set") return mail.binding.fetch(request);
            if (message.origin !== origin || !message.email.endsWith(".test")) return new globalThis.Response(null, { status: 400 });
            mail.messages.push(message);
            return new globalThis.Response(null, { status: 202 });
          } },
          ...Object.fromEntries(Object.entries({
            AUTH_ORIGIN: origin, AUTH_SECRET: SECRET, BOOTSTRAP_EMAIL: bootstrapEmail, APP_CLIENTS: JSON.stringify([APP_CLIENT]),
            LOCALE: locale, ...(enableGoogle ? { GOOGLE_CLIENT_ID: GOOGLE.clientId, GOOGLE_CLIENT_SECRET: GOOGLE.clientSecret } : {}),
          }).map(([key, value]) => [key, { type: "text", value }])),
        },
      },
      dev: { outboundService: { type: "fetcher", handler: request => outbound.fetch(request) } },
    }],
  });
  const url = await runtime.ready;
  if (url.origin !== origin) throw new Error(`The host listens on ${url.origin}, expected ${origin}.`);
  const db = await runtime.getD1Database("DB");
  await applyTeamsMigrations(db);
  if (passwords) await applyTeamsCredentialMigrations(db);
  return {
    origin, mail, google, outbound, db,
    async dispose() { await runtime.dispose(); if (!directory) await rm(persist, { recursive: true, force: true }); },
  };
}

// In-process Miniflare binding only. The portable Worker never imports Node or calls a remote KDF.
async function localKdf(request) {
  const [password, record] = await request.json();
  const { salt, N, r, p, version } = record;
  if (version !== "scrypt-v1" || N !== 16384 || r !== 8 || p !== 5 || !/^[a-f0-9]{32}$/.test(salt)) throw new Error("Invalid parameters");
  const key = await new Promise((resolve, reject) => scrypt(password, Buffer.from(salt, "hex"), 32, { N, r, p },
    (error, output) => error ? reject(error) : resolve(output)));
  return globalThis.Response.json(new URL(request.url).pathname === "/hash"
    ? key.toString("hex") : timingSafeEqual(key, Buffer.from(record.result, "hex")));
}
