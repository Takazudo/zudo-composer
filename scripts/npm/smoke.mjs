// Runs only in credential-free preparation. None of the tested packages can
// obtain an OIDC token or write repository contents.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { cleanConfig, validate } from "./release.mjs";

const raw = readFileSync("archives/manifest.json");
const manifest = JSON.parse(raw);
validate(process.env, manifest);
const root = mkdtempSync(join(tmpdir(), "composer-rehearsal-"));
const env = {
  ...cleanConfig(process.env), HOME: root, XDG_DATA_HOME: join(root, "data"),
  XDG_CACHE_HOME: join(root, "cache"), npm_config_cache: join(root, "npm-cache"),
  npm_config_userconfig: join(root, ".npmrc"), npm_config_yes: "true", npm_config_audit: "false",
};
const run = promisify(execFile);
const digest = createHash("sha256").update(raw).digest("hex");
const [contract, runtime, creator] = manifest.packages;
const served = new Set();
const records = manifest.packages.map(p => {
  const file = "archives/" + p.filename;
  const bytes = readFileSync(file);
  assert.equal("sha512-" + createHash("sha512").update(bytes).digest("base64"), p.integrity);
  const pkg = JSON.parse(execFileSync("tar", ["xOf", file, "package/package.json"]));
  assert.equal(pkg.name, p.name);
  assert.equal(pkg.version, p.version);
  assert(!/workspace:|file:|git\+|link:/.test(JSON.stringify([pkg.dependencies, pkg.peerDependencies])));
  if (p === contract) {
    const paths = execFileSync("tar", ["tzf", file], { encoding: "utf8" }).split("\n");
    for (const [key, entry] of [[".", "index"], ["./fixtures", "fixtures"]]) {
      for (const [condition, extension] of [["import", "js"], ["types", "d.ts"]]) {
        const path = "dist/" + entry + "." + extension;
        assert.equal(pkg.exports[key][condition], "./" + path);
        assert(paths.includes("package/" + path));
      }
    }
  }
  if (p === creator) assert.equal(pkg.dependencies["zudo-composer"], "npm:" + runtime.name + "@" + runtime.version);
  if (p === runtime) assert.equal(pkg.dependencies["@zudo-composer/component-contract"], "npm:" + contract.name + "@" + contract.version);
  return { ...p, pkg, bytes, path: p.name + "/-/" + p.name.split("/")[1] + "-" + p.version + ".tgz" };
});

const server = createServer((req, res) => {
  const key = decodeURIComponent(req.url.slice(1));
  const record = records.find(r => r.name === key || r.path === key);
  if (req.method !== "GET") return res.writeHead(405).end();
  if (!record) {
    if (!/^@takazudo\/(?:zfb(?:-[a-z0-9-]+)?|zudo-artifacts-store)$/.test(key)) return res.writeHead(404).end();
    return res.writeHead(302, { location: "https://registry.npmjs.org" + req.url }).end();
  }
  const { name, version, pkg, path, bytes, integrity } = record;
  if (key === path) {
    served.add(name);
    return res.end(bytes);
  }
  const dist = { integrity, tarball: origin + "/" + path };
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ name, versions: { [version]: { ...pkg, dist } },
    time: { [version]: "2025-01-01T00:00:00Z" }, "dist-tags": { latest: version } }));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
writeFileSync(env.npm_config_userconfig, "@takazudo:registry=" + origin + "/\n");
try {
  await run("npm", ["create", "@takazudo/zudo-composer@latest", "--", "my-site"], { env, cwd: root });
  assert.equal(served.size, 3);
  const site = join(root, "my-site");
  const host = JSON.parse(readFileSync(join(site, "package.json")));
  assert.equal(host.dependencies["zudo-composer"], "npm:" + runtime.name + "@" + runtime.version);
  assert.equal(host.dependencies["@zudo-composer/component-contract"], "npm:" + contract.name + "@" + contract.version);
  assert(!JSON.stringify(host).includes("create-zudo-composer"));
  const lock = readFileSync(join(site, "pnpm-lock.yaml"), "utf8");
  assert(!/127\.0\.0\.1|localhost|\bfile:|git\+|workspace:|create-zudo-composer/.test(lock));
  for (const p of [contract, runtime]) assert(lock.includes(p.integrity));
  const git = { cwd: site, env };
  await run("git", ["init", "-q"], git);
  await run("git", ["add", "."], git);
  await run("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "seed"], git);
  await run("git", ["clone", "-q", ".", "../fresh"], git);
  const cwd = join(root, "fresh");
  const options = { cwd, env: { ...env, XDG_DATA_HOME: join(root, "fresh-data") } };
  await run("pnpm", ["install", "--frozen-lockfile"], options);
  const modules = join(cwd, "node_modules");
  const tool = realpathSync(join(modules, "zudo-composer"));
  const peer = "@zudo-composer/component-contract";
  for (const key of [peer, "@takazudo/zfb"]) {
    assert.equal(realpathSync(join(modules, key)), realpathSync(join(tool, "../..", key)));
  }
  const bin = join(tool, "bin/zudo-composer.mjs");
  assert(!(await run(process.execPath, [bin, "--help"], options)).stdout.includes("--tool-tarball"));
  await assert.rejects(run(process.execPath, [bin, "init", "preview", "--tool-tarball", "tool.tgz",
    "--contract-tarball", "contract.tgz"], options), /Tarball preview is available only in the source build/);
  await run(process.execPath, [bin, "build-site"], options);
  const child = spawn(process.execPath, [bin, "dev", "--port", "5173"], { ...options, stdio: "inherit" });
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      for (let i = 0; i < 60; i++) {
        assert.equal(child.exitCode, null);
        try {
          await page.goto("http://localhost:5173/assets", { waitUntil: "domcontentloaded" });
          break;
        } catch {
          await page.waitForTimeout(1000);
        }
      }
      await page.getByText("starter.png", { exact: true }).first().waitFor({ timeout: 60000 });
      await page.goto("http://localhost:5173/content", { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { level: 1, name: "Welcome", exact: true }).waitFor({ timeout: 60000 });
      assert.deepEqual(errors, []);
      assert.equal(child.exitCode, null);
    } finally { await browser.close(); }
  } finally { child.kill("SIGTERM"); }
  console.log("Verified clean create, frozen clone, build and cold studio", manifest.sha, digest);
} finally { server.close(); }
