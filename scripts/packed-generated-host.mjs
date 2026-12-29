// @ts-check
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertExternalWorkspace, assertInstalledHost, configurePackedHost, copyPackedHost, packPackage, pnpm, run, tree } from "./packed-host-helpers.mjs";
import { checkNoDeploy } from "./check-no-deploy.mjs";

/** @param {string} directory */
export async function snapshotPackedFiles(directory) {
  /** @type {Record<string, string>} */
  const snapshot = {};
  for (const path of await tree(directory)) {
    const stat = await lstat(join(directory, path));
    assert.ok(!stat.isSymbolicLink(), `Creator output retained a filesystem link: ${path}`);
    if (stat.isFile()) snapshot[path] = createHash("sha256").update(await readFile(join(directory, path))).digest("hex");
  }
  return snapshot;
}

/** A byte snapshot also rejects links and retained dependencies/activation.
 * Run against the pristine creator result, never the disposable packed copy.
 * @param {string} hostRoot */
export async function snapshotGeneratedHost(hostRoot) {
  for (const path of ["node_modules", ".zudo-site-project", "pnpm-lock.yaml"]) {
    await assert.rejects(lstat(join(hostRoot, path)), { code: "ENOENT" }, `Preview creator output retained ${path}`);
  }
  const snapshot = await snapshotPackedFiles(hostRoot);
  for (const path of Object.keys(snapshot)) assert.ok(!path.endsWith(".tgz"), `Creator output retained a tarball: ${path}`);
  assert.ok(snapshot["site-project.json"] && snapshot["cms/workspaces/current.json"], "Creator output must include real canonical ready state");
  return snapshot;
}

/** Bootstrap with a real installed launcher; the result stays untouched while
 * the common packed runner installs and exercises a separate copy.
 * @param {{root: string, workspace: string, roots: string[], tarballs: import('./packed-host-helpers.mjs').Tarballs, env: NodeJS.ProcessEnv}} options */
