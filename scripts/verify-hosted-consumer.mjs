// @ts-check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

const sha = process.argv[2];
assert.ok(sha, "Pass an exact reachable package-output SHA");
assert.match(sha, /^[a-f0-9]{40}$/, "Pass an exact reachable package-output SHA");
const root = resolve(import.meta.dirname, "..");
const consumer = resolve(process.argv[3] ?? join(root, ".artifacts/hosted-consumer"));
const noBrowser = process.argv.includes("--no-browser");
/** @type {{command: string, args: string[], cwd: string, outcome: string}[]} */
const commands = [];
/** @param {string} command @param {string[]} args @param {string} [cwd] */
function run(command, args, cwd = consumer) {
  try {
    const result = execFileSync(command, args, { cwd, stdio: "inherit" });
    commands.push({ command, args, cwd, outcome: "passed" });
    return result;
  } catch (error) {
    commands.push({ command, args, cwd, outcome: "failed" });
    throw error;
  }
}
/** @param {string | Buffer} bytes */
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
async function installedInventory() {
  const packageRoot = await realpath(join(consumer, "node_modules/zudo-composer"));
  /** @type {{path: string, bytes: number, executable: boolean, sha256: string}[]} */
  const files = [];
  /** @param {string} directory @param {string} [prefix] @returns {Promise<void>} */
  async function visit(directory, prefix = "") {
    for (const name of (await readdir(directory)).sort()) {
      // Dependency links are installer-owned, outside the delivered tool payload.
      if (!prefix && name === "node_modules") continue;
      const path = join(directory, name);
      /** @type {string} */
      const relative = prefix ? `${prefix}/${name}` : name;
      const stat = await lstat(path);
      if (stat.isDirectory()) await visit(path, relative);
      else {
        assert(stat.isFile(), `Unexpected non-file in delivered tool payload: ${relative}`);
        const bytes = await readFile(path);
        files.push({ path: relative, bytes: bytes.length, executable: !!(stat.mode & 0o111), sha256: digest(bytes) });
      }
    }
  }
  await visit(packageRoot);
  return { algorithm: "sha256", excludes: ["root node_modules (installer-owned dependency links)"],
    provenanceNormalization: "none; package.json and all shipped metadata are hashed verbatim",
    sha256: digest(JSON.stringify(files)), files };
}
run(process.execPath, [join(root, "scripts/install-hosted-consumer.mjs"), sha, consumer], root);
const inventory = await installedInventory();
await writeFile(join(consumer, "tool-payload-inventory.json"), JSON.stringify(inventory, null, 2) + "\n");
run("pnpm", ["exec", "zudo-composer", "--help"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.worker.json", "--pretty", "false"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.browser.json", "--pretty", "false"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.content-ai.json", "--pretty", "false"]);
run(process.execPath, ["content-ai-entries.mjs"]);
run(process.execPath, ["worker-proof.mjs"]);
run(process.execPath, ["browser-bundle-proof.mjs", join(consumer, "work/install-browser-bundle")]);
run(process.execPath, ["node-proof.mjs"]);
run(process.execPath, ["durable-proof.mjs"]);
run(process.execPath, ["browser-transport-proof.mjs", join(consumer, "work/install-browser-transport.sqlite"), join(consumer, "work/install-browser-transport")]);
run(process.execPath, ["render-proof.mjs", join(consumer, "work/install-render.sqlite")]);
run(process.execPath, ["publication-render-proof.mjs", join(consumer, "work/install-publication-render")]);
run(process.execPath, ["article-cms/ai-http-proof.mjs", join(consumer, "work/install-article-ai-http")]);
// Local Worker/D1 binding behavior: the shared runner and D1-specific faults against workerd's local D1, with runtime restarts.
run(process.execPath, ["d1-proof.mjs", join(consumer, "work/install-d1")]);
run(process.execPath, ["article-cms/worker-host-proof.mjs", join(consumer, "work/install-worker-host")]);
// Headless reference host: published read API and remote MCP (read/propose) on the local Worker runtime and D1.
run(process.execPath, ["headless/proof.mjs", join(consumer, "work/install-headless")]);
// Hosted teams: bootstrap, invitations, roles, revocation and Google on local workerd/D1 with simulated providers.
run(process.execPath, ["teams-proof.mjs", join(consumer, "work/install-teams")]);
// OAuth app access: discovery, PKCE consent subset, scoped MCP tools, refresh rotation/replay/reuse and revocations.
run(process.execPath, ["oauth-proof.mjs", join(consumer, "work/install-oauth")]);
// Remote reviewed publish: the installed CLI's hosted login (loopback PKCE), plan and publish; read-only and revoked members refused.
run(process.execPath, ["publish-proof.mjs", join(consumer, "work/install-publish")]);
await rm(join(consumer, "node_modules"), { recursive: true, force: true });
await rm(join(consumer, "renderer/node_modules"), { recursive: true, force: true });
run("pnpm", ["install", "--frozen-lockfile"]);
run("pnpm", ["install", "--frozen-lockfile"], join(consumer, "renderer"));
assert.deepEqual(await installedInventory(), inventory, "Frozen reinstall must preserve the complete delivered tool payload");
run("pnpm", ["exec", "zudo-composer", "--help"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.worker.json", "--pretty", "false"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.browser.json", "--pretty", "false"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.content-ai.json", "--pretty", "false"]);
run(process.execPath, ["content-ai-entries.mjs"]);
run(process.execPath, ["worker-proof.mjs"]);
run(process.execPath, ["browser-bundle-proof.mjs", join(consumer, "work/frozen-browser-bundle")]);
run(process.execPath, ["node-proof.mjs"]);
run(process.execPath, ["durable-proof.mjs"]);
run(process.execPath, ["browser-transport-proof.mjs", join(consumer, "work/frozen-browser-transport.sqlite"), join(consumer, "work/frozen-browser-transport")]);
run(process.execPath, ["render-proof.mjs", join(consumer, "work/frozen-render.sqlite")]);
run(process.execPath, ["publication-render-proof.mjs", join(consumer, "work/frozen-publication-render")]);
run(process.execPath, ["article-cms/ai-http-proof.mjs", join(consumer, "work/frozen-article-ai-http")]);
// Local Worker/D1 binding behavior: the shared runner and D1-specific faults against workerd's local D1, with runtime restarts.
run(process.execPath, ["d1-proof.mjs", join(consumer, "work/frozen-d1")]);
run(process.execPath, ["article-cms/worker-host-proof.mjs", join(consumer, "work/frozen-worker-host")]);
run(process.execPath, ["headless/proof.mjs", join(consumer, "work/frozen-headless")]);
run(process.execPath, ["teams-proof.mjs", join(consumer, "work/frozen-teams")]);
run(process.execPath, ["oauth-proof.mjs", join(consumer, "work/frozen-oauth")]);
run(process.execPath, ["publish-proof.mjs", join(consumer, "work/frozen-publish")]);
if (!noBrowser) {
  run("pnpm", ["exec", "playwright", "install", "--with-deps", "chromium"]);
  run(process.execPath, ["browser-proof.mjs", join(consumer, "work/browser.sqlite")]);
  run(process.execPath, ["browser-broad-proof.mjs", join(consumer, "work/browser-broad.sqlite"), join(consumer, "work/browser-broad")]);
  run(process.execPath, ["browser-feedback-proof.mjs", join(consumer, "work/browser-feedback.sqlite"), join(consumer, "work/browser-feedback")]);
  run(process.execPath, ["article-cms/proof.mjs", join(consumer, "work/article-cms")]);
  // Fake-provider Content-AI in the real browser; a failure leaves its trace, screenshot and host log here.
  run(process.execPath, ["article-cms/ai-proof.mjs", join(consumer, "work/article-cms-ai"), join(consumer, "work/article-cms-ai-artifacts")]);
  // The documented launcher as separate processes on one data directory: fake, then off (recovery without inference), then fake.
  run(process.execPath, ["article-cms/ai-launcher-proof.mjs", join(consumer, "work/article-cms-ai-launcher"), join(consumer, "work/article-cms-ai-artifacts")]);
  // The same Article journey against Node/SQLite and Worker/local D1, each on its own persistent directory.
  run(process.execPath, ["article-cms/journey-proof.mjs", join(consumer, "work/article-journey"), join(consumer, "work/article-journey-artifacts")]);
  // MCP proposal reviewed and applied by a person in the authenticated editor, in Chromium.
  run(process.execPath, ["headless/browser-proof.mjs", join(consumer, "work/headless-browser"), join(consumer, "work/headless-browser-artifacts")]);
}
const d1Report = JSON.parse(await readFile(join(consumer, "work/frozen-d1/d1-proof-report.json"), "utf8"));
/** @type {Record<string, string>} */
const lockDigests = {};
for (const path of ["package.json", "pnpm-lock.yaml", "renderer/package.json", "renderer/pnpm-lock.yaml"])
  lockDigests[path] = digest(await readFile(join(consumer, path)));
await writeFile(join(consumer, "verification.json"), JSON.stringify({ installedToolSha: sha, node: process.version,
  packageManager: JSON.parse(await readFile(join(consumer, "package.json"), "utf8")).packageManager,
  contractSha: "c0b452da075b66757c60bd0d721a47062d4354d0", contractProtocol: 2, peerZfb: "10.0.1", commands,
  payloadSha256: inventory.sha256, lockDigests,
  independentInstall: "passed", frozenReinstall: "passed", worker: "passed", browserBundle: "passed", nodeBoundary: "passed", sqlite: "passed", httpTransport: "passed", staticRenderer: "passed",
  contentAiEntries: "passed (types and runtime: hosted-content, /editor, /editor.css, /preview, /testing, /node; /browser not exported)",
  articleContentAiHttp: "passed (offline fake provider over loopback HTTP and SQLite)",
  hostedTeams: "passed (teams-proof.mjs: zudo-composer/hosted-teams and /testing on local workerd/D1; in-memory MAIL, simulated Google, other outbound blocked)",
  hostedOAuth: "passed (oauth-proof.mjs: zudo-composer/hosted-teams/oauth with the remote MCP core on local workerd/D1; discovery, PKCE consent subset, scoped tools, refresh rotation, replay grace, reuse and member revocation)",
  hostedRemotePublish: "passed (publish-proof.mjs: installed `zudo-composer hosted login|plan|publish|logout` against createComposerPublishEndpoint behind authorizePublish on local workerd/D1; two members, read-only grant and revoked member refused, 0600 credential file, no token in CLI output)",
  headlessHost: noBrowser ? "passed (published read API, remote MCP and remote reviewed publish behind hosted-teams OAuth over local workerd/D1; browser review not run)" : "passed (published read API, remote MCP and remote reviewed publish behind hosted-teams OAuth, and editor review, over local workerd/D1)",
  browser: noBrowser ? "not run (--no-browser); real browser acceptance remains unverified" : "passed",
  articleContentAiBrowser: noBrowser ? "not run (--no-browser)" : "passed (offline fake provider; not model evidence)",
  articleContentAiLauncher: noBrowser ? "not run (--no-browser)" : "passed (server.mjs subprocesses: --ai fake, off, fake on one data directory; not model evidence)",
  evidenceLanes: {
    memoryServiceConformance: "passed (worker-proof.mjs: shared runner on the in-memory fake inside workerd; no durability or D1 claim)",
    nodeSqliteDurability: "passed (durable-proof.mjs: shared runner including conditional-commit-version-guard, process crash/reopen and races, missing-head and row-count guard on SQLite files)",
    localWorkerD1Binding: `passed (d1-proof.mjs: shared runner ${d1Report.sharedConformance.scenarios.length} scenarios with workerd restarts, ${d1Report.inWorkerConformance.scenarios.length} in-Worker, D1-specific ${d1Report.d1Specific.results.map((/** @type {{case: string}} */ item) => item.case).join(", ")}; reviewed publish ${d1Report.publish.assertions} assertions; initialization ${d1Report.initialization.cases.map((/** @type {{case: string}} */ item) => item.case).join(", ")}; article-cms/worker-host-proof.mjs)`,
    localRuntime: d1Report.runtime,
    browserHttpJourneys: noBrowser ? "not run (--no-browser)" : "passed (article-cms/journey-proof.mjs: the same Article scenario on Node/SQLite and Worker/local D1; fake provider, not model evidence)",
    remoteProductionVerification: "NOT performed: no Cloudflare account, remote binding, production D1 or deployment was used",
  } }, null, 2) + "\n");
console.log(`Independent hosted consumer verified${noBrowser ? " except real browser acceptance" : ""}: ${sha}`);
