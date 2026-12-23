// @ts-check
// `pnpm test:browser:demos`: for each demo host package, serve its prepared
// `dist-site` (the static output its visitors get) on the shared demos port,
// crawl every compiled sitemap route plus one mock interaction, close the
// server, then move to the next demo. One demo at a time — like every other
// browser lane in this repository, this one owns a single machine-global port
// and none may run concurrently.
//
// The demos are source-owned hosts with a trusted document renderer, so the
// dev server serves no activated `/site`: the verified static artifact is the
// delivered site. `pnpm demo:build-sites` prepares it; a stale artifact fails
// `readVerifiedHostManifest` before any browser starts.

import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { readVerifiedHostManifest } from "./host-site-routes.mjs";
import { startHostedDemoStaticServer } from "./hosted-demo/static-server.mjs";

const root = resolve(import.meta.dirname, "..");

// Never one of the other browser lanes' ports.
const PORT = 4176;
const RESERVED_PORTS = [4173, 4174, 4175, 5173];
if (RESERVED_PORTS.includes(PORT)) throw new Error(`Demos lane port ${PORT} collides with an existing browser lane.`);

const DEMOS = ["sample", "webshop", "landing", "blog"];

/**
 * @param {string} command
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<number | null>}
 */
function run(command, args, env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", env });
    child.on("error", reject);
    child.on("close", (status) => resolveRun(status));
  });
}

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
let failed = false;

for (const name of DEMOS) {
  const packageRoot = join(root, "packages", `demo-${name}`);
  const { routes } = await readVerifiedHostManifest(packageRoot);
  const server = await startHostedDemoStaticServer({ directory: join(packageRoot, "dist-site"), port: PORT });
  try {
    console.log(`\n[demos-lane] demo-${name}: ${routes.length} routes to crawl on port ${PORT}.`);
    const env = { ...process.env, DEMOS_LANE_NAME: name, DEMOS_LANE_ROUTES: JSON.stringify(routes) };
    const status = await run(pnpm, ["exec", "playwright", "test", "--config", "playwright.demos.config.ts"], env);
    if (status !== 0) failed = true;
  } finally {
    await server.close();
  }
}
if (failed) process.exitCode = 1;
