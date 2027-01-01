// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  FIRST_PARTY, MANDATORY_FIRST_PARTY, assertConfinedWrites, assertExternalWorkspace, assertInstalledHost,
  configurePackedHost, copyPackedHost, discoverPackedHosts, isolatedEnvironment, offlineFixtureManagerLock,
  packedHostManifest, packedHostMatrix, packPackage, pnpm, repositoryRoots, run, selectPackedHosts,
  startHostServer, tree,
} from "../packed-host-helpers.mjs";
import { MISSING_RUNTIME, packMissingRuntime, plantHoistedDependency } from "../packed-host-negatives.mjs";
import { snapshotGeneratedHost } from "../packed-generated-host.mjs";
import { preparePackedPnpm } from "../prepare-packed-pnpm.mjs";
import { SITE_HEADERS, SITE_MANIFEST, createSiteManifest, siteHeaders, verifySiteStaticArtifact } from "../../server/site-build/artifact.mjs";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const packageManager = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8")).packageManager as string;
const temporaries: string[] = [];
afterEach(async () => { await Promise.all(temporaries.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

async function temporary() {
  const path = await realpath(await mkdtemp(join(tmpdir(), "packed-host-helper-test-")));
  temporaries.push(path);
  return path;
}

async function put(root: string, path: string, content = "fixture") {
  await mkdir(resolve(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}

const declared = () => ({
  name: "demo-proof", version: "0.0.0", private: true, type: "module",
  exports: { "./components": "./components/pack.ts" },
  scripts: { test: "vitest run", seed: "zudo-composer seed" },
  devDependencies: { "zudo-composer": "workspace:*", "@zudo-composer/component-contract": "workspace:*", "@takazudo/zfb": "10.2.1" },
});
const archiveSpecs = { "zudo-composer": "file:/tmp/tool.tgz", "@zudo-composer/component-contract": "file:/tmp/contract.tgz", "@zudo-composer/ui": "file:/tmp/ui.tgz" };
const { "@zudo-composer/ui": uiArchive, ...mandatoryArchives } = archiveSpecs;

it("preserves a location-dependent CI package-manager launcher without exposing its dependency bin", async () => {
  const root = await temporary();
  const actionBin = join(root, "action's tools/node_modules/.bin");
  await mkdir(actionBin, { recursive: true });
  await writeFile(join(actionBin, "version"), "12.30.1\n");
  await writeFile(join(actionBin, "pnpm"), '#!/bin/sh\ncat "$(dirname "$0")/version"\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const pathFile = join(root, "github-path");
  const bin = await preparePackedPnpm({ RUNNER_TEMP: root, PATH: [actionBin, process.env.PATH].join(delimiter), GITHUB_PATH: pathFile });
  const env = isolatedEnvironment([repositoryRoot], { ...process.env, PATH: [actionBin, bin, process.env.PATH].join(delimiter) });
  expect(env.PATH?.split(delimiter)).not.toContain(actionBin);
  expect(env.PATH?.split(delimiter)).toContain(bin);
  expect(await readFile(pathFile, "utf8")).toBe(`${bin}\n`);
  expect((await run("pnpm", ["--version", "argument with spaces"], root, { env })).stdout)
    .toBe("12.30.1\n--version\nargument with spaces\n");
});

describe("packed host discovery and manifest isolation", () => {
  it("covers all four real hosts from disk and retains the default synthesized proof", () => {
    const hosts = discoverPackedHosts(repositoryRoot);
    expect(hosts.map((host) => basename(host))).toEqual(expect.arrayContaining(["demo-blog", "demo-landing", "demo-sample", "demo-webshop"]));
    expect(selectPackedHosts([], hosts)).toEqual({ hosts, fixture: true, generated: true, negative: undefined });
    expect(selectPackedHosts(["--host", "demo-blog"], hosts)).toEqual({ hosts: [hosts[0]], fixture: false, generated: false, negative: undefined });
    expect(selectPackedHosts(["--host", "generated"], hosts)).toEqual({ hosts: [], fixture: false, generated: true, negative: undefined });
    expect(selectPackedHosts(["--host", "self-host"], hosts)).toEqual({ hosts: [], fixture: true, generated: false, negative: undefined });
    expect(() => selectPackedHosts(["--host", "generated", "--negative", "missing-runtime"], hosts)).toThrow("disk host");
    expect(selectPackedHosts(["--host", "demo-blog", "--negative", "missing-runtime"], hosts).negative).toBe("missing-runtime");
    expect(() => selectPackedHosts(["--negative", "missing-runtime"], hosts)).toThrow("exactly one --host");
    expect(() => selectPackedHosts(["--host", "absent"], hosts)).toThrow("Unknown");
    expect(() => selectPackedHosts(["--skip-build"], hosts)).toThrow("invalid option");
  });

  it("discovers future host names without workspace membership and fails on an empty fleet", async () => {
    const root = await temporary();
    expect(() => discoverPackedHosts(root)).toThrow("No real");
    await put(root, "packages/future-host/zudo-composer.config.mjs", "export default {};");
    await put(root, "fixtures/self-host/package.json", JSON.stringify(declared()));
    await put(root, "packages/demo-missing-manifest/site-project.ts");
    expect(discoverPackedHosts(root).map((host) => basename(host))).toEqual(["demo-missing-manifest", "future-host"]);
    expect(packedHostMatrix(root).host).toEqual(["demo-missing-manifest", "future-host", "generated", "self-host"]);
    await put(root, "packages/fifth-host/package.json", JSON.stringify(declared()));
    expect(packedHostMatrix(root).host).toContain("fifth-host");
    for (const host of packedHostMatrix(root).host) expect(() => selectPackedHosts(["--host", host], discoverPackedHosts(root))).not.toThrow();
  });

  it("rewrites the declared first-party packages, overrides all three and preserves the host", () => {
    const original = declared();
    const result = packedHostManifest(original, archiveSpecs, packageManager);
    expect(result.devDependencies).toEqual({ ...original.devDependencies, ...mandatoryArchives });
    expect(result.devDependencies).not.toHaveProperty("@zudo-composer/ui");
    expect(result.pnpm).toEqual({ overrides: archiveSpecs });
    expect(result.packageManager).toBe(packageManager);
    expect(result).toMatchObject({ exports: original.exports, scripts: original.scripts });
    expect(original.devDependencies["zudo-composer"]).toBe("workspace:*");
    const installedHost = { name: "generated-host", dependencies: { "zudo-composer": "0.0.0", "@zudo-composer/component-contract": "^1.0.0" } };
    expect(packedHostManifest(installedHost, archiveSpecs, packageManager).dependencies).toEqual(mandatoryArchives);
    const peers = { name: "peer-host", peerDependencies: { ...installedHost.dependencies }, optionalDependencies: { ...installedHost.dependencies } };
    expect(packedHostManifest(peers, archiveSpecs, packageManager)).toMatchObject({ peerDependencies: mandatoryArchives, optionalDependencies: mandatoryArchives });
    const packHost = { ...original, devDependencies: { ...original.devDependencies, "@zudo-composer/ui": "workspace:*" } };
    expect(packedHostManifest(packHost, archiveSpecs, packageManager).devDependencies).toMatchObject({ "@zudo-composer/ui": uiArchive });
  });

  it.each(["workspace:^", "workspace:../tool", "file:../tool", "link:../tool", "path:../tool"])("rejects the broader first-party protocol %s", (specifier) => {
    const host = declared();
    host.devDependencies["zudo-composer"] = specifier;
    expect(() => packedHostManifest(host, archiveSpecs, packageManager)).toThrow("unsupported consumer dependency");
  });

  it("rejects undeclared peers, arbitrary workspaces, unknown overrides and relative tarballs", () => {
    expect(() => packedHostManifest({ name: "missing", dependencies: { "zudo-composer": "workspace:*" } }, archiveSpecs, packageManager)).toThrow("must declare @zudo-composer/component-contract");
    expect(() => packedHostManifest({ ...declared(), dependencies: { unknown: "workspace:*" } }, archiveSpecs, packageManager)).toThrow("unsupported consumer dependency");
    expect(() => packedHostManifest({ ...declared(), dependencies: { "@example/ui": "file:/copied-provider" } }, archiveSpecs, packageManager)).toThrow("unsupported consumer dependency");
    expect(() => packedHostManifest({ ...declared(), pnpm: { overrides: { unknown: "file:../root" } } }, archiveSpecs, packageManager)).toThrow("pnpm settings");
    expect(() => packedHostManifest(declared(), { ...archiveSpecs, "zudo-composer": "file:tool.tgz" }, packageManager)).toThrow("Missing absolute packed tarball");
  });

  it("removes inherited host roots, Node hooks, package-manager settings and repository PATH entries", () => {
    const roots = ["/checkout", "/other-worktree"];
    const source = {
      PATH: ["/checkout/node_modules/.bin", "/other-worktree/bin", "/tmp/node_modules/.bin", "/usr/bin", "."].join(delimiter),
      HOME: "/home/developer", CI: "1", GITHUB_SHA: "source-revision",
      ZUDO_COMPOSER_DATA_DIR: "../outside", ZUDO_COMPOSER_STYLES: "../../outside.css", ZUDO_COMPOSER_PUBLIC_ASSETS_DIR: "../outside",
      ZUDO_COMPOSER_COMPOSITIONS_DIR: "../outside", ZUDO_COMPOSER_CONTENT_DIR: "../outside", ZUDO_COMPOSER_MAPPINGS_DIR: "../outside",
      ZUDO_COMPOSER_SITEMAPS_DIR: "../outside", ZUDO_COMPOSER_ASSETS_DIR: "../outside",
      ZUDO_DATA_ROOT: "/outside", ZUDO_SITE_PROJECT_ROOT: "/outside", ZUDO_ASSETS_STORE_ROOT: "/outside",
      NODE_ENV: "production", NODE_PATH: "/checkout/node_modules", NODE_OPTIONS: "--import=/checkout/loader.mjs", INIT_CWD: "/checkout",
      npm_config_hoist: "true", PNPM_WORKSPACE_DIR: "/checkout", npm_execpath: "/checkout/pnpm",
    };
    expect(isolatedEnvironment(roots, source)).toEqual({ PATH: "/usr/bin", HOME: source.HOME, CI: "1", GITHUB_SHA: "source-revision" });
    expect(source.NODE_PATH).toBe("/checkout/node_modules");
  });

  it("checks real paths, the containing checkout, and ambient parent workspaces/modules", async () => {
    const root = await temporary();
    await put(root, ".git", "gitdir: ignored");
    const worktree = join(root, "worktrees/topic");
    await mkdir(worktree, { recursive: true });
    expect(await repositoryRoots(worktree)).toContain(root);
    await expect(assertExternalWorkspace([root], worktree)).rejects.toThrow("outside the repository");
    const outside = await temporary();
    const linked = join(outside, "linked");
    await symlink(worktree, linked);
    await expect(assertExternalWorkspace([root], linked)).rejects.toThrow("outside the repository");
    const external = join(outside, "host");
    await mkdir(external);
    await expect(assertExternalWorkspace([root], external)).resolves.toBeUndefined();
    await put(outside, "pnpm-workspace.yaml", "packages: []");
    await expect(assertExternalWorkspace([root], external)).rejects.toThrow("ambient parent");
    await rm(join(outside, "pnpm-workspace.yaml"));
    await mkdir(join(outside, "node_modules"));
    await expect(assertExternalWorkspace([root], external)).rejects.toThrow("ambient parent");
  });

  it("realpaths a symlinked alias root before the containment check", async () => {
    const checkout = await temporary();
    const workspace = join(checkout, "nested/workspace");
    await mkdir(workspace, { recursive: true });
    const outside = await temporary();
    const alias = join(outside, "checkout-alias");
    await symlink(checkout, alias);
    await expect(assertExternalWorkspace([alias], workspace)).rejects.toThrow("outside the repository");
  });

  it("fails closed on a missing or dangling root", async () => {
    const workspace = await temporary();
    const outside = await temporary();
    const missingRoot = join(outside, "missing-root");
    await expect(assertExternalWorkspace([missingRoot], workspace)).rejects.toThrow();
    const danglingRoot = join(outside, "dangling-root");
    await symlink(join(outside, "absent-target"), danglingRoot);
    await expect(assertExternalWorkspace([danglingRoot], workspace)).rejects.toThrow();
  });

  it("copies host-owned CMS, binary assets and tests while excluding installed/output trees", async () => {
    const source = await temporary();
    const destination = join(await temporary(), "copy");
    const included = ["package.json", "site-project.ts", "cms/workspaces/selected.json", "styles/base.css", "public/uploaded-assets/photo.webp", "__tests__/host.test.ts"];
    for (const path of included) await put(source, path);
    await writeFile(join(source, "public/uploaded-assets/photo.webp"), Buffer.from([0, 255, 128, 10]));
    for (const path of ["node_modules/hoisted/index.js", "dist-site/index.html", "dist-editor/index.html", ".zudo-site-project/active.json", ".zudo-composer-demos-browser/session/cms.json"]) await put(source, path);
    await copyPackedHost(source, destination);
    for (const path of included) expect(await readFile(join(destination, path))).toEqual(await readFile(join(source, path)));
    expect(await readdir(destination)).not.toContain("node_modules");
    expect(await tree(destination)).not.toContain("dist-site");
    expect(await tree(destination)).not.toContain("dist-editor");
    expect(await tree(destination)).not.toContain(".zudo-composer-demos-browser");
    await symlink(join(source, "site-project.ts"), join(source, "linked.ts"));
    await expect(copyPackedHost(source, join(await temporary(), "unsafe"))).rejects.toThrow("filesystem link");
  });

  it("keeps every isolation setting", async () => {
    const host = await temporary();
    await put(host, "package.json", JSON.stringify(declared()));
    await put(host, "pnpm-lock.yaml", "stale workspace lockfile");
    await configurePackedHost(host, archiveSpecs, packageManager);
    expect(await readdir(host)).not.toContain("pnpm-lock.yaml");
    const workspace = await readFile(join(host, "pnpm-workspace.yaml"), "utf8");
    for (const setting of ["nodeLinker: isolated", "hoist: false", "shamefullyHoist: false", "strictPeerDependencies: true", "linkWorkspacePackages: false", "preferWorkspacePackages: false", "resolvePeersFromWorkspaceRoot: false"]) expect(workspace).toContain(setting);
  });
});

describe("pristine generated-host snapshot", () => {
  it("detects ready-state byte changes and refuses retained installed state, archives and links", async () => {
    const host = await temporary();
    await put(host, "site-project.json", "{}");
    await put(host, "cms/workspaces/current.json", "{\"generation\":3}");
    const before = await snapshotGeneratedHost(host);
    await put(host, "pnpm-lock.yaml");
    await expect(snapshotGeneratedHost(host)).rejects.toThrow("retained pnpm-lock.yaml");
    await rm(join(host, "pnpm-lock.yaml"));
    await put(host, "cms/workspaces/current.json", "{\"generation\":4}");
    expect(await snapshotGeneratedHost(host)).not.toEqual(before);
    await mkdir(join(host, "node_modules"));
    await expect(snapshotGeneratedHost(host)).rejects.toThrow("retained node_modules");
    await rm(join(host, "node_modules"), { recursive: true });
    await put(host, "tool.tgz");
    await expect(snapshotGeneratedHost(host)).rejects.toThrow("retained a tarball");
    await rm(join(host, "tool.tgz"));
    await symlink(join(host, "site-project.json"), join(host, "linked.json"));
    await expect(snapshotGeneratedHost(host)).rejects.toThrow("filesystem link");
  });
});

async function artifact(host: string) {
  const directory = join(host, "dist-site");
  await put(directory, "index.html", '<!doctype html><script type="module" src="/assets/site.js"></script>');
  await put(directory, "assets/site.js", "console.log('packed host');");
  await put(directory, SITE_HEADERS, siteHeaders([]));
  const manifest = await createSiteManifest({ directory, projectId: "proof", projectSourceRevision: "a".repeat(64), routes: ["/"] });
  await put(directory, SITE_MANIFEST, JSON.stringify(manifest));
  return () => verifySiteStaticArtifact({ directory });
}

describe("packed host write confinement", () => {
  it("allows normal CMS writes but requires positive artifact verification for dist-site", async () => {
    const host = await temporary();
    await put(host, "package.json", JSON.stringify(declared()));
    const before = await tree(host);
    await put(host, "cms/new.json");
    await expect(assertConfinedWrites(host, before)).resolves.toBeUndefined();
    const verify = await artifact(host);
    await expect(assertConfinedWrites(host, before)).rejects.toThrow("verifySiteStaticArtifact");
    await expect(assertConfinedWrites(host, before, verify)).resolves.toBeUndefined();
    await put(host, "dist-site/assets/site.js", "tampered bytes");
    await expect(assertConfinedWrites(host, before, verify)).rejects.toThrow("checksum");
  });

  it("still rejects an unrelated top-level write alongside a positively verified artifact", async () => {
    const host = await temporary();
    const verify = await artifact(host);
    await put(host, "outside/escaped.txt");
    await expect(assertConfinedWrites(host, [], verify)).rejects.toThrow("outside/escaped.txt");
  });
});

const repositoryLock = () => readFile(join(repositoryRoot, "pnpm-lock.yaml"), "utf8");

describe("offline fixture manager provenance", () => {
  it("requires the repository packageManager version and integrity", async () => {
    const lock = await repositoryLock();
    for (const declaration of ["", packageManager.replace("12.30.1", "12.30.0"), packageManager.slice(0, -1)]) {
      await expect(offlineFixtureManagerLock(lock, declaration)).rejects.toThrow("packageManager");
    }
  });

  it.each([
    ["missing configuration", /^[\s\S]*?\n---\n/u, "---\n"],
    ["missing manager", "packageManagerDependencies:", "other:"],
    ["duplicate key", "configDependencies: {}", "configDependencies: {}\n    configDependencies: {}"],
    ["extra configuration", "configDependencies: {}", "configDependencies: {other: 1}"],
    ["specifier", "specifier: 12.30.1", "specifier: 12.30.0"],
    ["version", "version: 12.30.1", "version: 12.30.0"],
    ["missing package", / {2}'@pnpm\/exe.android-arm64@12\.30\.1':\n {4}resolution:[^\n]*\n {4}cpu:[^\n]*\n {4}os:[^\n]*\n/u, ""],
    ["manager integrity", "sha512-0Jdx", "sha512-1Jdx"],
    ["native integrity", "sha512-vP//", "sha512-wP//"],
    ["origin", "resolution: {integrity:", "resolution: {tarball: 'file:other.tgz', integrity:"],
    ["missing snapshot", "  '@pnpm/exe.android-arm64@12.30.1':\n    optional: true", ""],
    ["nonterminal snapshot", "optional: true", "optional: true\n    dependencies: {other: 1}"],
    ["missing edge", "      '@pnpm/exe.android-arm64': 12.30.1", ""],
    ["edge version", "'@pnpm/exe.android-arm64': 12.30.1", "'@pnpm/exe.android-arm64': 12.30.0"],
    ["unexpected snapshot", "snapshots:", "snapshots:\n  other: {}"],
  ] as [string, string | RegExp, string][])("rejects %s", async (_label, pattern, replacement) => {
    const lock = await repositoryLock();
    const changed = lock.replace(pattern, replacement);
    expect(changed).not.toBe(lock);
    await expect(offlineFixtureManagerLock(changed, packageManager)).rejects.toThrow();
  });
});

async function offlineFixture() {
  const workspace = await temporary();
  const lock = await repositoryLock();
  const manager = await offlineFixtureManagerLock(lock, packageManager);
  // pnpm's XDG metadata cache starts empty before the first pack. Keep the
  // pinned launcher and package store, without restoring npm_/pnpm_ settings.
  const cache = join(workspace, "empty-cache");
  await mkdir(cache);
  const env = isolatedEnvironment([repositoryRoot], { ...process.env, XDG_CACHE_HOME: cache });
  expect(env.XDG_CACHE_HOME).toBe(cache);
  expect(await readdir(cache)).toEqual([]);
  return { workspace, lock, manager, cache, env };
}

type OfflineFixture = Awaited<ReturnType<typeof offlineFixture>>;

async function offlineHost({ workspace, lock, manager, env }: OfflineFixture, tarballs: Record<string, string>) {
  const host = join(workspace, "host");
  const manifest = declared();
  const { "@takazudo/zfb": _runtime, ...dependencies } = manifest.devDependencies;
  void _runtime;
  await put(host, "package.json", JSON.stringify({ ...manifest, devDependencies: dependencies }));
  const path = join(host, "pnpm-lock.yaml");
  await writeFile(path, lock); // The repository's application importers are stale here.
  const configured = await configurePackedHost(host, tarballs, packageManager);
  expect(configured.pnpm).toEqual({ overrides: tarballs });
  expect(await readFile(join(host, "pnpm-workspace.yaml"), "utf8")).toContain("hoist: false");
  await writeFile(path, manager, { flag: "wx" });
  expect(await readFile(path)).toEqual(Buffer.from(lock).subarray(0, 5198));
  return { host, env, path };
}

async function archiveIntegrity(specifier: string) {
  expect(specifier).toMatch(/^file:/u);
  const bytes = await readFile(specifier.slice("file:".length));
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

async function assertOfflineResolution(
  resolved: string, manager: string, host: string,
  tarballs: Record<string, string>, packedIntegrity: Record<string, string>,
) {
  const { parseAllDocuments } = await import("yaml");
  const documents = parseAllDocuments(resolved);
  expect(documents).toHaveLength(2);
  expect(documents.flatMap((doc) => doc.errors)).toEqual([]);
  expect(documents.flatMap((doc) => doc.warnings)).toEqual([]);
  const application = documents[1]!;
  expect(Buffer.from(resolved.slice(0, application.range[0]))).toEqual(Buffer.from(manager));
  const graph = application.toJS({ maxAliasCount: 0 });
  expect(Object.keys(graph.importers)).toEqual(["."]);
  for (const name of FIRST_PARTY) {
    expect(await archiveIntegrity(tarballs[name]!)).toBe(packedIntegrity[name]);
  }
  // UI is an override only. Exactly the tool and contract are installed.
  const devDependencies: Record<string, { specifier: string; version: string }> = {};
  const packages: Record<string, unknown> = {};
  for (const name of MANDATORY_FIRST_PARTY) {
    const specifier = tarballs[name]!;
    const archive = specifier.slice("file:".length);
    const version = `file:${relative(host, archive).split(sep).join("/")}`;
    const integrity = packedIntegrity[name]!;
    devDependencies[name] = { specifier, version };
    packages[`${name}@${version}`] = { resolution: { integrity, tarball: version }, version: "1.0.0" };
  }
  const tool = "zudo-composer";
  const contract = "@zudo-composer/component-contract";
  const contractRef = devDependencies[contract]!.version;
  expect(graph.overrides).toStrictEqual(tarballs);
  expect(graph.importers).toStrictEqual({ ".": { devDependencies } });
  expect(graph.packages).toStrictEqual(packages);
  expect(graph.snapshots).toStrictEqual({
    [`${tool}@${devDependencies[tool]!.version}`]: { dependencies: { [contract]: contractRef } },
    [`${contract}@${contractRef}`]: {},
  });
}

describe("real bounded package/install and negative mechanics", () => {
  async function assertMissingTarball(name: string, tarballs: Record<string, string>) {
    const fixture = await offlineFixture();
    const { workspace } = fixture;
    const archive = join(workspace, "missing.tgz");
    const missing = { ...tarballs, [name]: `file:${archive}` };
    const { host, env } = await offlineHost(fixture, missing);
    const failure = await run(pnpm, ["install", "--offline", "--no-frozen-lockfile"], host, { env })
      .then(() => { throw new Error(`Installed without ${name}`); },
        (error: import("node:child_process").ExecException & { timedOut?: boolean }) => error);
    expect(typeof failure.code === "number" && Number.isInteger(failure.code)).toBe(true);
    expect(failure.code).not.toBe(0);
    expect(failure.signal).toBeNull();
    expect(failure.killed).toBe(false);
    expect(failure.timedOut ?? false).toBe(false);
    const output = [failure.stdout, failure.stderr].join("\n");
    expect(output).toContain(`Could not install from "${archive}" as it does not exist.`);
    expect(output).toContain(`Failed to resolve ${name}@file:${archive}`);
  }

  it("cannot replace a missing local tarball with manager lock records", async () => {
    const { tarballs } = await packOfflineFixture(await offlineFixture());
    // pnpm may resolve either direct dependency first. Leave only one archive missing per host.
    await assertMissingTarball("zudo-composer", tarballs);
    await assertMissingTarball("@zudo-composer/component-contract", tarballs);
  });

  async function packOfflineFixture(fixture: OfflineFixture) {
    const { workspace, manager, cache } = fixture;
    const tarballs: Record<string, string> = {};
    const packedIntegrity: Record<string, string> = {};
    for (const name of FIRST_PARTY) {
      const isTool = name === "zudo-composer";
      const source = join(workspace, "sources", name);
      await put(source, "pnpm-workspace.yaml", "packages: []\noffline: true\n");
      await put(source, "pnpm-lock.yaml", manager);
      await put(source, "package.json", JSON.stringify({
        name, version: "1.0.0", type: "module", packageManager, files: [isTool ? "server" : "dist"],
        exports: isTool
          ? { ".": { types: "./server/dev-server.d.mts", default: "./server/dev-server.mjs" }, "./package.json": "./package.json" }
          : { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" }, "./fixtures": { types: "./dist/fixtures.d.ts", import: "./dist/fixtures.js" } },
        ...(isTool ? { dependencies: { "@zudo-composer/component-contract": "1.0.0" } } : {}),
      }));
      if (isTool) {
        await put(source, "server/dev-server.mjs", "export { packed } from '@zudo-composer/component-contract';\nexport const contractEntry = import.meta.resolve('@zudo-composer/component-contract');\n");
        await put(source, "server/dev-server.d.mts", "export declare const packed: true;\nexport declare const contractEntry: string;\n");
      } else {
        await put(source, "dist/index.js", "export const packed = true;\n");
        await put(source, "dist/index.d.ts", "export declare const packed: true;\n");
        await put(source, "dist/fixtures.js", "export const fixture = true;\n");
        await put(source, "dist/fixtures.d.ts", "export declare const fixture: true;\n");
      }
      tarballs[name] = await packPackage(source, join(workspace, "tarballs"), fixture.env);
      packedIntegrity[name] = await archiveIntegrity(tarballs[name]);
      expect(await readFile(join(source, "pnpm-lock.yaml"), "utf8")).toBe(manager);
      expect((await tree(cache)).filter((path) => /(^|\/)metadata(-|\/|$)/u.test(path))).toEqual([]);
    }
    return { tarballs, packedIntegrity };
  }

  it("resolves public ESM entries and the transitive import-only contract from exact offline tarballs", async () => {
    const fixture = await offlineFixture();
    const { manager } = fixture;
    const { tarballs, packedIntegrity } = await packOfflineFixture(fixture);
    const { host, env, path } = await offlineHost(fixture, tarballs);
    // Offline ensures this tiny probe cannot silently substitute registry packages.
    await run(pnpm, ["install", "--offline", "--no-frozen-lockfile"], host, { env });
    const resolved = await readFile(path, "utf8");
    await assertOfflineResolution(resolved, manager, host, tarballs, packedIntegrity);
    await run(pnpm, ["install", "--offline", "--frozen-lockfile"], host, { env });
    expect(await readFile(path, "utf8")).toBe(resolved);
    const installed = await assertInstalledHost(host, env, [repositoryRoot]);
    expect(Object.keys(installed)).toEqual(MANDATORY_FIRST_PARTY);
    expect(installed["zudo-composer"]).toMatch(/\/server\/dev-server[.]mjs$/u);
    expect(installed["@zudo-composer/component-contract"]).toMatch(/\/dist\/index[.]js$/u);
    // pnpm 11 verifies dependencies before exec/run; the rewritten manifest and
    // frozen lockfile must stay coherent when the actual host command starts.
    const executed = await run(pnpm, ["exec", "node", "--input-type=module", "-e", "import { packed } from 'zudo-composer'; console.log(packed);"], host, { env });
    expect(executed.stdout.trim()).toBe("true");
    const { stdout } = await run(process.execPath, ["--input-type=module", "-e", `
      import assert from 'node:assert/strict';
      import { realpath } from 'node:fs/promises';
      import { createRequire } from 'node:module';
      import { resolve } from 'node:path';
      import { fileURLToPath } from 'node:url';
      import { contractEntry } from 'zudo-composer';
      const host = createRequire(resolve('package.json'));
      assert.throws(() => host.resolve('@zudo-composer/component-contract/package.json'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
      assert.throws(() => host.resolve('@zudo-composer/component-contract'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
      console.log(await realpath(fileURLToPath(contractEntry)));
    `], host, { env });
    expect(stdout.trim()).toBe(installed["@zudo-composer/component-contract"]);
  });

  it("repackages a broken files allowlist and fails an actual runtime import from that tarball", async () => {
    const { workspace, manager, cache, env } = await offlineFixture();
    const source = join(workspace, "tool");
    const engines = { pnpm: packageManager.split("@")[1]!.split("+")[0]! };
    await put(source, "pnpm-workspace.yaml", "packages: []\noffline: true\n");
    await put(source, "pnpm-lock.yaml", manager);
    await put(source, "package.json", JSON.stringify({ name: "zudo-composer", version: "1.0.0", packageManager, engines, files: ["plugins"] }));
    await put(source, MISSING_RUNTIME, "export const root = true;");
    await put(source, "plugins/entry.mjs", "import './roots.mjs';");
    const good = await packPackage(source, join(workspace, "tarballs"), env);
    expect(await readFile(join(source, "pnpm-lock.yaml"), "utf8")).toBe(manager);
    expect((await tree(cache)).filter((path) => /(^|\/)metadata(-|\/|$)/u.test(path))).toEqual([]);
    const originalIntegrity = await archiveIntegrity(good);
    const broken = await packMissingRuntime(good, workspace, { packageManager, manager, env });
    expect((await tree(cache)).filter((path) => /(^|\/)metadata(-|\/|$)/u.test(path))).toEqual([]);
    expect(await archiveIntegrity(good)).toBe(originalIntegrity);
    expect(await archiveIntegrity(broken)).not.toBe(originalIntegrity);
    const installed = join(workspace, "installed");
    await mkdir(installed);
    await run("tar", ["-xzf", broken.slice(5), "-C", installed], workspace);
    expect(JSON.parse(await readFile(join(installed, "package/package.json"), "utf8")).engines).toEqual(engines);
    await expect(run(process.execPath, [join(installed, "package/plugins/entry.mjs")], installed)).rejects.toThrow("roots.mjs");
    expect(await readFile(join(source, MISSING_RUNTIME), "utf8")).toBe("export const root = true;");
  });

  it("proves a hoisted control import resolves in the source host but fails in its isolated copy", async () => {
    const root = await temporary();
    const sourceHost = join(root, "packages/host");
    const hostRoot = join(await temporary(), "host");
    for (const host of [sourceHost, hostRoot]) {
      await put(host, "package.json", JSON.stringify(declared()));
      await put(host, "zudo-composer.config.mjs", "export default {};\n");
    }
    const env = isolatedEnvironment([root]);
    const planted = await plantHoistedDependency({ root, sourceHost, hostRoot, env });
    try {
      expect(await readFile(join(sourceHost, "zudo-composer.config.mjs"), "utf8")).toBe("export default {};\n");
      expect(await readFile(join(hostRoot, "zudo-composer.config.mjs"), "utf8")).toContain(planted.name);
      await expect(run(process.execPath, [join(hostRoot, "zudo-composer.config.mjs")], hostRoot, { env })).rejects.toThrow(planted.name);
    } finally {
      await planted.remove();
    }
    expect(await readdir(join(root, "node_modules"))).toEqual([]);
  });
});

async function freePort() {
  const server = createServer();
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  await new Promise<void>((closed, reject) => server.close((error) => error ? reject(error) : closed()));
  return address.port;
}

describe("packed server shutdown", () => {
  it("waits beyond five seconds for a launcher descendant to release its lease before returning", async () => {
    const host = await temporary();
    const port = await freePort();
    const before = await tree(host);
    const childFile = join(host, "server.mjs");
    await writeFile(childFile, `
      import { createServer } from 'node:http';
      import { writeFile, unlink } from 'node:fs/promises';
      await writeFile('.zudo-authoring.lock', 'owned');
      const server = createServer((_request, response) => response.end('ready'));
      server.listen(${port}, '127.0.0.1');
      process.on('SIGTERM', () => {
        server.close(async () => {
          await new Promise(resolve => setTimeout(resolve, 5_200));
          await unlink('.zudo-authoring.lock');
          process.exit(0);
        });
      });
    `);
    const args = ["--input-type=module", "-e", `
      import { spawn } from 'node:child_process';
      spawn(process.execPath, [${JSON.stringify(childFile)}], { stdio: 'inherit' });
      process.on('SIGTERM', () => process.exit(0));
    `];
    const server = await startHostServer(host, { port, command: process.execPath, args });
    try {
      expect(await readFile(join(host, ".zudo-authoring.lock"), "utf8")).toBe("owned");
      await server.stop();
      await expect(readFile(join(host, ".zudo-authoring.lock"))).rejects.toMatchObject({ code: "ENOENT" });
      await assertConfinedWrites(host, [...before, "server.mjs"]);
    } finally {
      await server.stop();
    }
  }, 15_000);
});

describe("failed server startup cleanup", () => {
  it("kills a surviving grandchild when the detached launcher exits during startup", async () => {
    const host = await temporary();
    const pulse = join(host, "pulse");
    const childFile = join(host, "child.mjs");
    await writeFile(childFile, `import { writeFileSync } from 'node:fs';\nwriteFileSync('child-pid', String(process.pid));\nsetInterval(() => writeFileSync(${JSON.stringify(pulse)}, String(Date.now())), 10);\n`);
    const args = ["--input-type=module", "-e", `
      import { spawn } from 'node:child_process';
      import { existsSync } from 'node:fs';
      spawn(process.execPath, [${JSON.stringify(childFile)}], { stdio: 'ignore' });
      const timer = setInterval(() => { if (existsSync('child-pid')) { clearInterval(timer); console.error('startup-fixture-failed'); process.exit(23); } }, 10);
    `];
    await expect(startHostServer(host, { port: await freePort(), command: process.execPath, args })).rejects.toThrow("startup-fixture-failed");
    const first = await readFile(pulse, "utf8").catch(() => "no pulse");
    await delay(75);
    expect(await readFile(pulse, "utf8").catch(() => "no pulse")).toBe(first);
    const pid = Number(await readFile(join(host, "child-pid"), "utf8"));
    // Linux may briefly retain an exited orphan as a zombie until init reaps it.
    const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
    expect(stat === "" || /^\d+ \(.+\) Z /u.test(stat)).toBe(true);
  });

  it("rejects spawn errors immediately without leaving the readiness poll alive", async () => {
    await expect(startHostServer(await temporary(), { port: await freePort(), command: "/absent-packed-host-launcher" })).rejects.toThrow("ENOENT");
  });
});
