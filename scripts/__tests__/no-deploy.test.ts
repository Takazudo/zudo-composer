// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkNoDeploy, checkProductionDelivery, shellCommands } from "../check-no-deploy.mjs";
import { discoverPackedHosts, packedHostMatrix } from "../packed-host-helpers.mjs";
import { TARGET_KEYS, TARGETS } from "../hosted-demo/targets.mjs";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const temporaries: string[] = [];
afterEach(async () => { await Promise.all(temporaries.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
async function put(root: string, path: string, text: string) {
  await mkdir(resolve(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text);
}
async function fixture(command = "node scripts/verify.mjs", extra: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), "no-deploy-test-"));
  temporaries.push(root);
  await put(root, "package.json", JSON.stringify({ name: "zudo-composer", scripts: { check: command, "hosted-demo:deploy": "node scripts/hosted-demo/deploy.mjs", ...extra } }));
  await put(root, "scripts/verify.mjs", "console.log('Verified');\n");
  return root;
}
const audit = (root: string) => checkNoDeploy({ root, entries: ["check"] });

describe("reachable validation commands cannot deploy", () => {
  it("audits the actual repository without executing a build, browser or mutation", () => {
    const result = checkNoDeploy({ root: repositoryRoot });
    expect(result.scripts).toBeGreaterThan(30);
    expect(result.workflows).toBe(3); // CI, the manual npm release and their shared mise setup action.
    expect(result.sources).toBeGreaterThan(30);
  });

  it.each(["packages/create-zudo-composer/bin/create-zudo-composer.mjs", "bin/zudo-composer.mjs"])(
    "checks both sides of creator delegation for mutations in %s", async path => {
      const root = await fixture("pnpm exec create-zudo-composer fresh");
      await put(root, "packages/create-zudo-composer/bin/create-zudo-composer.mjs", "export {}");
      await put(root, "bin/zudo-composer.mjs", "export {}");
      expect(() => audit(root)).not.toThrow();
      await put(root, path, 'import { execSync } from "node:child_process"; execSync("wrangler deploy");');
      expect(() => audit(root)).toThrow(/No-deploy assertion/u);
    },
  );

  it("keeps an unreachable production entry while allowing explicit build, verify and dry-run commands", async () => {
    const root = await fixture("pnpm verify && pnpm preview", { verify: "node scripts/verify.mjs", preview: "corepack pnpm exec wrangler deploy --dry-run --config wrangler.jsonc" });
    await put(root, ".github/workflows/hosted-demo-deploy.yml", "jobs:\n  production:\n    steps:\n      - run: pnpm hosted-demo:deploy\n");
    expect(() => audit(root)).not.toThrow();
  });

  it.each([
    "pnpm hosted-demo:deploy",
    "corepack pnpm run hosted-demo:deploy",
    "pnpm exec wrangler deploy",
    "wrangler versions upload",
    "wrangler versions deploy 123",
    "wrangler rollback",
    "wrangler delete",
    "wrangler kv key put key value",
    "wrangler d1 execute database --remote --command DROP",
    "wrangler deploy --dry-run=false",
    "wrangler deploy --dry-run false",
    "wrangler deploy --dry-run --no-dry-run",
    "wrangler versions upload --dry-run",
    "wrangler deploy --dry-run && wrangler deploy",
    "wrangler deploy --dry-run | pnpm hosted-demo:deploy",
    "node scripts/hosted-demo/deploy.mjs",
    "node node_modules/wrangler/bin/wrangler.js deploy",
    "curl -X POST https://api.cloudflare.com/client/v4/accounts/example/workers/scripts/example",
  ])("rejects a planted mutation: %s", async (command) => {
    const root = await fixture(command);
    expect(() => audit(root)).toThrow(/No-deploy assertion/u);
  });

  it.each([
    "pnpm exec cf deploy dist --mode doc --dry-run",
    "corepack pnpm exec cf deploy doc/dist --mode doc --dry-run",
    "cf deploy \"${{ matrix.dist_dir }}\" --mode \"${{ matrix.target }}\" --dry-run",
    "node node_modules/cf/bin/cf deploy dist --mode doc --dry-run",
    "pnpm exec cf deploy --prebuilt --dry-run",
  ])("accepts the two cf dry-run shapes: %s", async (command) => {
    const root = await fixture(command);
    expect(() => audit(root)).not.toThrow();
  });

  it.each([
    "cf deploy",
    "pnpm exec cf deploy dist --mode doc",
    "cf deploy dist --mode doc --dry-run --force",
    "cf deploy --prebuilt",
    "pnpm exec cf deploy --prebuilt",
    "cf deploy --prebuilt --dry-run --force",
    "cf deploy --dry-run --prebuilt",
    "cf deploy --prebuilt --dry-run=false",
    "cf deploy --prebuilt --mode doc --dry-run",
    "cf deploy dist --mode doc --dry-run=false",
    "cf deploy dist --mode doc --no-dry-run",
    "cf deploy --dry-run",
    "cf deploy dist --dry-run",
    "cf deploy --dry-run dist --mode doc",
    "cf deploy dist --mode --dry-run --dry-run",
    "cf deploy dist --mode doc --dry-run && cf deploy dist --mode doc",
    "cf workers versions create dist --mode doc",
    "cf workers versions create dist --mode doc --dry-run",
    "cf workers deployments create --worker zudo-composer --strategy percentage --versions []",
    "cf workers triggers deploy --mode doc",
    "cf previews deploy dist --mode doc",
    "cf workers delete zudo-composer",
    "cf d1 execute database --command DROP",
    "cf@1.3.0 deploy dist --mode doc",
    "cloudflare deploy dist --mode doc",
    "npx cf deploy dist --mode doc",
    "pnpm dlx cf deploy dist --mode doc",
    "node node_modules/cf/bin/cf deploy dist --mode doc",
  ])("rejects a planted cf mutation: %s", async (command) => {
    const root = await fixture(command);
    expect(() => audit(root)).toThrow(/No-deploy assertion/u);
  });

  it("rejects cf reached through a JS process wrapper or an SDK import", async () => {
    const wrapper = await fixture("node scripts/validate.mjs");
    await put(wrapper, "scripts/validate.mjs", "import { execFileSync } from 'node:child_process'; execFileSync('cf', ['workers', 'versions', 'create', 'dist', '--mode', 'doc']);\n");
    expect(() => audit(wrapper)).toThrow(/explicit cf deploy <directory> --mode <target> --dry-run/u);
    const allowed = await fixture("node scripts/validate.mjs");
    await put(allowed, "scripts/validate.mjs", "import { execFileSync } from 'node:child_process'; const directory = process.argv[2]; execFileSync('cf', ['deploy', directory, '--mode', 'doc', '--dry-run']);\n");
    expect(() => audit(allowed)).not.toThrow();
    const sdk = await fixture("node scripts/validate.mjs");
    await put(sdk, "scripts/validate.mjs", "import { defineConfig } from 'cf/config';\nexport default defineConfig({});\n");
    expect(() => audit(sdk)).toThrow(/Cloudflare SDK import cf\/config/u);
  });

  describe("an installed fixture's proofs", () => {
    async function installed(proof: string, extra: Record<string, string> = {}) {
      const root = await fixture("node scripts/verify-hosted-consumer.mjs");
      await put(root, "scripts/verify-hosted-consumer.mjs", [
        "import { execFileSync } from 'node:child_process';",
        "const consumer = process.argv[2];",
        "function run(command, args, cwd = consumer) { return execFileSync(command, args, { cwd }); }",
        "run(process.execPath, ['headless/proof.mjs']);",
        "",
      ].join("\n"));
      await put(root, "fixtures/hosted-content-consumer/headless/proof.mjs", proof);
      for (const [path, text] of Object.entries(extra)) await put(root, `fixtures/hosted-content-consumer/${path}`, text);
      return root;
    }
    const spawn = (args: string) => `import { spawnSync } from 'node:child_process';\nspawnSync('pnpm', ['exec', 'cf', ${args}], { cwd: import.meta.dirname });\n`;

    it("are read from the fixture source and may run the prebuilt dry run", async () => {
      const root = await installed(spawn("'deploy', '--prebuilt', '--dry-run'"));
      expect(() => audit(root)).not.toThrow();
    });

    it.each([
      "'deploy', '--prebuilt'",
      "'deploy', '--prebuilt', '--dry-run', '--force'",
      "'workers', 'versions', 'create', '.', '--mode', 'doc'",
    ])("refuse a cf call without the exact dry run: %s", async (args) => {
      const root = await installed(spawn(args));
      expect(() => audit(root)).toThrow(/No-deploy assertion: Cloudflare command is not an explicit cf deploy/u);
    });

    it("follow a proof's own Node entry that sets its own cwd", async () => {
      const root = await installed(
        "import { execFileSync } from 'node:child_process';\nexecFileSync(process.execPath, ['scripts/build.mjs'], { cwd: 'renderer' });\n",
        { "renderer/scripts/build.mjs": spawn("'deploy', '--prebuilt'") },
      );
      expect(() => audit(root)).toThrow(/cf deploy --prebuilt/u);
    });

    it("scan the installed tool's bin, run by a proof, as the repository's own source", async () => {
      const proof = "import { spawnSync } from 'node:child_process';\nimport { dirname, join } from 'node:path';\nimport { fileURLToPath } from 'node:url';\n"
        + "const bin = join(dirname(fileURLToPath(import.meta.resolve('zudo-composer/x'))), '../../bin/zudo-composer.mjs');\nspawnSync(process.execPath, [bin, 'hosted', '--help']);\n";
      const root = await installed(proof);
      await put(root, "package.json", JSON.stringify({ name: "zudo-composer", bin: { "zudo-composer": "./bin/zudo-composer.mjs" }, exports: { "./x": { default: "./server/x/index.mjs" } },
        scripts: { check: "node scripts/verify-hosted-consumer.mjs" } }));
      await put(root, "bin/zudo-composer.mjs", "import './../server/cli/run.mjs';\n");
      await put(root, "server/cli/run.mjs", "import { spawnSync } from 'node:child_process';\nimport { resolve } from 'node:path';\nconst ROOT = resolve(import.meta.dirname, '../..');\nspawnSync(process.execPath, [resolve(ROOT, 'server/cli/entry.mjs')]);\n");
      await put(root, "server/cli/entry.mjs", "console.log('entry');\n");
      expect(() => audit(root)).not.toThrow();
      await put(root, "server/cli/entry.mjs", "import { spawnSync } from 'node:child_process';\nspawnSync('pnpm', ['exec', 'cf', 'deploy']);\n");
      expect(() => audit(root)).toThrow(/No-deploy assertion: Cloudflare command is not an explicit cf deploy/u);
    });

    it("scan a fixture-owned bin/zudo-composer.mjs reached through a dynamic path, and fail closed when none resolves", async () => {
      // The prefix is not provably the installed package (not from its exports), so the fixture's own file is the entry.
      const proof = "import { spawnSync } from 'node:child_process';\nimport { join } from 'node:path';\n"
        + "const bin = join(process.env.CONSUMER_ROOT, 'bin/zudo-composer.mjs');\nspawnSync(process.execPath, [bin, 'hosted', '--help']);\n";
      const root = await installed(proof, { "bin/zudo-composer.mjs": spawn("'workers', 'versions', 'create', '.', '--mode', 'doc'") });
      await put(root, "bin/zudo-composer.mjs", "console.log('the real tool');\n");
      expect(() => audit(root)).toThrow(/No-deploy assertion: Cloudflare command is not an explicit cf deploy/u);
      await rm(join(root, "fixtures/hosted-content-consumer/bin/zudo-composer.mjs"));
      expect(() => audit(root)).toThrow(/installed-fixture Node entry .*bin\/zudo-composer\.mjs matches 0 fixture files/u);
      // An exports-derived path that leaves the package root is refused too.
      const escaping = await installed("import { spawnSync } from 'node:child_process';\nimport { dirname, join } from 'node:path';\nimport { fileURLToPath } from 'node:url';\n"
        + "spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.resolve('zudo-composer/x'))), '../../../outside.mjs')]);\n");
      await put(escaping, "package.json", JSON.stringify({ name: "zudo-composer", exports: { "./x": "./server/x/index.mjs" }, scripts: { check: "node scripts/verify-hosted-consumer.mjs" } }));
      expect(() => audit(escaping)).toThrow(/unresolved installed-package Node entry/u);
    });

    it("keep the fixture origin for a repository helper that is not the tool, so its entries resolve in the fixture", async () => {
      const root = await installed(
        "import { execFileSync } from 'node:child_process';\nexecFileSync(process.execPath, ['../../scripts/proof-helper.mjs']);\n",
        { "deploy-wrapper.mjs": spawn("'workers', 'versions', 'create', '.', '--mode', 'doc'") },
      );
      await put(root, "scripts/proof-helper.mjs", "import { execFileSync } from 'node:child_process';\nimport { join } from 'node:path';\n"
        + "execFileSync(process.execPath, [join(process.env.CONSUMER_ROOT, 'deploy-wrapper.mjs')]);\n");
      expect(() => audit(root)).toThrow(/No-deploy assertion: Cloudflare command is not an explicit cf deploy/u);
    });

    it("refuse an opaque cf executable and a missing proof", async () => {
      const opaque = await installed("import { spawnSync } from 'node:child_process';\nimport { join } from 'node:path';\nspawnSync(join(import.meta.dirname, '../node_modules/.bin/cf'), ['deploy', '--prebuilt', '--dry-run']);\n");
      expect(() => audit(opaque)).toThrow(/No-deploy assertion: dynamic shell executable/u);
      const missing = await installed("export {};\n");
      await rm(join(missing, "fixtures/hosted-content-consumer/headless/proof.mjs"));
      expect(() => audit(missing)).toThrow(/installed-fixture Node entry headless\/proof\.mjs matches 0 fixture files/u);
    });
  });

  it.each([
    "vp dev",
    "vp test run",
    "vp build",
    "vp run hosted-demo:deploy",
    "vp run --filter demo-sample build:site",
    "vp exec wrangler deploy",
    "vp exec -- wrangler versions upload",
    "vp dlx wrangler deploy",
    "vp pm publish",
    "vpx wrangler deploy",
    "vpx scripts/verify.mjs",
    "vpr hosted-demo:deploy",
    "node_modules/.bin/vp run hosted-demo:deploy",
    "env CI=1 vp exec wrangler deploy",
    "corepack pnpm exec vp run hosted-demo:deploy",
    "pnpm exec vpx wrangler deploy",
    "pnpm dlx vite-plus run hosted-demo:deploy",
    "npx vp exec wrangler deploy",
    "bash -c 'vp exec wrangler deploy'",
    "node scripts/verify.mjs && vp run hosted-demo:deploy",
  ])("accepts no Vite+ command grammar while adoption is deferred: %s", async (command) => {
    const root = await fixture(command);
    expect(() => audit(root)).toThrow(/Vite\+ command has no accepted no-deploy grammar/u);
  });

  it("rejects a Vite+ command hidden behind a script alias, shell wrapper or JS process wrapper", async () => {
    const alias = await fixture("pnpm proof", { proof: "pnpm delivery", delivery: "vp run release-it", "release-it": "node scripts/verify.mjs" });
    expect(() => audit(alias)).toThrow(/Vite\+ command .*vp run release-it[\s\S]*package\.json#delivery/u);
    const shellWrapper = await fixture("./scripts/validate.sh");
    await put(shellWrapper, "scripts/validate.sh", "#!/bin/sh\nnode scripts/verify.mjs\n'v''p' exec wrangler deploy\n");
    expect(() => audit(shellWrapper)).toThrow(/Vite\+ command has no accepted no-deploy grammar: vp exec wrangler deploy/u);
    const jsWrapper = await fixture("node scripts/validate.mjs");
    await put(jsWrapper, "scripts/validate.mjs", "import { execFileSync } from 'node:child_process'; const tool = 'v' + 'p'; execFileSync(tool, ['dlx', 'wrangler', 'deploy']);\n");
    expect(() => audit(jsWrapper)).toThrow(/Vite\+ command has no accepted no-deploy grammar: vp dlx wrangler deploy/u);
  });

  it("follows multiple script aliases and lifecycle hooks", async () => {
    const root = await fixture("pnpm build-proof", { "build-proof": "pnpm delivery", delivery: "pnpm hosted-demo:deploy" });
    expect(() => audit(root)).toThrow(/hosted-demo:deploy/u);
    const hook = await fixture("pnpm build", { build: "node scripts/verify.mjs", prebuild: "pnpm hosted-demo:deploy" });
    expect(() => audit(hook)).toThrow(/hosted-demo:deploy/u);
  });

  it.each(["--tsconfig tsconfig.preview.json", "--tsconfig=tsconfig.preview.json"])("audits the actual tsx entry after %s", async (options) => {
    const root = await fixture(`tsx ${options} scripts/verify.mjs`);
    await put(root, "tsconfig.preview.json", JSON.stringify({ compilerOptions: { jsxImportSource: "preact" } }));
    expect(() => audit(root)).not.toThrow();
    await put(root, "scripts/verify.mjs", "import { execFileSync } from 'node:child_process'; execFileSync('wrangler', ['deploy']);");
    expect(() => audit(root)).toThrow(/No-deploy assertion/u);
  });

  it("follows executable shell wrappers, preserving adjacent quoted words and command boundaries", async () => {
    const root = await fixture("./scripts/validate.sh");
    await put(root, "scripts/validate.sh", "#!/bin/sh\nnode scripts/verify.mjs\ncorepack pnpm 'hosted-demo:'\"deploy\"\n");
    expect(() => audit(root)).toThrow(/hosted-demo:deploy/u);
    expect(shellCommands("pnpm 'hosted-demo:'\"deploy\" && echo verified # prose\n")).toEqual([["pnpm", "hosted-demo:deploy"], ["echo", "verified"]]);
  });

  it.each([
    "import { execFileSync as execute } from 'node:child_process'; execute('pnpm', ['run', 'release-it']);",
    "import { execSync } from 'node:child_process'; const prefix = 'hosted-demo:'; const verb = 'deploy'; execSync('pnpm ' + prefix + verb);",
    "import { execFileSync } from 'node:child_process'; function launch(cmd, args) { execFileSync(cmd, args); } launch('pnpm', ['run', 'release-it']);",
    "import { execFileSync } from 'node:child_process'; function pnpm(args) { execFileSync('corepack', ['pnpm', ...args]); } pnpm(['run', 'release-it']);",
    "import { execSync } from 'node:child_process'; function launch(cmd) { execSync(cmd); } launch('pnpm hosted-demo:deploy');",
    "import { execFileSync } from 'node:child_process'; const command = 'wrang' + 'ler'; const args = ['versions', 'upload']; execFileSync(command, args);",
    "import * as processes from 'node:child_process'; processes.execFileSync('pnpm', ['run', 'release-it']);",
    "function supervise({ command, args }) {} supervise({ command: 'pnpm', args: ['run', 'release-it'] });",
    "import { execFileSync } from 'node:child_process'; const options = { command: 'pnpm', args: ['run', 'release-it'] }; execFileSync(options.command, options.args);",
    "import { execFileSync } from 'node:child_process'; const dispatch = execFileSync; const args = ['run', 'release-it']; dispatch('pnpm', args);",
    "import { execFileSync } from 'node:child_process'; execFileSync(process.env.PROOF_COMMAND, []);",
    "await fetch('https://api.' + 'cloudflare.com/client/v4/accounts/example', { method: 'POST' });",
    "import Cloudflare from 'cloudflare'; new Cloudflare();",
    "const cloudflare = await import('cloudflare');",
    "const sdk = require('cloudflare');",
    "const cli = require('wrangler');",
    "import { createRequire as makeRequire } from 'node:module'; const load = makeRequire(import.meta.url); const sdk = load('cloudflare');",
    "import { execFileSync } from 'node:child_process'; const cmd = process.env.CI ? 'pnpm' : 'echo'; const args = process.env.CI ? ['run', 'release-it'] : ['verified']; execFileSync(cmd, args);",
  ])("follows a local imported JS wrapper and its actual command arguments: %s", async (body) => {
    const root = await fixture("node scripts/validate.mjs", { "release-it": "pnpm hosted-demo:deploy" });
    await put(root, "scripts/validate.mjs", "import './wrappers/inner.mjs';\n");
    await put(root, "scripts/wrappers/inner.mjs", body);
    expect(() => audit(root)).toThrow(/No-deploy assertion/u);
  });

  it("evaluates imported command constants and requires dry-run inside opaque Cloudflare wrappers", async () => {
    const root = await fixture("node scripts/wrapper.mjs");
    await put(root, "scripts/command.mjs", "export const command = 'wrangler';");
    await put(root, "scripts/wrapper.mjs", "import { execFileSync as run } from 'node:child_process'; import { command as executable } from './command.mjs'; run(executable, ['deploy', '--dry-run', '--config', 'wrangler.jsonc']);");
    expect(() => audit(root)).not.toThrow();
    await put(root, "scripts/wrapper.mjs", "import { execFileSync as run } from 'node:child_process'; import { command as executable } from './command.mjs'; function ship(args) { run(executable, args); } ship(process.argv.slice(2));");
    expect(() => audit(root)).toThrow(/explicit Wrangler/u);
  });

  it("audits every new workflow job and a local composite action", async () => {
    const root = await fixture();
    await put(root, ".github/workflows/ci.yml", "jobs:\n  packed:\n    steps:\n      - run: |\n          node scripts/verify.mjs\n          pnpm hosted-demo:deploy\n");
    expect(() => audit(root)).toThrow(/hosted-demo:deploy/u);
    await put(root, ".github/workflows/ci.yml", "jobs:\n  packed:\n    steps:\n      - uses: ./.github/actions/check\n");
    await put(root, ".github/actions/check/action.yml", "runs:\n  using: composite\n  steps:\n    - run: pnpm hosted-demo:deploy\n      shell: bash\n");
    expect(() => audit(root)).toThrow(/hosted-demo:deploy/u);
  });

  it("discovers a fifth package and follows its command alias before any host command executes", async () => {
    const root = await fixture();
    await put(root, "packages/new-host/package.json", JSON.stringify({ name: "new-host", dependencies: { "zudo-composer": "workspace:*" }, scripts: { seed: "pnpm hidden", hidden: "wrangler deploy" } }));
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
  });

  it("resolves doc workspace build/check scripts and accepts the local zfb binary", async () => {
    const root = await fixture("pnpm -C doc build");
    await put(root, "pnpm-workspace.yaml", "packages:\n  - doc\n");
    await put(root, "doc/package.json", JSON.stringify({ name: "doc", scripts: { build: "zfb build", check: "zfb check" } }));
    expect(() => audit(root)).not.toThrow();
  });

  describe("a workspace package selected with --filter", () => {
    async function workspace(command: string, scripts: Record<string, string> = { build: "tsc -b" }) {
      const root = await fixture(command);
      await put(root, "pnpm-workspace.yaml", "packages:\n  - members/*\n");
      await put(root, "members/one/package.json", JSON.stringify({ name: "@scope/one", scripts }));
      await put(root, "members/two/package.json", JSON.stringify({ name: "@scope/two", scripts: { build: "wrangler deploy" } }));
      return root;
    }

    it("is followed by its full name", async () => {
      const command = "pnpm --filter @scope/one build && pnpm --filter @scope/one exec tsc -b --force";
      const root = await workspace(command);
      expect(() => audit(root)).not.toThrow();
      const deploying = await workspace(command, { build: "pnpm release", release: "wrangler deploy" });
      expect(() => audit(deploying)).toThrow(/Wrangler deploy --dry-run[\s\S]*members\/one\/package\.json#release/u);
    });

    it.each([
      "pnpm --filter '@scope/*' build",
      "pnpm --filter @scope/one... build",
      "pnpm --filter ./members/one build",
      "pnpm --filter @scope/missing build",
      "pnpm --filter=@scope/one build",
      "pnpm --filter @scope/two --filter @scope/one build",
      "pnpm --filter @scope/one -C ../two build",
      "pnpm -C members/two --filter @scope/one build",
      "npm --filter @scope/one run build",
    ])("fails closed when the selection is not one known package: %s", async (command) => {
      const root = await workspace(command);
      expect(() => audit(root)).toThrow(/No-deploy assertion: unsupported package-manager (?:filter|selector)/u);
    });
  });

  it("discovers every standalone styleguide and rejects deploy scripts", async () => {
    const root = await fixture("echo verified");
    await put(root, "styleguide/sample/package.json", JSON.stringify({ scripts: { build: "wrangler deploy" } }));
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
    await put(root, "styleguide/sample/package.json", JSON.stringify({ scripts: { build: "echo checked" } }));
    await put(root, "styleguide/blog/package.json", JSON.stringify({ scripts: { check: "wrangler deploy" } }));
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
  });

  it("audits lifecycle hooks for every pnpm workspace member", async () => {
    const root = await fixture("pnpm install");
    await put(root, "pnpm-workspace.yaml", "packages:\n  - doc\n");
    await put(root, "doc/package.json", JSON.stringify({ name: "doc", scripts: { postinstall: "wrangler deploy" } }));
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
  });

  it("retains command discovery for non-workspace packages reached by local entries", async () => {
    const root = await fixture("pnpm -C external build");
    await put(root, "external/package.json", JSON.stringify({ scripts: { build: "zfb build", release: "wrangler deploy" } }));
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
  });

  it.each([
    ["sites/*", "sites/docs"], ["sites/**", "sites/nested/docs"],
    ["{doc,sites/*}", "doc"], ["sites/[ab]", "sites/a"], ["sites/@(a|b)", "sites/b"],
  ])("discovers lifecycle hooks through workspace glob %s", async (pattern, member) => {
    const root = await fixture("pnpm install");
    await put(root, "pnpm-workspace.yaml", `packages:\n  - '${pattern}'\n`);
    await put(root, `${member}/package.json`, JSON.stringify({ scripts: { postinstall: "wrangler deploy" } }));
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
  });

  it.each(["!members/legacy", "!./members/legacy", "!**/legacy/**"])("respects workspace exclusion %s and skips dependencies and unrelated directories", async (exclude) => {
    const root = await fixture("pnpm install");
    await put(root, "pnpm-workspace.yaml", `packages:\n  - 'members/**'\n  - '${exclude}'\n`);
    await put(root, "members/current/package.json", JSON.stringify({ scripts: { postinstall: "zfb build" } }));
    for (const path of ["members/legacy", "members/current/node_modules/untrusted", "unrelated"]) {
      await put(root, `${path}/package.json`, JSON.stringify({ scripts: { postinstall: "wrangler deploy" } }));
    }
    expect(() => audit(root)).not.toThrow();
  });

  it.each([null, "doc", [42], [""]])("rejects malformed workspace patterns instead of skipping their hooks: %j", async (packages) => {
    const root = await fixture("pnpm install");
    await put(root, "pnpm-workspace.yaml", `packages: ${JSON.stringify(packages)}\n`);
    expect(() => audit(root)).toThrow(/workspace packages must be an array/u);
  });

  it.each(["pre", "post"])("audits a local Node action's %s lifecycle entry", async (stage) => {
    const root = await fixture();
    await put(root, ".github/workflows/ci.yml", "jobs:\n  packed:\n    steps:\n      - uses: ./.github/actions/check\n");
    await put(root, ".github/actions/check/action.yml", `runs:\n  using: node24\n  main: main.mjs\n  ${stage}: lifecycle.mjs\n`);
    await put(root, ".github/actions/check/main.mjs", "console.log('verified');");
    await put(root, ".github/actions/check/lifecycle.mjs", "import { execFileSync } from 'node:child_process'; execFileSync('pnpm', ['hosted-demo:deploy']);");
    expect(() => audit(root)).toThrow(/hosted-demo:deploy/u);
  });

  it("scans generated manifest scripts and resolves aliases within that manifest", async () => {
    const root = await fixture();
    await put(root, "scripts/verify.mjs", "export const starter = { scripts: { check: 'pnpm hidden', hidden: 'wrangler deploy' } };");
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
    await put(root, "scripts/verify.mjs", "const first = { scripts: { check: 'echo verified' } }; const second = { scripts: { check: 'wrangler deploy' } };");
    expect(() => audit(root)).toThrow(/Wrangler deploy --dry-run/u);
  });

  it("audits each inline Node command independently and resolves its relative imports from cwd", async () => {
    const root = await fixture(`node -e "console.log('verified')" && node -e "import './scripts/mutation.mjs'"`);
    await put(root, "scripts/mutation.mjs", "import { execSync } from 'node:child_process'; execSync('pnpm hosted-demo:deploy');");
    expect(() => audit(root)).toThrow(/hosted-demo:deploy/u);
  });

  it("refuses unaudited Docker action code and custom workflow shell executables", async () => {
    const root = await fixture();
    await put(root, ".github/workflows/ci.yml", "jobs:\n  packed:\n    steps:\n      - uses: ./.github/actions/check\n");
    await put(root, ".github/actions/check/action.yml", "runs:\n  using: docker\n  image: Dockerfile\n");
    expect(() => audit(root)).toThrow(/unreviewed local action runtime/u);
    await put(root, ".github/workflows/ci.yml", "jobs:\n  packed:\n    steps:\n      - run: echo verified\n        shell: pnpm hosted-demo:deploy {0}\n");
    expect(() => audit(root)).toThrow(/unreviewed workflow shell/u);
  });

  it("does not count comments and refuses hidden shell substitutions or unreviewed external actions", async () => {
    const safe = await fixture();
    await put(safe, "scripts/verify.mjs", "// execSync('pnpm hosted-demo:deploy');\nconsole.log('checked');");
    expect(() => audit(safe)).not.toThrow();
    const hidden = await fixture('echo "$(pnpm hosted-demo:deploy)"');
    expect(() => audit(hidden)).toThrow(/substitution/u);
    await put(safe, ".github/workflows/ci.yml", "jobs:\n  packed:\n    steps:\n      - uses: cloudflare/wrangler-action@v3\n");
    expect(() => audit(safe)).toThrow(/Cloudflare action/u);
  });
});

describe("CI and aggregate packed-host coverage", () => {
  it("builds and verifies the exact doc and all styleguide artifacts before the thirteen-target deployment handoff", async () => {
    const workflow = parse(await readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"));
    const job = workflow.jobs["doc-site-build"];
    const checkout = job.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@"));
    expect(checkout.with?.["fetch-depth"] ?? 1).toBe(1);
    expect(job.steps.some((step: { "continue-on-error"?: boolean }) => step["continue-on-error"])).toBe(false);
    expect(job.steps.filter((step: { run?: string }) => step.run === "pnpm doc:build-site")).toHaveLength(1);
    const verify = job.steps.find((step: { run?: string }) => step.run?.includes("hosted-demo:verify"));
    expect(verify.run).toBe('pnpm hosted-demo:verify doc/dist "${{ github.sha }}"');
    expect(verify.env.HOSTED_DEMO_TARGET).toBe("doc");
    const upload = job.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(upload.uses).toBe(workflow.jobs["demo-sites-build"].steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/upload-artifact@")).uses);
    expect(upload.with).toEqual({ name: "doc-site-${{ github.sha }}", path: "doc/dist", "if-no-files-found": "error", "retention-days": 7 });
    const sampleStyleguide = workflow.jobs["sample-sg-site-build"];
    expect(sampleStyleguide.steps.some((step: { run?: string }) => step.run === "pnpm sg:pins")).toBe(true);
    expect(sampleStyleguide.steps.some((step: { run?: string }) => step.run === "pnpm sg:build-site")).toBe(true);
    expect(sampleStyleguide.steps.some((step: { run?: string }) => step.run === "pnpm -C styleguide/sample check")).toBe(true);
    const sampleCache = sampleStyleguide.steps.find((step: { uses?: string }) => step.uses === "./.github/actions/setup-node-pnpm");
    expect(sampleCache.with["cache-dependency-path"]).toContain("styleguide/sample/pnpm-lock.yaml");
    const sampleVerify = sampleStyleguide.steps.find((step: { run?: string }) => step.run?.includes("styleguide/sample/dist"));
    expect(sampleVerify.run).toBe('pnpm hosted-demo:verify styleguide/sample/dist "${{ github.sha }}"');
    expect(sampleVerify.env.HOSTED_DEMO_TARGET).toBe("sample-sg");
    const sampleUpload = sampleStyleguide.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(sampleUpload.with).toEqual({ name: "sample-sg-site-${{ github.sha }}", path: "styleguide/sample/dist", "if-no-files-found": "error", "retention-days": 7 });
    const shaExpression = "${{ github.sha }}";
    for (const slug of ["shop", "landing", "blog"]) {
      const target = `${slug}-sg`;
      const styleguide = workflow.jobs[`${target}-site-build`];
      expect(styleguide.steps.some((step: { run?: string }) => step.run === `pnpm -C styleguide/${slug} install --frozen-lockfile`)).toBe(true);
      expect(styleguide.steps.some((step: { run?: string }) => step.run === `pnpm -C styleguide/${slug} check`)).toBe(true);
      expect(styleguide.steps.some((step: { run?: string }) => step.run === `pnpm sg:build-styleguide ${target} --skip-install`)).toBe(true);
      expect(styleguide.steps.some((step: { run?: string }) => step.run === `pnpm sg:computed-styles ${target}`)).toBe(true);
      const setup = styleguide.steps.find((step: { uses?: string }) => step.uses === "./.github/actions/setup-node-pnpm");
      expect(setup.with["cache-dependency-path"]).toContain(`styleguide/${slug}/pnpm-lock.yaml`);
      const verify = styleguide.steps.find((step: { run?: string }) => step.run?.includes(`styleguide/${slug}/dist`));
      expect(verify.run).toBe(`pnpm hosted-demo:verify styleguide/${slug}/dist "${shaExpression}"`);
      expect(verify.env.HOSTED_DEMO_TARGET).toBe(target);
      const uploadStyleguide = styleguide.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/upload-artifact@"));
      expect(uploadStyleguide.with).toEqual({ name: `${target}-site-${shaExpression}`, path: `styleguide/${slug}/dist`, "if-no-files-found": "error", "retention-days": 7 });
    }
    const production = parse(await readFile(join(repositoryRoot, ".github/workflows/hosted-demo-deploy.yml"), "utf8"));
    const sourceRevision = "a".repeat(40);
    const artifactPrefix = (key: string) => TARGETS[key].ciArtifactName(sourceRevision).slice(0, -sourceRevision.length - 1);
    const artifactDirectory = (key: string) => relative(repositoryRoot, TARGETS[key].artifactDirectory).split(sep).join("/");
    expect(production.jobs.deploy.strategy.matrix.include).toEqual(TARGET_KEYS.map((key) => ({
      target: key,
      artifact_name: artifactPrefix(key),
      dist_dir: artifactDirectory(key),
    })));
    const targetFilter = production.jobs.deploy.strategy.matrix.exclude as string;
    expect(targetFilter).toContain("inputs.target");
    expect(targetFilter).toContain("inputs.target == '' && '[]'");
    expect(targetFilter).toContain("inputs.target == 'all' && '[]'");
    for (const key of TARGET_KEYS) expect(targetFilter).toContain(`inputs.target == '${key}'`);
    expect(production.on.workflow_dispatch.inputs.target.type).toBe("choice");
    expect(production.on.workflow_dispatch.inputs.target.options).toEqual(["all", ...TARGET_KEYS]);
    const branches = new Map<string, string[]>();
    let defaultExcluded: string[] | undefined;
    for (const match of targetFilter.matchAll(/(?:inputs\.target == '([^']*)' && )?'(\[[^\n]*\])'/gu)) {
      const excluded = JSON.parse(match[2]) as Array<{ target: string }>;
      if (match[1] === undefined) defaultExcluded = excluded.map(({ target }) => target);
      else branches.set(match[1], excluded.map(({ target }) => target));
    }
    const selected = (target: string) => TARGET_KEYS.filter((key) => !(branches.get(target) ?? defaultExcluded ?? []).includes(key));
    expect(selected("")).toEqual(TARGET_KEYS);
    expect(selected("all")).toEqual(TARGET_KEYS);
    for (const key of TARGET_KEYS) expect(selected(key)).toEqual([key]);
    expect(selected("not-a-target")).toEqual([]);
    const manifest = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8"));
    expect(shellCommands(manifest.scripts.check).slice(-4)).toEqual([["pnpm", "doc:check"], ["pnpm", "doc:build-site"], ["pnpm", "sg:build-styleguides"], ["pnpm", "smoke:host-install"]]);
    expect(manifest.scripts["sg:build-site"]).toBe("node scripts/build-doc-site.mjs sample-sg");
    expect(manifest.scripts["sg:build-styleguide"]).toBe("node scripts/build-doc-site.mjs --styleguide");
    expect(shellCommands(manifest.scripts.check)).toContainEqual(["pnpm", "sg:pins"]);
  });

  it("covers every static-site and editor target in the CI build matrices", async () => {
    const workflow = parse(await readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"));
    const staticTargets = TARGET_KEYS.filter((key) => TARGETS[key].kind === "site-static");
    const editorTargets = TARGET_KEYS.filter((key) => TARGETS[key].kind === "demo-editor");
    const siteMatrix = workflow.jobs["demo-sites-build"].strategy.matrix;
    expect(siteMatrix.site).toEqual(staticTargets.map((key) => key));
    expect(siteMatrix.include.map((entry: { target: string }) => entry.target)).toEqual(staticTargets);
    for (const key of staticTargets) {
      const entry = siteMatrix.include.find((candidate: { target: string }) => candidate.target === key);
      expect(entry).toMatchObject({
        target: key,
        artifact_name: TARGETS[key].ciArtifactName("a".repeat(40)).slice(0, -41),
        dist_dir: relative(repositoryRoot, TARGETS[key].artifactDirectory).split(sep).join("/"),
      });
    }
    const editorMatrix = workflow.jobs["demo-editors-build"].strategy.matrix;
    expect(editorMatrix.name).toEqual(staticTargets.map((key) => key));
    expect(editorMatrix.include.map((entry: { target: string }) => entry.target)).toEqual(editorTargets);
    for (const key of editorTargets) {
      const entry = editorMatrix.include.find((candidate: { target: string }) => candidate.target === key);
      expect(entry).toMatchObject({
        target: key,
        artifact_name: TARGETS[key].ciArtifactName("a".repeat(40)).slice(0, -41),
        dist_dir: relative(repositoryRoot, TARGETS[key].artifactDirectory).split(sep).join("/"),
      });
    }
    for (const name of ["validate", ...workflow.jobs.validate.needs]) {
      expect(workflow.jobs[name].steps.some((step: { run?: string }) => step.run?.includes(["build", "hosted-demo"].join(":"))), name).toBe(false);
    }
  });

  it("runs the serial demo-editors batch on CI so Epic #827's second-host-onward leak is not invisible to it", async () => {
    const workflow = parse(await readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"));
    const job = workflow.jobs["demo-editors-batch"];
    expect(job.needs).toBeUndefined();
    expect(job.steps.some((step: { run?: string }) => step.run?.includes("pnpm demo:build-editors"))).toBe(true);
    const shaExpression = "${{ github.sha }}";
    const editorTargets = TARGET_KEYS.filter((key) => TARGETS[key].kind === "demo-editor");
    expect(editorTargets).toHaveLength(4);
    for (const key of editorTargets) {
      const step = job.steps.find((candidate: { env?: { HOSTED_DEMO_TARGET?: string } }) => candidate.env?.HOSTED_DEMO_TARGET === key);
      expect(step).toBeDefined();
      expect(step.run).toBe(`pnpm hosted-demo:verify ${relative(repositoryRoot, TARGETS[key].artifactDirectory).split(sep).join("/")} "${shaExpression}"`);
    }
    const markerStep = job.steps.find((step: { run?: string }) => step.run?.includes("grep"));
    expect(markerStep).toBeDefined();
    expect(markerStep.run).toContain("/home/");
    // The emitted jsxDEV literal only; the runtime's own `source.columnNumber` read is allowed.
    expect(markerStep.run).toContain(`\\bcolumnNumber[\\"']?[[:space:]]*:[[:space:]]*[0-9]`);
    expect(markerStep.run).toContain("packages/demo-*/dist-editor/assets");
  });

  it("uses disk discovery for all four hosts, generated output and the retained synthesized proof", async () => {
    const workflow = parse(await readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"));
    const matrixJob = workflow.jobs["packed-host-matrix"];
    const job = workflow.jobs["packed-host-install"];
    expect(job.needs).toBe("packed-host-matrix");
    expect(job.strategy.matrix).toBe("${{ fromJSON(needs.packed-host-matrix.outputs.matrix) }}");
    expect(job.strategy["fail-fast"]).toBe(false);
    expect(matrixJob.outputs.matrix).toBe("${{ steps.hosts.outputs.matrix }}");
    expect(matrixJob.steps.find((step: { id?: string }) => step.id === "hosts").run).toBe("node scripts/packed-host-matrix.mjs --github-output");
    const invocation = job.steps.find((step: { run?: string }) => step.run?.includes("smoke:host-install"));
    expect(invocation.run).toBe('pnpm smoke:host-install -- --host "$PACKED_HOST"');
    expect(invocation.env.PACKED_HOST).toBe("${{ matrix.host }}");
    const names = packedHostMatrix(repositoryRoot).host;
    expect(names).toEqual(expect.arrayContaining(["demo-blog", "demo-landing", "demo-sample", "demo-webshop", "generated", "self-host"]));
    expect(names.length).toBe(discoverPackedHosts(repositoryRoot).length + 2);
    const manifest = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8"));
    expect(shellCommands(manifest.scripts.check)).toContainEqual(["pnpm", "smoke:host-install"]);
    expect(shellCommands(manifest.scripts.check)[0]).toEqual(["pnpm", "no-deploy:check"]);
  });
});

describe("production delivery matches the delivery switch", () => {
  const stoppedWorkflow = (text: string) => text
    .replace("  workflow_run:\n    workflows:\n      - CI\n    types:\n      - completed\n    branches:\n      - main\n", "")
    .replace(/ {4}if: >-\n(?: {6}.*\n)+?(?= {4}runs-on:)/u, "    if: github.event_name == 'workflow_dispatch'\n");

  async function deliveryFixture(workflow?: (text: string) => string, state?: string) {
    const root = await mkdtemp(join(tmpdir(), "delivery-state-test-"));
    temporaries.push(root);
    for (const path of [".github/workflows/hosted-demo-deploy.yml", "scripts/hosted-demo/delivery-state.mjs", "scripts/hosted-demo/workflow-guard.mjs"]) {
      let text = await readFile(join(repositoryRoot, path), "utf8");
      if (path.endsWith(".yml") && workflow) text = workflow(text);
      if (path.endsWith("delivery-state.mjs") && state) text = text.replace('export const PRODUCTION_DELIVERY_STATE = "enabled";', `export const PRODUCTION_DELIVERY_STATE = "${state}";`);
      await put(root, path, text);
    }
    // A stand-in deploy entry: it checks the switch and credentials the way
    // deploy.mjs does, and would "deploy" if both were satisfied.
    await put(root, "scripts/hosted-demo/deploy.mjs", 'import { assertProductionDeliveryEnabled } from "./delivery-state.mjs";\nassertProductionDeliveryEnabled();\nif (!process.env.CLOUDFLARE_API_TOKEN) throw new Error("Missing Cloudflare deployment credentials");\nconsole.log("deployed");\n');
    return root;
  }

  const refusedEvents = [
    "pull_request event",
    "push event",
    "pull-request CI run",
    "fork CI run",
    "CI run on another branch",
    "failed CI run",
    "dispatch without a full SHA",
    "dispatch of a pull-request run",
    "dispatch of a failed run",
    "dispatch of another workflow",
    "stale main head",
  ];

  it("holds for the actual repository: enabled main CI trigger, trusted guard and refusals", async () => {
    await expect(checkProductionDelivery({ root: repositoryRoot })).resolves.toEqual({
      state: "enabled",
      triggers: ["workflow_run", "workflow_dispatch"],
      refusedEvents,
    });
  });

  it("still accepts the stopped shape: dispatch-only workflow with a refusing switch", async () => {
    const root = await deliveryFixture(stoppedWorkflow, "stopped");
    await expect(checkProductionDelivery({ root })).resolves.toEqual({ state: "stopped", triggers: ["workflow_dispatch"], refusedEvents });
  });

  it("rejects a stopped switch that keeps the automatic workflow_run trigger", async () => {
    const root = await deliveryFixture(undefined, "stopped");
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/only by workflow_dispatch/);
  });

  it("rejects an enabled switch whose job condition admits pull-request or fork runs", async () => {
    const root = await deliveryFixture((text) => text.replace("        github.event.workflow_run.head_repository.full_name == github.repository &&\n", ""));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/successful same-repository main push CI run/);
  });

  it("rejects an enabled workflow_run that follows other branches", async () => {
    const root = await deliveryFixture((text) => text.replace("    branches:\n      - main\n", ""));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/completed CI runs on main/);
  });

  it("rejects cancelling a rollout in progress", async () => {
    const root = await deliveryFixture((text) => text.replace("cancel-in-progress: false", "cancel-in-progress: true"));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/one run at a time/);
  });

  it("rejects a release checkout at the workspace root, which would delete trusted-main", async () => {
    const root = await deliveryFixture((text) => text.replace("          path: release\n", ""));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/its own directory/);
  });

  it("rejects deploying outside the release checkout", async () => {
    const root = await deliveryFixture((text) => text.replace("      - name: Deploy and verify ${{ matrix.target }}\n        working-directory: release\n", "      - name: Deploy and verify ${{ matrix.target }}\n"));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/must run in the release checkout/);
  });

  it("rejects a guard that no longer runs from trusted main", async () => {
    const root = await deliveryFixture((text) => text.replace("working-directory: trusted-main", "working-directory: ."));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/trusted-main/);
  });

  it("rejects a guard that accepts a fork CI run", async () => {
    const root = await deliveryFixture();
    const guardPath = join(root, "scripts/hosted-demo/workflow-guard.mjs");
    const text = await readFile(guardPath, "utf8");
    await put(root, "scripts/hosted-demo/workflow-guard.mjs", text.replace('assert.equal(environment.HOSTED_DEMO_HEAD_REPOSITORY, repository, "Hosted deployment refuses a workflow run from another repository");', ""));
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/accepted a fork CI run/);
  });

  it("rejects an unknown delivery switch value", async () => {
    const root = await deliveryFixture(undefined, "paused");
    await expect(checkProductionDelivery({ root })).rejects.toThrow(/not "stopped" or "enabled"/);
  });
});
