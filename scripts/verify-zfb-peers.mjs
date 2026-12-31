// @ts-check
// Run with node scripts/verify-zfb-peers.mjs [path-to-a-reviewed-local-tool.tgz].
// Exercise each host independently. A lock produced by a failed strict install
// must never be mistaken for a successful resolution on the next run.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { readCreatorMetadata, writeHostProject, ZFB_PLATFORM_PACKAGES } from "../server/creator/project.mjs";
import { scanConsumerHost } from "./check-consumer-boundary.mjs";
import { assertInstalledHost, createPackedWorkspace, isolatedEnvironment, packPackage, pnpm, repositoryRoots, run } from "./packed-host-helpers.mjs";

const root = resolve(import.meta.dirname, "..");
const roots = await repositoryRoots(root);
const env = isolatedEnvironment(roots);
const contract = JSON.parse(await readFile(join(root, "contract-handoff.json"), "utf8"));
assert.match(contract.rootGitSpec, /^git\+https:\/\/github\.com\/Takazudo\/zudo-composer\.git#[a-f0-9]{40}$/);
const metadata = await readCreatorMetadata();
const workspace = await createPackedWorkspace(roots);
try {
  const tool = process.argv[2] ? "file:" + await realpath(process.argv[2]) : await packPackage(root, join(workspace, "packs"));
  const template = join(workspace, "starter");
  await writeHostProject(template, "generic-zfb-host", metadata);
  assert.deepEqual(scanConsumerHost({ root: template, hostRoot: template }), []);
  const manifest = JSON.parse(await readFile(join(template, "package.json"), "utf8"));
  assert.equal(manifest.dependencies["@takazudo/zfb"], "10.2.1", "Keep the starter on its exact default");
  for (const version of ["10.0.0", "10.1.0", "10.2.0", "10.2.1"]) {
    const host = join(workspace, version);
    await cp(template, host, { recursive: true });
    const dependencies = { ...manifest.dependencies, "zudo-composer": tool, [contract.packageName]: contract.rootGitSpec, "@takazudo/zfb": version };
    await writeFile(join(host, "package.json"), JSON.stringify({ ...manifest, dependencies }, null, 2) + "\n");
    await writeFile(join(host, "pnpm-workspace.yaml"), `packages: []
autoInstallPeers: false
strictPeerDependencies: true
allowBuilds:
  '@zudo-composer/component-contract@git+https://github.com/Takazudo/zudo-composer.git': true
  esbuild: true
ignoredOptionalDependencies: ${JSON.stringify(ZFB_PLATFORM_PACKAGES)}\n`);
    if (version === "10.0.0") {
      await assert.rejects(promisify(execFile)(pnpm, ["install"], { cwd: host, env }), error => {
        const { stdout, stderr } = /** @type {{stdout: string, stderr: string}} */ (error);
        const output = stdout + stderr;
        return output.includes("ERR_PNPM_PEER_DEP_ISSUES") && /unmet peer @takazudo\/zfb[\s\S]*zudo-composer@/.test(output);
      });
      console.log(`Strict installation rejected unsupported ZFB ${version}.`);
      continue;
    }
    await run(pnpm, ["install"], host, { env });
    const lock = await readFile(join(host, "pnpm-lock.yaml"), "utf8");
    assert.ok(lock.includes(contract.rootGitSpec));
    await rm(join(host, "node_modules"), { recursive: true });
    await run(pnpm, ["install", "--frozen-lockfile"], host, { env });
    assert.equal(await readFile(join(host, "pnpm-lock.yaml"), "utf8"), lock);
    await assertInstalledHost(host, env, roots);
    const modules = join(host, "node_modules");
    const installed = await realpath(join(modules, "zudo-composer"));
    const packed = JSON.parse(await readFile(join(installed, "package.json"), "utf8"));
    assert.equal(packed.peerDependencies["@takazudo/zfb"], "10.1.0 || 10.2.0 || 10.2.1");
    assert.equal(packed.devDependencies["@takazudo/zfb"], "10.2.1");
    const entry = "@takazudo/zfb/zudo-react";
    assert.equal(createRequire(join(installed, "package.json")).resolve(entry), createRequire(join(host, "package.json")).resolve(entry));
    assert.equal(JSON.parse(await readFile(join(modules, "@takazudo/zfb/package.json"), "utf8")).version, version);
    for (const command of ["generate", "assets:import"]) await run(pnpm, ["run", command], host, { env });
    await run(pnpm, ["exec", "zudo-composer", "seed", "--ready-workspace"], host, { env });
    await cp(join(host, "cms/assets/versions"), join(host, "public/uploaded-assets"), { recursive: true });
    for (const command of ["check", "build:site"]) await run(pnpm, ["run", command], host, { env });
    console.log(`ZFB ${version} passed strict install, frozen reinstall, shared runtime, starter checks and visitor build.`);
  }
} finally {
  await rm(workspace, { recursive: true, force: true });
}
