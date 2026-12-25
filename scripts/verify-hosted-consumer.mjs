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
run("pnpm", ["exec", "tsc", "-p", "tsconfig.content-ai.json", "--pretty", "false"]);
run(process.execPath, ["content-ai-entries.mjs"]);
run(process.execPath, ["worker-proof.mjs"]);
run(process.execPath, ["node-proof.mjs"]);
run(process.execPath, ["durable-proof.mjs"]);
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
// Hosted authoring: the Composer workspace on its own D1, R2 uploads, preview and reviewed publish into a hosted D1 store.
run(process.execPath, ["authoring-proof.mjs", join(consumer, "work/install-authoring")]);
await rm(join(consumer, "node_modules"), { recursive: true, force: true });
await rm(join(consumer, "renderer/node_modules"), { recursive: true, force: true });
run("pnpm", ["install", "--frozen-lockfile"]);
run("pnpm", ["install", "--frozen-lockfile"], join(consumer, "renderer"));
assert.deepEqual(await installedInventory(), inventory, "Frozen reinstall must preserve the complete delivered tool payload");
run("pnpm", ["exec", "zudo-composer", "--help"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.worker.json", "--pretty", "false"]);
run("pnpm", ["exec", "tsc", "-p", "tsconfig.content-ai.json", "--pretty", "false"]);
run(process.execPath, ["content-ai-entries.mjs"]);
run(process.execPath, ["worker-proof.mjs"]);
run(process.execPath, ["node-proof.mjs"]);
run(process.execPath, ["durable-proof.mjs"]);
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
run(process.execPath, ["authoring-proof.mjs", join(consumer, "work/frozen-authoring")]);
const d1Report = JSON.parse(await readFile(join(consumer, "work/frozen-d1/d1-proof-report.json"), "utf8"));
/** @type {Record<string, string>} */
const lockDigests = {};
for (const path of ["package.json", "pnpm-lock.yaml", "renderer/package.json", "renderer/pnpm-lock.yaml"])
  lockDigests[path] = digest(await readFile(join(consumer, path)));
await writeFile(join(consumer, "verification.json"), JSON.stringify({ installedToolSha: sha, node: process.version,
  packageManager: JSON.parse(await readFile(join(consumer, "package.json"), "utf8")).packageManager,
  contractSha: "c0b452da075b66757c60bd0d721a47062d4354d0", contractProtocol: 2, peerZfb: "10.1.0", commands,
  payloadSha256: inventory.sha256, lockDigests,
  independentInstall: "passed", frozenReinstall: "passed", worker: "passed", nodeBoundary: "passed", sqlite: "passed", staticRenderer: "passed",
  contentAiEntries: "passed (types and runtime: hosted-content, /testing, /mcp, /node)",
  articleContentAiHttp: "passed (offline fake provider over loopback HTTP and SQLite)",
  hostedTeams: "passed (teams-proof.mjs: zudo-composer/hosted-teams and /testing on local workerd/D1; in-memory MAIL, simulated Google, other outbound blocked)",
  hostedOAuth: "passed (oauth-proof.mjs: zudo-composer/hosted-teams/oauth with the remote MCP core on local workerd/D1; discovery, PKCE consent subset, scoped tools, refresh rotation, replay grace, reuse and member revocation)",
  hostedRemotePublish: "passed (publish-proof.mjs: installed `zudo-composer hosted login|plan|publish|logout` against createComposerPublishEndpoint behind authorizePublish on local workerd/D1; two members, read-only grant and revoked member refused, 0600 credential file, no token in CLI output)",
  hostedAuthoring: "passed (authoring-proof.mjs: zudo-composer/hosted-authoring/server on local workerd with its own D1, R2 uploads and a hosted D1 store; seed once across restarts, per-domain compare-and-swap, the app's provider routes with Save draft, preview, reviewed publish, host sign-in)",
  headlessHost: "passed (published read API, remote MCP, editing-API review and Apply, and remote reviewed publish behind hosted-teams OAuth over local workerd/D1)",
  evidenceLanes: {
    memoryServiceConformance: "passed (worker-proof.mjs: shared runner on the in-memory fake inside workerd; no durability or D1 claim)",
    nodeSqliteDurability: "passed (durable-proof.mjs: shared runner including conditional-commit-version-guard, process crash/reopen and races, missing-head and row-count guard on SQLite files)",
    localWorkerD1Binding: `passed (d1-proof.mjs: shared runner ${d1Report.sharedConformance.scenarios.length} scenarios with workerd restarts, ${d1Report.inWorkerConformance.scenarios.length} in-Worker, D1-specific ${d1Report.d1Specific.results.map((/** @type {{case: string}} */ item) => item.case).join(", ")}; reviewed publish ${d1Report.publish.assertions} assertions; initialization ${d1Report.initialization.cases.map((/** @type {{case: string}} */ item) => item.case).join(", ")}; article-cms/worker-host-proof.mjs)`,
    localRuntime: d1Report.runtime,
    remoteProductionVerification: "NOT performed: no Cloudflare account, remote binding, production D1 or deployment was used",
  } }, null, 2) + "\n");
console.log(`Independent hosted consumer verified: ${sha}`);
