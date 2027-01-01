import { policy, stable } from "./policy.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const output = resolve(process.argv[2]);
mkdirSync(output, { recursive: true });
const read = path => JSON.parse(readFileSync(path, "utf8"));
const tool = read("package.json");
const contract = read("packages/component-contract/package.json");
const creator = read("packages/create-zudo-composer/package.json");
const key = contract.name;
const runtime = tool.name;
assert.equal(key, "@zudo-composer/component-contract");
assert.equal(runtime, "zudo-composer");
assert.equal(creator.name, "create-zudo-composer");
assert.equal(contract.version, stable(policy.contract));
assert.equal(tool.peerDependencies[key], "^1.0.0");
contract.name = "@takazudo/zudo-composer-component-contract";
tool.name = "@takazudo/zudo-composer";
creator.name = "@takazudo/create-zudo-composer";
tool.version = creator.version = stable(policy.version);
tool.dependencies[key] = `npm:${contract.name}@${contract.version}`;
delete tool.peerDependencies[key];
creator.dependencies = { [runtime]: `npm:${tool.name}@${tool.version}`, ...tool.peerDependencies, "@takazudo/zfb": tool.devDependencies["@takazudo/zfb"] };
tool.devDependencies = Object.fromEntries(["@typescript/native", "vitest", "@types/node", "@takazudo/zfb"].map(k => [k, tool.devDependencies[k]]));
delete contract.devDependencies;
function run(cmd, args, cwd = ".") { return execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim(); }
const pack = (cwd, args) => JSON.parse(run("npm", ["pack", "--offline", "--ignore-scripts", "--json", ...args], cwd))[0];
const tracked = new Set(run("git", ["ls-files"]).split("\n"));
const packages = [];
for (const [source, pkg] of [["packages/component-contract", contract], [".", tool], ["packages/create-zudo-composer", creator]]) {
  const stage = mkdtempSync(join(tmpdir(), "composer-release-"));
  delete pkg.scripts;
  delete pkg.packageManager;
  delete pkg.files;
  pkg.repository = tool.repository;
  pkg.license = "MIT";
  for (const { path } of pack(source, ["--dry-run"]).files) {
    if (["README.md", "package.json", "LICENSE", "contract-handoff.json", "ui-handoff.json"].includes(path)) continue;
    if (path.startsWith("docs/")) continue;
    const file = join(source, path);
    if (pkg === contract) assert.match(path, /^dist\/(index|fixtures|validation|types|runtime)\.(js|d\.ts(\.map)?)$/);
    else assert(tracked.has(file), file);
    assert(!/(^|\/)(\.env|__tests__|test-support|node_modules)|\.test\.|\.(pem|key)$/.test(path), file);
    const target = join(stage, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
    chmodSync(target, path.startsWith("bin/") ? 0o755 : 0o644);
  }
  copyFileSync("LICENSE", join(stage, "LICENSE"));
  const json = JSON.stringify(pkg, null, 2);
  assert(!/"workspace:|file:|link:|git\+https:.*#/.test(json));
  writeFileSync(join(stage, "package.json"), json + "\n");
  for (const file of ["LICENSE", "package.json"]) chmodSync(join(stage, file), 0o644);
  const { name, version, filename, integrity, files } = pack(stage, ["--pack-destination", output]);
  assert.equal(filename, name.slice(1).replace("/", "-") + "-" + version + ".tgz");
  for (const bin of Object.values(pkg.bin ?? {})) assert(files.some(f => "./" + f.path === bin && (f.mode & 0o111)));
  packages.push({ name, version, filename, integrity });
}
const sha = run("git", ["rev-parse", "HEAD"]);
writeFileSync(join(output, "manifest.json"), JSON.stringify({ sha, packages }, null, 2) + "\n");
console.log(packages);
