/**
 * Process-level regression for the shared styleguide dev runner.
 * Spawns the real host `scripts/dev.mjs` entry points with a pnpm stand-in.
 * Uses real filesystem watch events. Does not launch a browser or zfb.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const runnerPath = fileURLToPath(
  new URL("../dev-preview-runner.mjs", import.meta.url),
);
const probeName = "dev-runner-probe.txt";
const hosts = {
  sample: {
    label: "Sample",
    script: "styleguide/sample/scripts/dev.mjs",
    extras: [],
  },
  shop: {
    label: "Shop",
    script: "styleguide/shop/scripts/dev.mjs",
    extras: [
      "packages/demo-webshop/components",
      "packages/demo-webshop/styles",
      "packages/demo-webshop/public/uploaded-assets",
      "packages/demo-webshop/cms",
    ],
  },
  landing: {
    label: "Landing",
    script: "styleguide/landing/scripts/dev.mjs",
    extras: [
      "packages/demo-landing/components",
      "packages/demo-landing/styles",
      "packages/demo-landing/public/uploaded-assets",
      "packages/demo-landing/cms",
    ],
  },
  blog: {
    label: "Blog",
    script: "styleguide/blog/scripts/dev.mjs",
    extras: [
      "packages/demo-blog/components",
      "packages/demo-blog/styles",
      "packages/demo-blog/public/uploaded-assets",
      "packages/demo-blog/cms",
    ],
  },
};

const work = await mkdtemp(join(tmpdir(), "zc-dev-preview-"));
const binDir = join(work, "bin");
const controlPath = join(work, "control.json");
const logPath = join(work, "commands.jsonl");
const standIn = join(binDir, "pnpm.mjs");
await mkdir(binDir);
await writeFile(
  standIn,
  `import { readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const controlPath = process.env.ZUDO_DEV_PROBE_CONTROL;
const logPath = process.env.ZUDO_DEV_PROBE_LOG;
const args = process.argv.slice(2);
const kind = args[0] === "exec" ? "serve" : args[0];

function control() {
  return JSON.parse(readFileSync(controlPath, "utf8"));
}
function log(entry) {
  appendFileSync(logPath, JSON.stringify({
    t: Date.now(),
    pid: process.pid,
    cwd: process.cwd(),
    args,
    kind,
    ...entry,
  }) + "\\n");
}

log({ event: "start" });
if (kind === "gen") {
  const current = control();
  if (current.failGen > 0) {
    current.failGen -= 1;
    writeFileSync(controlPath, JSON.stringify(current));
    log({ event: "fail" });
    process.exit(1);
  }
  log({ event: "holding" });
  while (control().holdGen) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  log({ event: "exit", code: 0 });
  process.exit(0);
}
if (kind === "preview:build") {
  log({ event: "exit", code: 0 });
  process.exit(0);
}
if (kind === "serve" && args.join(" ") === "exec zfb dev") {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
  });
  log({ event: "grandchild", grandchild: child.pid });
  await new Promise(() => {});
}
log({ event: "unexpected" });
process.exit(2);
`,
);
await writeFile(
  join(binDir, "pnpm"),
  `#!/bin/sh
exec ${JSON.stringify(process.execPath)} ${JSON.stringify(standIn)} "$@"
`,
);
await writeFile(controlPath, JSON.stringify({ holdGen: false, failGen: 0 }));
await writeFile(logPath, "");
const mode = spawnSync("chmod", ["755", join(binDir, "pnpm")]);
if (mode.status !== 0) throw Error("chmod of pnpm stand-in failed");

/** @type {Set<string>} */
const probes = new Set();
/** @type {Map<string, Buffer | null>} */
const replaced = new Map();
/** @type {import("node:child_process").ChildProcess | undefined} */
let runner;
let output = "";

function trackedPids() {
  /** @type {number[]} */
  const pids = [];
  if (runner?.pid) pids.push(runner.pid);
  try {
    const text = readFileSync(logPath, "utf8");
    for (const entry of parseLog(text)) {
      if (typeof entry.pid === "number") pids.push(entry.pid);
      if (typeof entry.grandchild === "number") pids.push(entry.grandchild);
    }
  } catch {
    // The log is created before any child starts.
  }
  return pids;
}

function killTracked() {
  for (const pid of trackedPids()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}
process.on("exit", killTracked);

function parseLog(text) {
  /** @type {Array<Record<string, unknown>>} */
  const entries = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // A concurrent append can leave a partial last line.
    }
  }
  return entries;
}

