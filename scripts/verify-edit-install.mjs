// @ts-check
// This owns port 4175. Invoke through heavy-guard after building dist.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { snapshotPackedFiles } from "./packed-generated-host.mjs";
import { createPackedWorkspace, tree, isolatedEnvironment, packPackage, repositoryRoots, run, startHostServer } from "./packed-host-helpers.mjs";

const root = resolve(import.meta.dirname, "..");
const roots = await repositoryRoots(root);
const temporary = await createPackedWorkspace(roots);
const host = join(temporary, "host");
const env = isolatedEnvironment(roots);
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
/** @type {Awaited<ReturnType<typeof startHostServer>> | undefined} */
let server;

/** Run the installed CLI with JSON stdin; never import repository internals.
 * @param {string[]} args @param {unknown} input
 */
async function cli(args, input) {
  const child = spawn("pnpm", ["exec", "zudo-composer", ...args], { cwd: host, env, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += String(chunk); });
  child.stderr.on("data", chunk => { stderr += String(chunk); });
  const done = new Promise((resolveDone, reject) => child.once("error", reject).once("exit", code => code === 0 ? resolveDone(stdout) : reject(new Error(`CLI ${args.join(" ")} failed (${code}): ${stderr}\n${stdout}`))));
  child.stdin.end(JSON.stringify(input));
  await done;
  const envelope = JSON.parse(stdout);
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.result;
}

/** Inspect the installed host without creating directories or changing any records.
 * @param {"fresh" | "ready" | "invalid"} state
 */
async function checkGrammar(state) {
  const before = await tree(host);
  const files = await snapshotPackedFiles(host);
  for (const flags of [[], ["--json"]]) {
    const inspect = run("pnpm", ["exec", "zudo-composer", "grammar", ...flags], host, { env });
    if (state === "invalid") {
      await assert.rejects(inspect, /current.json is malformed/);
    } else {
      const { stdout } = await inspect;
      if (flags.length) {
        const grammar = JSON.parse(stdout);
        assert.equal(grammar.pack.id, "native-edit-host");
        assert.deepEqual(grammar.openRoot, { accepts: "any" });
        assert.deepEqual(grammar.templates.map(/** @param {{id: string}} template */ template => template.id), state === "ready" ? ["frame"] : []);
      } else {
        assert.match(stdout, /^# Pages without a template$/m);
        assert.equal(stdout.includes("# Installed template (template frame)"), state === "ready");
      }
    }
    assert.deepEqual(await tree(host), before);
    assert.deepEqual(await snapshotPackedFiles(host), files);
  }
}

try {
  await cp(join(root, "fixtures/edit-host"), host, { recursive: true });
  await mkdir(join(temporary, "packs"));
  const tool = await packPackage(root, join(temporary, "packs"));
  const contract = await packPackage(join(root, "packages/component-contract"), join(temporary, "packs"));
  await writeFile(join(host, "package.json"), JSON.stringify({
    name: "native-edit-host", version: "0.0.0", private: true, type: "module", packageManager: manifest.packageManager,
    exports: { "./components": "./components/pack.mjs" },
    dependencies: { "zudo-composer": tool, "@zudo-composer/component-contract": contract, "@takazudo/zfb": manifest.peerDependencies["@takazudo/zfb"] },
  }, null, 2));
  await writeFile(join(host, "pnpm-workspace.yaml"), `packages: []\nstrictPeerDependencies: true\noverrides:\n  zudo-composer: '${tool}'\n  '@zudo-composer/component-contract': '${contract}'\n`);
  await run("pnpm", ["install"], host, { env });
  await run("pnpm", ["install", "--frozen-lockfile"], host, { env });
  await checkGrammar("fresh");
  const registry = join(host, "cms", "workspaces");
  await mkdir(registry, { recursive: true });
  await checkGrammar("fresh");
  const { stdout } = await run(process.execPath, ["initialize.mjs"], host, { env });
  const initialized = JSON.parse(stdout);
  assert.equal(initialized.workspaceId, "native-proof");
  await checkGrammar("ready");
  const { proveEdits } = await import("./fixtures/native-edit/operations.mjs");
  const lastPlan = await proveEdits(cli, initialized);
  const publicProof = await run(process.execPath, ["verify.mjs", lastPlan.id], host, { env });
  console.log(publicProof.stdout.trim());

  for (const pass of ["first open", "server restart"]) {
    server = await startHostServer(host, { env, command: process.execPath, args: [join(host, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "dev", "--host", "127.0.0.1", "--port", "4175", "--strict-port"] });
    await assert.rejects(cli(["edit", "plan", "--stdin"], { workspaceId: initialized.workspaceId, page: "/", after: { nodeId: "list" }, insert: { kind: "text", text: "Must not write while GUI owns host" } }), /authoring-busy/);
    await assert.rejects(cli(["edit", "apply", "--stdin"], { planId: lastPlan.id, approve: lastPlan.digest }), /authoring-busy/);
    await server.stop(); server = undefined;
    console.log(`Installed native edit lease (${pass}): CLI writes refused while the dev server owns the host.`);
  }
  // This disposable host has finished its editing and restart proofs.
  await writeFile(join(registry, "current.json"), "invalid pointer");
  await checkGrammar("invalid");
} finally {
  await server?.stop();
  await rm(temporary, { recursive: true, force: true });
}
