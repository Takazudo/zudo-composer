import { readFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requireIsolatedRoots } from "./isolated-roots";
import { requireHostRoot } from "./isolated-host";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
/** Source contract only: never reports a browser run or visual acceptance. */
describe("final browser acceptance source contract", () => {
  it("rejects missing, default, unresolved and unrelated roots before browser server startup", () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "zudo-composer-site-project-browser-")));
    try {
      const releaseRoot = join(parent, "release"), assetsRoot = join(parent, "assets"), dataRoot = join(parent, "data");
      for (const root of [releaseRoot, assetsRoot, dataRoot]) mkdirSync(root);
      const env = { ZUDO_SITE_PROJECT_ROOT: releaseRoot, ZUDO_ASSETS_STORE_ROOT: assetsRoot, ZUDO_DATA_ROOT: dataRoot };
      expect(requireIsolatedRoots(env)).toEqual({ releaseRoot, assetsRoot, dataRoot });
      for (const invalid of [{}, { ZUDO_SITE_PROJECT_ROOT: releaseRoot }, { ...env, ZUDO_ASSETS_STORE_ROOT: "assets-store" },
        { ...env, ZUDO_ASSETS_STORE_ROOT: join(process.cwd(), "assets-store") }, { ...env, ZUDO_ASSETS_STORE_ROOT: `${assetsRoot}/` },
        { ...env, ZUDO_ASSETS_STORE_ROOT: releaseRoot }, { ...env, ZUDO_DATA_ROOT: undefined },
        { ...env, ZUDO_DATA_ROOT: join(process.cwd(), "data") }, { ...env, ZUDO_DATA_ROOT: assetsRoot }]) expect(() => requireIsolatedRoots(invalid)).toThrow();
      const config = read("playwright.site-project.config.ts");
      expect(config).toContain("requireIsolatedRoots(process.env)");
      expect(config).toContain("ZUDO_ASSETS_STORE_ROOT: assetsRoot"); expect(config).toContain("ZUDO_DATA_ROOT: dataRoot");
      expect(config).toContain("reuseExistingServer: false");
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });
  it("isolates release and Assets beneath one cleaned temporary parent for child processes only", () => {
    const runner = read("scripts/run-site-project-browser.mjs");
    expect(runner).toContain('"seed", "--from", join(root, "packages/demo-sample/site-project.json")');
    expect(runner).toContain('join(temporaryRoot, "release")');
    expect(runner).toContain('join(temporaryRoot, "assets")');
    expect(runner).toContain('join(temporaryRoot, "data")');
    expect(runner).toContain('cp(join(root, SAMPLE_ASSETS_DIR), assetsRoot, { recursive: true })');
    expect(runner).toContain('import { SAMPLE_ASSETS_DIR } from "./sample-assets-path.mjs"');
    expect(runner).toContain("ZUDO_SITE_PROJECT_ROOT: releaseRoot");
    expect(runner).toContain("ZUDO_ASSETS_STORE_ROOT: assetsRoot");
    expect(runner).toContain("ZUDO_DATA_ROOT: dataRoot");
    expect(runner).toMatch(/finally\s*\{\s*await rm\(temporaryRoot, \{ recursive: true, force: true \}\)/);
    expect(runner).not.toMatch(/process\.env\.\w+\s*=/);
    expect(read("server/site-project-local/cli.ts")).toContain("validateAssetStoreRoot(process.env.ZUDO_ASSETS_STORE_ROOT)");
    const vite = read("vite.config.ts");
    expect(vite).toContain("process.env.ZUDO_ASSETS_STORE_ROOT");
    // Matched as arguments rather than as one exact literal: this asserts that
    // the release plugin is handed the isolated Assets root AND the resolved
    // pack, not that its argument list never grows. Without the pack the
    // release toolchain cannot resolve — it never falls back to a bundled one —
    // and every release request answers `unavailable`, which is what left this
    // repository's own Review route inoperable.
    expect(vite).toMatch(/releaseApiPlugin\(\{[^}]*\bassetsStoreRoot\b[^}]*\}\)/u);
    expect(vite).toMatch(/releaseApiPlugin\(\{[^}]*packIdentity: componentPack\.identity[^}]*\}\)/u);
    expect(vite).toMatch(/composerFileProviderPlugin\(\{[\s\S]*?\bassetsStoreRoot,/);
  });
  it("makes the installed-host lane own a disposable host project and reject direct config launch", () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "zudo-composer-host-browser-")));
    try {
      const hostRoot = join(parent, "host");
      mkdirSync(hostRoot);
      expect(requireHostRoot({ ZUDO_COMPOSER_HOST_ROOT: hostRoot })).toBe(hostRoot);
      // A real project root, a relative path, and the temporary parent itself
      // all have to be refused: this lane authors files beneath what it is given.
      for (const invalid of [{}, { ZUDO_COMPOSER_HOST_ROOT: "host" }, { ZUDO_COMPOSER_HOST_ROOT: parent },
        { ZUDO_COMPOSER_HOST_ROOT: process.cwd() }, { ZUDO_COMPOSER_HOST_ROOT: `${hostRoot}/` }]) {
        expect(() => requireHostRoot(invalid)).toThrow();
      }
      const runner = read("scripts/run-host-browser.mjs"), config = read("playwright.host.config.ts");
      expect(JSON.parse(read("package.json")).scripts["test:browser:host"]).toBe("node scripts/run-host-browser.mjs");
      expect(config).toContain("requireHostRoot(process.env)");
      expect(config).toContain("reuseExistingServer: false");
      // The bin, rooted at the disposable host — not this repository's own Vite.
      expect(config).toContain('"bin/zudo-composer.mjs"');
      expect(config).toContain("--strict-port");
      expect(runner).toContain('mkdtemp(join(tmpdir(), "zudo-composer-host-browser-"))');
      expect(runner).toMatch(/finally\s*\{\s*await rm\(temporaryRoot, \{ recursive: true, force: true \}\)/);
      expect(runner).not.toMatch(/process\.env\.\w+\s*=/);
      // The installed seed command owns the release protocol; this fixture
      // supplies committed input and invokes it in its disposable host.
      expect(runner).toContain('cpSync(join(root, "packages/demo-sample/site-project.json"), join(hostRoot, "site-project.json"))');
      expect(runner).toContain('cpSync(join(root, SAMPLE_ASSETS_DIR), join(hostRoot, "cms/assets"), { recursive: true })');
      expect(runner).toContain('import { SAMPLE_ASSETS_DIR } from "./sample-assets-path.mjs"');
      expect(runner).toContain('[join(root, "bin/zudo-composer.mjs"), "seed", "--ready-workspace"], { cwd: hostRoot }');
      expect(runner).toContain('authoringAuthority: "source"');
      for (const operation of ["plan", "apply", "build", "activate"]) expect(runner).not.toContain(`operation: "${operation}"`);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });
});