export async function createPackedGeneratedHost({ root, workspace, roots, tarballs, env }) {
  const tool = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const contract = JSON.parse(await readFile(join(root, "packages/component-contract/package.json"), "utf8"));
  const launcher = join(workspace, "creator-launcher");
  const source = join(workspace, "generated");
  await mkdir(launcher);
  await assertExternalWorkspace(roots, launcher);
  await writeFile(join(launcher, "package.json"), `${JSON.stringify({
    name: "packed-creator-launcher", private: true, type: "module",
    dependencies: { "zudo-composer": tool.version, "@zudo-composer/component-contract": contract.version, "@takazudo/zfb": tool.peerDependencies["@takazudo/zfb"] },
  }, null, 2)}\n`);
  await configurePackedHost(launcher, tarballs, tool.packageManager);
  const creatorArchive = await packPackage(join(root, "packages/create-zudo-composer"), join(workspace, "creator-archive"));
  const launcherManifest = join(launcher, "package.json");
  const manifest = JSON.parse(await readFile(launcherManifest, "utf8"));
  manifest.dependencies["create-zudo-composer"] = creatorArchive;
  await writeFile(launcherManifest, JSON.stringify(manifest));
  console.log("Creator archive SHA-256", createHash("sha256").update(await readFile(creatorArchive.slice(5))).digest("hex"));
  await run(pnpm, ["install", "--no-frozen-lockfile"], launcher, { env });
  await run(pnpm, ["install", "--frozen-lockfile"], launcher, { env });
  await assertInstalledHost(launcher, env, roots);
  await run(process.execPath, [join(launcher, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "init", source,
    "--name", "packed-generated-host", "--tool-tarball", tarballs["zudo-composer"].slice(5),
    "--contract-tarball", tarballs["@zudo-composer/component-contract"].slice(5)], launcher, { env });
  const created = join(workspace, "created");
  const cli = join(launcher, "node_modules/.bin/create-zudo-composer");
  const options = ["--name", "packed-generated-host", "--tool-tarball", tarballs["zudo-composer"].slice(5),
    "--contract-tarball", tarballs["@zudo-composer/component-contract"].slice(5)];
  await assert.rejects(run(cli, [created, ...options.slice(0, 4)], launcher, { env }), /supplied together/);
  await assert.rejects(lstat(created), { code: "ENOENT" });
  // Keep versions identical and change one previously unchecked shipped file
  // at a time. The reverse launcher resolves its peers in the same installation.
  for (const [index, file] of ["index.html", "packages/image-editor/src/index.ts"].entries()) {
    const variant = join(launcher, "variant-" + index);
    const archive = join(variant, "variant.tgz");
    await mkdir(variant);
    await run("tar", ["-xzf", options[3]], variant, { env });
    await appendFile(join(variant, "package", file), "\n");
    await run("tar", ["-czf", archive, "package"], variant, { env });
    const mixed = [...options];
    mixed[3] = archive;
    await assert.rejects(run(cli, [created, "--hosted-auth", ...mixed], launcher, { env }), /Creator package mismatch/);
    await assert.rejects(lstat(created), { code: "ENOENT" });
    await assert.rejects(run(process.execPath, [join(variant, "package/bin/zudo-composer.mjs"), "init", created, ...options], launcher, { env }), /Creator package mismatch/);
    await assert.rejects(lstat(created), { code: "ENOENT" });
  }
  await run(cli, [created, ...options], launcher, { env });
  const hosted = join(workspace, "hosted");
  const hostedDirect = join(workspace, "hosted-direct");
  await run(cli, [hosted, "--hosted-auth", ...options], launcher, { env });
  await run(process.execPath, [join(launcher, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "init", hostedDirect, "--hosted-auth", ...options], launcher, { env });
  const hostedSnapshot = await snapshotGeneratedHost(hosted);
  const directSnapshot = await snapshotGeneratedHost(hostedDirect);
  for (const [path, digest] of Object.entries(hostedSnapshot)) {
    if (!path.startsWith("cms/")) assert.equal(directSnapshot[path], digest, path);
  }
  for (const directory of [hosted, hostedDirect]) {
    await run(process.execPath, [join(root, "scripts/check-creator.mjs"), "--host", directory], root, { env });
    checkNoDeploy({ root, hostRoots: [directory] });
  }
  // Keep both retained trees pristine. Exercise the actual packaged Worker
  // against a disposable install with the same two archives as the launcher.
  const proof = join(workspace, "hosted-proof");
  await copyPackedHost(hosted, proof);
  await assertExternalWorkspace(roots, proof);
  const yaml = join(proof, "pnpm-workspace.yaml");
  const overrides = ["zudo-composer", "@zudo-composer/component-contract"].map(
    name => `  ${JSON.stringify(name)}: ${JSON.stringify(tarballs[name])}`);
  await writeFile(yaml, (await readFile(yaml, "utf8")) + "\noverrides:\n" + overrides.join("\n") + "\n");
  await run(pnpm, ["install", "--no-frozen-lockfile"], proof, { env });
  await run(pnpm, ["install", "--frozen-lockfile"], proof, { env });
  await assertInstalledHost(proof, env, roots);
  await run(pnpm, ["run", "check"], proof, { env });
  await run(pnpm, ["run", "build:site"], proof, { env });
  await run(process.execPath, [join(proof, "hosted/build.mjs")], proof, { env });
  for (const mode of ["migrate", "migrate", "status", "proof"]) {
    await run(process.execPath, [join(proof, "hosted/local.mjs"), mode], proof, { env });
  }
  assert.deepEqual(await snapshotGeneratedHost(hosted), hostedSnapshot);
  const createdSnapshot = await snapshotGeneratedHost(created);
  await assert.rejects(run(cli, [created, ...options], launcher, { env }), /existing path was preserved/);
  assert.deepEqual(await snapshotGeneratedHost(created), createdSnapshot);
  await assertExternalWorkspace(roots, source);
  // Version refs, no overrides and the strict source boundary must pass BEFORE
  // configurePackedHost introduces temporary file: dependencies in a copy.
  await run(process.execPath, [join(root, "scripts/check-creator.mjs"), "--host", source], root, { env });
  checkNoDeploy({ root, hostRoots: [source] });
  const snapshot = await snapshotGeneratedHost(source);
  for (const [path, digest] of Object.entries(snapshot)) {
    if (!path.startsWith("cms/")) assert.equal(createdSnapshot[path], digest, path);
  }
  await run(process.execPath, [join(root, "scripts/check-creator.mjs"), "--host", created], root, { env });
  return { source, created, async assertPristine() {
    assert.deepEqual(await snapshotGeneratedHost(created), createdSnapshot);
    assert.deepEqual(await snapshotGeneratedHost(source), snapshot, "Packed proof changed retained creator output");
    await run(process.execPath, [join(root, "scripts/check-creator.mjs"), "--host", source], root, { env });
  } };
}
