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
  name: "composer-hosted-public-consumer", version: "0.0.0", private: true, type: "module", packageManager: "pnpm@11.5.2", engines: { node: ">=24 <25" },
  dependencies: {
    "zudo-composer": `git+https://github.com/Takazudo/zudo-composer.git#${sha}`,
    "@zudo-composer/component-contract": "git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0",
    // The tool and its editor peer on exactly this zudo-react runtime. The renderer's engine
    // stack is the ZFB 8.1.2 family: zudo-sg 0.13.2 peers ZFB ^8.1.2, zdtp ^0.10.2 and Doc
    // ^15.0.2; Doc 15 also requires the ZFB runtime and zod, so strict peers pin each exactly.
    "@takazudo/zfb": "8.1.2", "@takazudo/zfb-runtime": "8.1.2",
    "@takazudo/zudo-sg": "0.13.2", "@takazudo/zdtp": "0.10.2", "@takazudo/zudo-doc": "15.0.2", zod: "4.4.3",
    marked: "16.3.0", // host-only Markdown renderer; never a tool runtime dependency
  },
  devDependencies: { esbuild: "0.28.2", "@playwright/test": "1.62.1", "@cloudflare/workers-types": "5.20261012.1", tsx: "4.23.12", typescript: "6.0.3", miniflare: "5.20261006.1-alpha" },
};
await writeFile(join(destination, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
// Exact release-age exclusions this install needs; prune each once it is older than pnpm's default minimum release age.
/** @type {string[]} */
const releaseAgeExclude = [
  "@takazudo/zfb@8.1.2", "@takazudo/zfb-runtime@8.1.2", "@takazudo/zfb-slugify@8.1.2",
  "@takazudo/zfb-darwin-arm64@8.1.2", "@takazudo/zfb-darwin-x64@8.1.2", "@takazudo/zfb-linux-arm64-gnu@8.1.2",
  "@takazudo/zfb-linux-x64-gnu@8.1.2", "@takazudo/zfb-win32-x64-msvc@8.1.2",
  "@takazudo/zudo-sg@0.13.2", "@takazudo/zdtp@0.10.2", "@takazudo/zudo-doc@15.0.2",
];
await writeFile(join(destination, "pnpm-workspace.yaml"), `packages: []\nautoInstallPeers: false\nstrictPeerDependencies: true\nallowBuilds:\n  '@zudo-composer/component-contract': true\n  esbuild: true\n  workerd: true\n${releaseAgeExclude.length ? `minimumReleaseAgeExclude:\n${releaseAgeExclude.map(item => `  - '${item}'\n`).join("")}` : ""}`);
execFileSync("corepack", ["pnpm", "install"], { cwd: destination, stdio: "inherit" });
await writeFile(join(destination, "renderer/package.json"), JSON.stringify({ ...manifest, name: "composer-hosted-renderer" }, null, 2) + "\n");
await cp(join(destination, "pnpm-workspace.yaml"), join(destination, "renderer/pnpm-workspace.yaml"));
execFileSync("corepack", ["pnpm", "install"], { cwd: join(destination, "renderer"), stdio: "inherit" });
await writeFile(join(destination, "installed-sha.json"), JSON.stringify({ toolSha: sha, contractSha: "c0b452da075b66757c60bd0d721a47062d4354d0", node: process.version, manifest: JSON.parse(await readFile(join(destination, "package.json"), "utf8")) }, null, 2) + "\n");
console.log(JSON.stringify({ consumer: destination, toolSha: sha }));
