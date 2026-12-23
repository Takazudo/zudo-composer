// Node launcher code (never Worker runtime code): packages the headless Worker as Build Output from
// `cloudflare.config.ts`, then runs exactly that bundle with the configured Worker name, compatibility date and D1
// binding on the local workerd runtime. The trusted local-fixture JSON bindings are added here, at start, because
// they name loopback hosts only known once the server listens. Local only: nothing is deployed.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startWorkerArticleCms } from "../article-cms/worker-host.mjs";
import { packageHeadlessWorker } from "./package.mjs";

/** The prepared Worker as Build Output describes it: its bundle bytes, name, compatibility date and D1 database. */
export async function readPackagedHeadlessWorker() {
  const output = await packageHeadlessWorker();
  const worker = output.workers.default;
  const { config } = worker;
  const d1 = Object.entries(config.env ?? {}).filter(([, binding]) => binding.type === "d1");
  if (d1.length !== 1 || d1[0][0] !== "DB") throw new Error("The headless Worker config must declare exactly one D1 binding named DB");
  if (Object.values(config.env).some(binding => binding.dev?.remote)) throw new Error("Remote bindings are refused: this host runs only against local D1 state.");
  const script = await readFile(join(worker.bundleDir, config.manifest.mainModule), "utf8");
  return { output, script, name: config.name, compatibilityDate: config.compatibilityDate, databaseId: d1[0][1].id ?? d1[0][1].name };
}

/** Start the headless host on `directory` from its Build Output; options are startWorkerArticleCms's. */
export async function startHeadlessHost(options) {
  const { script, name, compatibilityDate, databaseId } = await readPackagedHeadlessWorker();
  return startWorkerArticleCms({ ...options, entry: "headless", worker: { script, name, compatibilityDate, databaseId } });
}
