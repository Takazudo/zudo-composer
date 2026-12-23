// @ts-check
// Two-checkout Artifacts sync proof against Miniflare's local Artifacts
// simulator (loopback only, no Cloudflare account). It drives the real
// `zudo-composer sync` CLI on two data roots of the Sample host:
//   A push -> B clone -> B edit + push -> A pull -> both edit -> A conflict ->
//   A push --on-top -> B pull; B edit, A edit + push -> B pull refused ->
//   B pull --discard-local; then `git clone` + `git fsck --strict`.
// Evidence (commit ids, digests, actions; never tokens) is printed as JSON.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { createModuleEvaluator } from "../../server/module-evaluator.mjs";
import { startArtifactsSimulator } from "./simulator.mjs";

const host = resolve(APP_ROOT, "packages/demo-sample");
const proofRoot = join(host, ".artifacts", "sync-proof");
const scratch = await mkdtemp(join(tmpdir(), "zudo-composer-sync-proof-"));
const simulator = await startArtifactsSimulator({ persistDirectory: join(scratch, "simulator") });
/** @type {Record<string, unknown>[]} */
const steps = [];
const fail = (/** @type {string} */ message) => { throw new Error(`Artifacts sync proof: ${message}`); };

// The simulator's Git server runs in this process: children must be awaited
// asynchronously, never with a synchronous spawn that blocks its event loop.
/** @param {string[]} args @param {Record<string, string>} env */
function composerSync(args, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [resolve(APP_ROOT, "bin/zudo-composer.mjs"), "sync", ...args], { cwd: host, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 300_000 });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", () => resolvePromise({ stdout, stderr }));
  });
}

/** @param {"a" | "b"} side @param {string[]} args */
async function sync(side, args, expectOk = true) {
  const result = /** @type {{ stdout: string, stderr: string }} */ (await composerSync([...args, "--root", host], {
    ZUDO_COMPOSER_DATA_DIR: `.artifacts/sync-proof/${side}/cms`, ZUDO_COMPOSER_SYNC_TOKEN_URL: simulator.tokenUrl, ZUDO_COMPOSER_SYNC_ASSET_STORE: join(scratch, "asset-bytes"),
  }));
  let parsed;
  try { parsed = JSON.parse(result.stdout); } catch { fail(`sync ${args[0]} on ${side} printed no JSON: ${result.stderr}`); }
  if (parsed.ok !== expectOk) fail(`sync ${args.join(" ")} on ${side} ${expectOk ? "failed" : "succeeded unexpectedly"}: ${result.stdout}`);
  const value = parsed.ok ? parsed.result : parsed.error;
  steps.push({ side, command: args.filter(arg => !arg.startsWith("http")).join(" "), ...(parsed.ok ? { action: value.action ?? value.local, commit: value.commit ?? value.base?.commit, digest: value.digest ?? value.localDigest } : { refused: value.code }) });
  if (JSON.stringify(parsed).includes("art_v")) fail("a token reached CLI output");
  return value;
}

const evaluate = createModuleEvaluator(APP_ROOT);
const { createFilesystemContentStore } = /** @type {typeof import("../../src/content/storage/filesystem/store")} */ (await evaluate(resolve(APP_ROOT, "src/content/storage/filesystem/store.ts")));
/** A real edit through Composer's Content store. @param {"a" | "b"} side @param {string} id */
async function deleteEntry(side, id) {
  const content = join(proofRoot, side, "cms", "content");
  const [workspace] = (await readdir(content)).filter(name => name.startsWith("workspace-"));
  const store = await createFilesystemContentStore({ contentRoot: join(content, /** @type {string} */ (workspace)) });
  if (!(await store.deleteEntry(id))) fail(`entry ${id} was not deleted on ${side}`);
  steps.push({ side, edit: `delete ${id}` });
}

try {
  await rm(proofRoot, { recursive: true, force: true });
  await mkdir(join(proofRoot, "a"), { recursive: true });
  await cp(join(host, "cms"), join(proofRoot, "a", "cms"), { recursive: true });
  const remote = await simulator.createRepository("composer-sync-proof");

  const first = await sync("a", ["push", "--remote", remote]);
  if (first.action !== "delivered") fail(`first push was not delivered: ${JSON.stringify(first)}`);
  const cloned = await sync("b", ["clone", remote]);
  if (cloned.digest !== first.digest) fail("clone digest differs from the pushed checkpoint");

  await deleteEntry("b", "article-small-loops");
  const fromB = await sync("b", ["push"]);
  const pulled = await sync("a", ["pull"]);
  if (pulled.action !== "pulled" || pulled.digest !== fromB.digest || pulled.commit !== fromB.commit) fail("A did not fast-forward to B's checkpoint");

  await deleteEntry("b", "article-moving-parts");
  await deleteEntry("a", "article-first-question");
  const theirs = await sync("b", ["push"]);
  if (theirs.action !== "delivered") fail("B's push before the conflict was not delivered");
  const conflict = await sync("a", ["push"]);
  if (conflict.action !== "conflict") fail("A's push over a moved remote was not a conflict");
  const kept = await sync("a", ["push", "--on-top"]);
  if (kept.action !== "delivered") fail("--on-top was not delivered");
  const caughtUp = await sync("b", ["pull"]);
  if (caughtUp.digest !== kept.digest) fail("B did not take A's kept checkpoint");

  await deleteEntry("a", "about-entry");
  const aheadA = await sync("a", ["push"]);
  await deleteEntry("b", "services-entry");
  const refused = await sync("b", ["pull"], false);
  if (refused.code !== "dirty") fail(`B's dirty pull was refused with ${refused.code}, not dirty`);
  const discarded = await sync("b", ["pull", "--discard-local"]);
  if (discarded.digest !== aheadA.digest || !discarded.backup) fail("--discard-local did not take the remote with a backup");
  const statusB = await sync("b", ["status", "--remote"]);
  if (statusB.local !== "clean" || statusB.remoteState !== "same") fail("B is not clean and current after discard");

  const read = await simulator.token("composer-sync-proof", "read");
  const clone = join(scratch, "git-clone");
  const git = async (/** @type {string[]} */ args, cwd = scratch) => (await promisify(execFile)("git", ["-c", `http.extraHeader=Authorization: Bearer ${read.token}`, ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: scratch, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" } })).stdout;
  await git(["clone", "--quiet", remote, clone]);
  await git(["fsck", "--strict", "--no-progress"], clone);
  const log = (await git(["log", "--format=%H %P", "main"], clone)).trim().split("\n").map(line => line.split(" "));
  if (log.some(parents => parents.length > 2)) fail("history has a merge commit");
  if (log[0]?.[0] !== aheadA.commit) fail("cloned head is not the last delivered checkpoint");
  const files = (await git(["ls-tree", "-r", "--name-only", "main"], clone)).split("\n").filter(Boolean);
  if (files.some(path => path.includes("/versions/sha256-"))) fail("asset bytes were committed to Git");
  console.log(JSON.stringify({ ok: true, simulator: "miniflare local Artifacts (loopback)", remote: remote.replace(/:\d+\//, ":<port>/"), commits: log.length, linear: log.every(parents => parents.length <= 2), fsck: "strict ok", treeFiles: files.length, steps }, null, 2));
} finally {
  await simulator.dispose();
  await rm(proofRoot, { recursive: true, force: true });
  await rm(scratch, { recursive: true, force: true });
}
