// @ts-check
// Local preview of one hosted-demo target through cf. `cf deploy --dry-run`
// stages the verified artifact as Build Output from cloudflare.config.ts, and
// Miniflare (cf's own local runtime) serves those staged assets with the
// target's asset routing and `_headers`. `--check` runs the production live
// checker against the loopback URL and exits. Nothing here talks to Cloudflare.
//
//   pnpm hosted-demo:preview --target <key> [--port <n>] [--check]

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { verifyLiveWithRetries } from "./live-check.mjs";
import { CLOUDFLARE_COMPATIBILITY_DATE, cloudflareWorkerConfig, resolveTarget } from "./targets.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const CF_BIN = resolve(root, "node_modules/.bin/cf");
const STAGED_WORKER = resolve(root, ".cloudflare/output/v1/workers/default");

/** @typedef {import("./targets.mjs").DeployTarget} DeployTarget */

/**
 * Stage the target's artifact as cf Build Output without any API request and
 * return the staged Worker config and asset directory.
 * @param {DeployTarget} target
 */
export async function stageWithCf(target) {
  await execFileAsync(CF_BIN, ["deploy", target.artifactDirectory, "--mode", target.cloudflareMode, "--dry-run"], {
    cwd: root,
    env: { ...process.env, NO_COLOR: "1", CF_SEND_TELEMETRY: "false" },
    maxBuffer: 8 * 1024 * 1024,
    timeout: 300_000,
  });
  const config = JSON.parse(await readFile(resolve(STAGED_WORKER, "worker.config.json"), "utf8"));
  // cf must have staged exactly the Worker settings targets.mjs declares.
  assert.deepEqual(config, cloudflareWorkerConfig(target), `cf staged unexpected Worker settings for ${target.key}`);
  return { config, assetsDirectory: resolve(STAGED_WORKER, "assets") };
}

/**
 * @param {{ target: DeployTarget, port?: number }} options
 */
export async function startPreview({ target, port = 0 }) {
  const { config, assetsDirectory } = await stageWithCf(target);
  // Miniflare 5 takes cf-shaped Worker configs; its v4 converter keeps the
  // assets-only router settings explicit here.
  const miniflare = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1",
    port,
    name: config.name,
    modules: true,
    // Assets-only Worker: the router never invokes this script.
    script: "export default { fetch() { return new Response(null, { status: 404 }); } };",
    compatibilityDate: CLOUDFLARE_COMPATIBILITY_DATE,
    assets: {
      directory: assetsDirectory,
      routerConfig: { has_user_worker: false },
      assetConfig: { not_found_handling: config.assets.notFoundHandling, html_handling: "auto-trailing-slash" },
    },
  }));
  const url = await miniflare.ready;
  return { url: url.toString().replace(/\/$/u, ""), dispose: () => miniflare.dispose() };
}

/** @param {string[]} argv */
function parseArguments(argv) {
  /** @type {{ target?: string, port?: number, check: boolean }} */
  const options = { check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--check") options.check = true;
    else if (arg === "--target") options.target = argv[++index];
    else if (arg === "--port") options.port = Number(argv[++index]);
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArguments(process.argv.slice(2));
  const target = resolveTarget(options.target ?? process.env.HOSTED_DEMO_TARGET);
  const artifact = await target.verifyArtifact({ directory: target.artifactDirectory });
  const preview = await startPreview({ target, port: options.port });
  console.log(`${target.key} (${target.workerName}) previews at ${preview.url}`);
  if (options.check) {
    try {
      const proof = await verifyLiveWithRetries({
        target,
        baseUrl: preview.url,
        artifactDirectory: target.artifactDirectory,
        expectedSourceRevision: artifact.manifest.sourceRevision,
        retryDelaysMs: [],
      });
      console.log(`${target.key} local cf preview passed: ${proof.routes.length} routes and ${proof.assets.length} assets.`);
    } finally {
      await preview.dispose();
    }
  }
}
