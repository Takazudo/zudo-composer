// Reference host for the teams console: a Worker that mounts `zudo-composer/hosted-teams/console`, served by local
// workerd (Miniflare) with local D1 on a loopback port. MAIL is an in-memory sink, Google is simulated, and every other
// outbound request from the Worker is blocked and recorded. No Cloudflare account, remote binding or deployment.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { Miniflare } from "miniflare";
import { applyTeamsMigrations } from "zudo-composer/hosted-teams";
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
const teamsConsole = createTeamsConsole({
  stylesheet, projectCreation: "founders", bootstrapProject: { id: "pinsel", name: "Pinsel" },
});
// Consent, OAuth errors and Connected apps in the console's look; the authorization server keeps its own headers and CSP.
const oauth = createOAuthServer({ resources: [{ path: "${APP_RESOURCE_PATH}", projectId: "pinsel", scopes: ["read", "propose"] }], ...teamsConsole.oauthPages });
export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === "/ready") return readinessResponse(request, env);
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
 * @param {{ port: number, bootstrapEmail: string, directory?: string }} options
 */
export async function startConsoleHost({ port, bootstrapEmail, directory }) {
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
          MAIL: { type: "fetcher", handler: request => mail.binding.fetch(request) },
          ...Object.fromEntries(Object.entries({
            AUTH_ORIGIN: origin, AUTH_SECRET: SECRET, BOOTSTRAP_EMAIL: bootstrapEmail, APP_CLIENTS: JSON.stringify([APP_CLIENT]),
            GOOGLE_CLIENT_ID: GOOGLE.clientId, GOOGLE_CLIENT_SECRET: GOOGLE.clientSecret,
          }).map(([key, value]) => [key, { type: "text", value }])),
        },
      },
      dev: { outboundService: { type: "fetcher", handler: request => outbound.fetch(request) } },
    }],
  });
  const url = await runtime.ready;
  if (url.origin !== origin) throw new Error(`The host listens on ${url.origin}, expected ${origin}.`);
  await applyTeamsMigrations(await runtime.getD1Database("DB"));
  return {
    origin, mail, google, outbound,
    async dispose() { await runtime.dispose(); if (!directory) await rm(persist, { recursive: true, force: true }); },
  };
}