async function entries() {
  return parseLog(await readFile(logPath, "utf8"));
}

function commands(log) {
  return log
    .filter((entry) => entry.event === "start")
    .map((entry) => /** @type {string[]} */ (entry.args).join(" "));
}

async function setControl(value) {
  const next = join(work, `control.${process.pid}.tmp`);
  await writeFile(next, JSON.stringify(value));
  await rename(next, controlPath);
}

/**
 * @param {string} label
 * @param {(log: Array<Record<string, unknown>>) => boolean} predicate
 */
async function waitFor(label, predicate) {
  const started = Date.now();
  let last = await entries();
  while (Date.now() - started < 8000) {
    if (predicate(last)) return last;
    await delay(25);
    last = await entries();
  }
  throw Error(
    `${label}\ncommands=${JSON.stringify(commands(last))}\noutput=${output.slice(-2500)}`,
  );
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code !== "ESRCH";
  }
}

function processGroup(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return Number(fields[2]);
}

async function touch(path) {
  probes.add(path);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `probe ${Date.now()}\n`);
}

/**
 * @param {string[]} command
 * @param {string} cwd
 */
function launch(command, cwd) {
  if (runner && runner.exitCode === null && runner.signalCode === null)
    throw Error("previous runner is still running");
  output = "";
  const child = spawn(command[0], command.slice(1), {
    cwd,
    detached: true,
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      ZUDO_DEV_PROBE_CONTROL: controlPath,
      ZUDO_DEV_PROBE_LOG: logPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runner = child;
  child.stdout?.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr?.on("data", (chunk) => {
    output += chunk;
  });
  return child;
}

function descendants(pid, found = []) {
  let kids = [];
  try {
    const text = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim();
    kids = text ? text.split(/\s+/).map(Number) : [];
  } catch {
    return found;
  }
  for (const kid of kids) {
    found.push(kid);
    descendants(kid, found);
  }
  return found;
}

async function stopRunner(signal) {
  const child = runner;
  if (!child?.pid || (child.exitCode !== null && child.signalCode !== null)) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  // A terminal delivers the signal to the foreground group. pnpm -C is that
  // leader; the host entry and its non-detached children share the group.
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ESRCH") throw error;
  }
  const exited = await Promise.race([
    new Promise((resolveExit) => child.once("exit", resolveExit)),
    delay(4000).then(() => "timeout"),
  ]);
  if (exited === "timeout") {
    killTracked();
    throw Error(`${signal} did not stop the dev runner\n${output.slice(-2500)}`);
  }
}

function hostDir(script) {
  return resolve(repoRoot, dirname(dirname(script)));
}

function assertCwd(log, dir, fromCommand = 0) {
  const expected = resolve(dir);
  const starts = log.filter((item) => item.event === "start").slice(fromCommand);
  assert.ok(starts.length > 0, `expected pnpm commands in ${expected}`);
  for (const entry of starts) {
    assert.equal(resolve(String(entry.cwd)), expected);
  }
}

async function waitUntilDead(pids) {
  const started = Date.now();
  while (Date.now() - started < 4000) {
    if (pids.every((pid) => !alive(pid))) return;
    await delay(25);
  }
  throw Error(`processes still alive: ${pids.filter(alive).join(",")}`);
}

async function assertCleanShutdown(signal, expectDirectExit) {
  const log = await entries();
  const serve = [...log].reverse().find((entry) => entry.event === "grandchild");
  assert.ok(serve, "server stand-in did not record its child");
  const servePid = Number(
    [...log].reverse().find((entry) => entry.kind === "serve" && entry.event === "start")
      ?.pid,
  );
  const grandchild = Number(serve.grandchild);
  assert.equal(processGroup(servePid), servePid);
  assert.equal(processGroup(grandchild), servePid);
  const tree = [runner?.pid ?? -1, ...descendants(runner?.pid ?? -1)];
  await stopRunner(signal);
  await waitUntilDead([servePid, grandchild, ...tree]);
  if (expectDirectExit) assert.equal(runner?.exitCode, 0);
}

async function settleUnchanged(previous) {
  await delay(500);
  const log = await entries();
  assert.deepEqual(commands(log), previous);
  return log;
}

async function oneRebuild(previous) {
  const log = await waitFor("rebuild", (current) => commands(current).length >= previous.length + 3);
  await delay(400);
  const settled = await entries();
  assert.deepEqual(commands(settled).slice(previous.length), [
    "gen",
    "preview:build",
    "exec zfb dev",
  ]);
  const failedServe = [...(await entriesAt(previous.length))].reverse().find(
    (entry) => entry.kind === "serve" && entry.event === "start",
  );
  if (failedServe) assert.equal(alive(Number(failedServe.pid)), false);
  return settled;
}

async function entriesAt(commandCount) {
  const log = await entries();
  const starts = log.filter((entry) => entry.event === "start");
  const cutoff = starts[commandCount - 1];
  if (!cutoff) return [];
  return log.slice(0, log.indexOf(cutoff) + 1);
}

async function remember(path) {
  if (replaced.has(path)) return;
  replaced.set(path, existsSync(path) ? await readFile(path) : null);
  probes.add(path);
}

await assertNodeBuiltins();
await assertHostEntries();

try {
  await runShop();
  await runLanding();
  await runBlog();
  await runSample();
  console.log(
    "Dev runner process checks passed: ordering, edit-during-build, failure recovery, external watches, host cwd, and child cleanup.",
  );
} finally {
  if (runner && runner.exitCode === null) {
    try {
      await stopRunner("SIGTERM");
    } catch {
      killTracked();
    }
  }
  killTracked();
  for (const [path, bytes] of replaced) {
    if (bytes === null) await rm(path, { force: true });
    else await writeFile(path, bytes);
  }
  for (const path of probes) await rm(path, { force: true });
  await rm(work, { recursive: true, force: true });
}

async function assertNodeBuiltins() {
  const source = await readFile(runnerPath, "utf8");
  const specifiers = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
  assert.ok(specifiers.length > 0);
  for (const specifier of specifiers) assert.equal(specifier.startsWith("node:"), true);
  for (const script of Object.values(hosts)) {
    const check = spawnSync(process.execPath, ["--check", resolve(repoRoot, script.script)]);
    assert.equal(check.status, 0, check.stderr?.toString());
  }
  const runnerCheck = spawnSync(process.execPath, ["--check", runnerPath]);
  assert.equal(runnerCheck.status, 0, runnerCheck.stderr?.toString());
}

async function assertHostEntries() {
  for (const host of Object.values(hosts)) {
    const source = await readFile(resolve(repoRoot, host.script), "utf8");
    assert.match(source, /startDevPreview/);
    assert.match(source, new RegExp(`label: "${host.label}"`));
    assert.match(source, /import\.meta\.dirname/);
    for (const extra of host.extras) {
      assert.equal(source.includes(`../../${extra}`), true, extra);
    }
  }
  const sample = await readFile(resolve(repoRoot, hosts.sample.script), "utf8");
  assert.equal(sample.includes("packages/demo-"), false);
}

async function runShop() {
  const host = hosts.shop;
  const dir = hostDir(host.script);
  await setControl({ holdGen: true, failGen: 0 });
  launch([process.execPath, resolve(repoRoot, host.script)], repoRoot);
  await waitFor("held gen", (log) => log.some((entry) => entry.event === "holding"));
  const story = join(dir, "stories", probeName);
  await touch(story);
  await delay(600);
  await setControl({ holdGen: false, failGen: 0 });
  let log = await waitFor(
    "edit during build",
    (current) => commands(current).at(-1) === "exec zfb dev" && commands(current).length >= 5,
  );
  await delay(400);
  log = await entries();
  assert.deepEqual(commands(log), [
    "gen",
    "preview:build",
    "gen",
    "preview:build",
    "exec zfb dev",
  ]);
  assertCwd(log, dir);
  assert.match(output, /Shop: rebuilding corpus, preview and settled thumbnails…/);
  assert.match(output, /Shop: launching zfb/);

  const ignoredDot = join(dir, "stories", ".dev-runner-probe");
  const loaders = join(dir, "preview", "loaders.ts");
  await remember(loaders);
  await touch(ignoredDot);
  await touch(loaders);
  log = await settleUnchanged(commands(log));

  const serveBeforeFailure = [...log].reverse().find((entry) => entry.kind === "serve");
  await setControl({ holdGen: false, failGen: 1 });
  await touch(story);
  log = await waitFor("failed gen", (current) => current.some((entry) => entry.event === "fail"));
  await delay(400);
  log = await entries();
  assert.deepEqual(commands(log).slice(-2), ["exec zfb dev", "gen"]);
  assert.equal(alive(Number(serveBeforeFailure?.pid)), false);
  assert.match(output, /pnpm gen failed \(1\)/);
  assert.doesNotMatch(output.slice(output.lastIndexOf("pnpm gen failed")), /Shop: launching zfb/);

  await setControl({ holdGen: false, failGen: 0 });
  await touch(story);
  log = await oneRebuild(commands(log));
  assert.match(output, /Shop: launching zfb/);

  for (const extra of host.extras) {
    const previous = commands(await entries());
    await touch(join(repoRoot, extra, probeName));
    log = await oneRebuild(previous);
    assertCwd(log, dir);
  }
  await assertCleanShutdown("SIGTERM", true);
}

async function runLanding() {
  const host = hosts.landing;
  const dir = hostDir(host.script);
  // The real package manager from mise.toml, not the stand-in on binDir.
  const pnpm = (process.env.PATH ?? "").split(":").map((entry) => join(entry, "pnpm")).find((candidate) => existsSync(candidate));
  assert.ok(pnpm, "The mise.toml pnpm must be on PATH");
  await setControl({ holdGen: false, failGen: 0 });
  const mark = commands(await entries()).length;
  launch([process.execPath, resolve(repoRoot, host.script)], repoRoot);
  let log = await waitFor("landing startup", (current) => commands(current).length >= mark + 3);
  await delay(300);
  log = await entries();
  assert.deepEqual(commands(log).slice(mark), ["gen", "preview:build", "exec zfb dev"]);
  assertCwd(log, dir, mark);
  assert.match(output, /Landing: rebuilding corpus/);
  for (const extra of host.extras) {
    const previous = commands(await entries());
    await touch(join(repoRoot, extra, probeName));
    log = await oneRebuild(previous);
    assertCwd(log, dir, previous.length);
  }
  await assertCleanShutdown("SIGINT", true);
}

async function runBlog() {
  const host = hosts.blog;
  const dir = hostDir(host.script);
  // The real package manager from mise.toml, not the stand-in on binDir.
  const pnpm = (process.env.PATH ?? "").split(":").map((entry) => join(entry, "pnpm")).find((candidate) => existsSync(candidate));
  assert.ok(pnpm, "The mise.toml pnpm must be on PATH");
  await setControl({ holdGen: false, failGen: 0 });
  const mark = commands(await entries()).length;
  // Skip pnpm's dependency check so the stand-in is not asked to install the host.
  // The script that actually runs is still `dev`: node scripts/dev.mjs.
  launch(
    [
      pnpm,
      "--config.verify-deps-before-run=false",
      "-C",
      "styleguide/blog",
      "dev",
    ],
    repoRoot,
  );
  let log = await waitFor("blog pnpm -C startup", (current) => {
    const blogStarts = current.filter(
      (entry) => entry.event === "start" && resolve(String(entry.cwd)) === dir,
    );
    return commands(blogStarts).length >= 3;
  });
  await delay(300);
  log = await entries();
  assert.deepEqual(commands(log).slice(mark), ["gen", "preview:build", "exec zfb dev"]);
  assertCwd(log, dir, mark);
  assert.match(output, /Blog: rebuilding corpus/);
  for (const extra of host.extras) {
    const previous = commands(await entries());
    await touch(join(repoRoot, extra, probeName));
    log = await oneRebuild(previous);
    assertCwd(log, dir, previous.length);
  }
  await assertCleanShutdown("SIGTERM", false);
}

async function runSample() {
  const host = hosts.sample;
  const dir = hostDir(host.script);
  await setControl({ holdGen: false, failGen: 0 });
  const mark = commands(await entries()).length;
  launch([process.execPath, resolve(repoRoot, host.script)], repoRoot);
  let log = await waitFor("sample startup", (current) => commands(current).length >= mark + 3);
  await delay(300);
  log = await entries();
  assert.deepEqual(commands(log).slice(mark), ["gen", "preview:build", "exec zfb dev"]);
  assertCwd(log, dir, mark);
  const previous = commands(log);
  await touch(join(repoRoot, "packages/demo-webshop/components", probeName));
  log = await settleUnchanged(previous);
  await touch(join(dir, "stories", probeName));
  log = await oneRebuild(commands(log));
  assert.match(output, /Sample: rebuilding corpus/);
  await assertCleanShutdown("SIGTERM", true);
}
