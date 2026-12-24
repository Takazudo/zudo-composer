// Node launcher code (never Worker runtime code): packages the headless Worker as Build Output from
// `cloudflare.config.ts`, then runs exactly that bundle with the configured Worker name, compatibility date and its
// two D1 bindings (DB for hosted teams, CONTENT_DB for Hosted Content) on the local workerd runtime. The trusted
// local-fixture JSON bindings and the hosted-teams bindings (an in-memory MAIL sink, AUTH_ORIGIN, a synthetic
// AUTH_SECRET, BOOTSTRAP_EMAIL and synthetic registered APP_CLIENTS) are added here, at start, because they name the
// loopback origin only known once the server listens. Local only: nothing is deployed.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { applyTeamsMigrations } from "zudo-composer/hosted-teams";
import { createMemoryMailSink } from "zudo-composer/hosted-teams/testing";
import { startWorkerArticleCms } from "../article-cms/worker-host.mjs";
import { packageHeadlessWorker } from "./package.mjs";

export const HEADLESS_FOUNDER = "founder@headless.test";
export const HEADLESS_CALLBACK = "https://agent.example.test/oauth";
/** Synthetic registered clients, each bound to the Article project with one exact callback and its maximum scopes. */
export const HEADLESS_CLIENTS = Object.freeze([
  { id: "proof-agent", project: "article-cms", redirect: `${HEADLESS_CALLBACK}/agent`, scopes: ["read", "propose"] },
  { id: "proof-reader", project: "article-cms", redirect: `${HEADLESS_CALLBACK}/reader`, scopes: ["read"] },
  { id: "title-only-agent", project: "article-cms", redirect: `${HEADLESS_CALLBACK}/title-only`, scopes: ["read", "propose"] },
  { id: "content-reader", project: "article-cms", redirect: `${HEADLESS_CALLBACK}/content`, scopes: ["read"] },
  // The Composer CLI: a native app with a loopback callback (any port), for `zudo-composer hosted login` and remote publish.
  { id: "composer-cli", project: "article-cms", redirect: "http://127.0.0.1/callback", scopes: ["read", "publish"] },
]);

/** The prepared Worker as Build Output describes it: its bundle bytes, name, compatibility date and D1 databases. */
export async function readPackagedHeadlessWorker() {
  const output = await packageHeadlessWorker();
  const worker = output.workers.default;
  const { config } = worker;
  const d1 = Object.fromEntries(Object.entries(config.env ?? {}).filter(([, binding]) => binding.type === "d1").map(([name, binding]) => [name, binding.id ?? binding.name]));
  if (Object.keys(d1).sort().join() !== "CONTENT_DB,DB") throw new Error("The headless Worker config must declare exactly two D1 bindings: DB (hosted teams) and CONTENT_DB (Hosted Content)");
  if (Object.values(config.env).some(binding => binding.dev?.remote)) throw new Error("Remote bindings are refused: this host runs only against local D1 state.");
  const script = await readFile(join(worker.bundleDir, config.manifest.mainModule), "utf8");
  return { output, script, name: config.name, compatibilityDate: config.compatibilityDate, databaseId: d1.CONTENT_DB, teamsDatabaseId: d1.DB };
}

/**
 * Start the headless host on `directory` from its Build Output; options are startWorkerArticleCms's plus
 * `clients` (APP_CLIENTS) and `bootstrapEmail`. The hosted-teams migrations are applied to DB before it answers.
 * The returned `mail` sink holds sign-in codes: test evidence only.
 */
export async function startHeadlessHost({ clients = HEADLESS_CLIENTS, bootstrapEmail = HEADLESS_FOUNDER, ...options } = {}) {
  const { script, name, compatibilityDate, databaseId, teamsDatabaseId } = await readPackagedHeadlessWorker();
  const mail = createMemoryMailSink();
  // Synthetic per-run secret: never a real credential, never written anywhere.
  const secret = randomBytes(32).toString("base64url");
  const host = await startWorkerArticleCms({ ...options, entry: "headless", contentBinding: "CONTENT_DB", worker: { script, name, compatibilityDate, databaseId },
    extraBindings: origin => ({
      DB: { type: "d1", id: teamsDatabaseId },
      MAIL: { type: "fetcher", handler: request => mail.binding.fetch(request) },
      AUTH_ORIGIN: { type: "text", value: origin },
      AUTH_SECRET: { type: "text", value: secret },
      BOOTSTRAP_EMAIL: { type: "text", value: bootstrapEmail },
      APP_CLIENTS: { type: "text", value: JSON.stringify(clients) },
    }) });
  try { await applyTeamsMigrations(await host.database("DB")); }
  catch (error) { await host.close(); throw error; }
  return { ...host, mail, clients };
}
