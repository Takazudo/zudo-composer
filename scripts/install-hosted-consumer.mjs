// @ts-check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sha = process.argv[2];
assert.ok(sha, "Provide a reachable full Composer package-output Git SHA");
assert.match(sha, /^[a-f0-9]{40}$/, "Provide a reachable full Composer package-output Git SHA");
const root = resolve(import.meta.dirname, "..");
const destination = process.argv[3] ? resolve(process.argv[3]) : await mkdtemp(join(tmpdir(), "composer-hosted-consumer-"));
await mkdir(destination, { recursive: true });
await cp(join(root, "fixtures/hosted-content-consumer"), destination, { recursive: true, filter: path => !path.split(/[\\/]/).includes("node_modules") && !path.split(/[\\/]/).includes("dist") });
const manifest = {
  name: "composer-hosted-public-consumer", version: "0.0.0", private: true, type: "module", packageManager: "pnpm@12.30.1+sha512.d097715d3b7b03933428fe0674dbcebd8feba73d08a05d9e0280138846b4aefecf56d8bf809fca0cd7e7362f28e16cb5fdd5fcd9effd5b44269da9895d4ac7a9", engines: { node: ">=26.15.0 <27" },
  dependencies: {
    "zudo-composer": `git+https://github.com/Takazudo/zudo-composer.git#${sha}`,
    "@zudo-composer/component-contract": "git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0",
    // The tool's ZFB peer on exactly this zudo-react runtime. The renderer's engine
    // stack uses ZFB 10.2.1: zudo-sg 0.16.5 peers ZFB ^10.1.0, zdtp ^0.11.5, Doc ^19.2.0
    // and five CodeMirror packages; Doc 19.2.0 requires ZFB/runtime ^10.1.0 and zod, so strict
    // peers pin each exactly.
    "@takazudo/zfb": "10.2.1", "@takazudo/zfb-runtime": "10.2.1", "@takazudo/zfb-md-wasm": "10.2.1",
    "@takazudo/zudo-sg": "0.16.5", "@takazudo/zdtp": "0.11.5", "@takazudo/zudo-doc": "19.2.0", zod: "4.6.7",
    "@codemirror/commands": "6.11.2", "@codemirror/lang-markdown": "6.5.3", "@codemirror/language": "6.13.1",
    "@codemirror/state": "6.7.6", "@codemirror/view": "6.44.2",
    marked: "16.3.0", // host-only Markdown renderer; never a tool runtime dependency
  },
  devDependencies: { esbuild: "0.28.2", "@cloudflare/workers-types": "5.20261012.1", tsx: "4.23.16", typescript: "7.1.2", miniflare: "5.20261006.1-alpha",
    // The headless reference host's cf configuration: Build Output writing and `cf deploy --prebuilt --dry-run` only.
    cf: "1.4.0", "@cloudflare/config": "1.3.1", "@cloudflare/build-output-utils": "1.0.5" },
};
await writeFile(join(destination, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
// Exact release-age exclusions this install needs; prune each once it is older than pnpm's default minimum release age.
/** @type {string[]} */
const releaseAgeExclude = [];
await writeFile(join(destination, "pnpm-workspace.yaml"), `packages: []\nautoInstallPeers: false\nstrictPeerDependencies: true\nallowBuilds:\n  '@zudo-composer/component-contract@git+https://github.com/Takazudo/zudo-composer.git': true\n  esbuild: true\n  workerd: true\n${releaseAgeExclude.length ? `minimumReleaseAgeExclude:\n${releaseAgeExclude.map(item => `  - '${item}'\n`).join("")}` : ""}`);
execFileSync("pnpm", ["install"], { cwd: destination, stdio: "inherit" });
await writeFile(join(destination, "renderer/package.json"), JSON.stringify({ ...manifest, name: "composer-hosted-renderer" }, null, 2) + "\n");
await cp(join(destination, "pnpm-workspace.yaml"), join(destination, "renderer/pnpm-workspace.yaml"));
execFileSync("pnpm", ["install"], { cwd: join(destination, "renderer"), stdio: "inherit" });
await writeFile(join(destination, "installed-sha.json"), JSON.stringify({ toolSha: sha, contractSha: "c0b452da075b66757c60bd0d721a47062d4354d0", node: process.version, manifest: JSON.parse(await readFile(join(destination, "package.json"), "utf8")) }, null, 2) + "\n");
console.log(JSON.stringify({ consumer: destination, toolSha: sha }));
