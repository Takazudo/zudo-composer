import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ASSETS_IMPORT_ENTRY_PATH, BUILD_HOSTED_EDITOR_ENTRY_PATH, BUILD_SITE_ENTRY_PATH, GENERATE_ENTRY_PATH, GRAMMAR_ENTRY_PATH, INIT_ENTRY_PATH, RELEASE_ENTRY_PATH, SEED_ENTRY_PATH, CLOSE_GRACE_MS, parseArguments, runComposerCli, superviseDevServer } from "../run.mjs";
import { forwardedSignals, superviseChild } from "../supervise.mjs";
import { commandUsage, USAGE } from "../usage.mjs";

function fakeProcess(platform = "linux") {
  const emitter = new EventEmitter();
  const out: string[] = [];
  const err: string[] = [];
  return {
    emitter,
    out,
    err,
    exits: [] as (number | undefined)[],
    kills: [] as [number, string][],
    platform,
    execPath: "/usr/bin/node",
    pid: 4242,
    exitCode: undefined as number | undefined,
    stdout: { write: (value: string) => out.push(value) },
    stderr: { write: (value: string) => err.push(value) },
    on: (signal: string, handler: () => void) => emitter.on(signal, handler),
    off: (signal: string, handler: () => void) => emitter.off(signal, handler),
    kill(pid: number, signal: string) {
      this.kills.push([pid, signal]);
    },
    exit(code?: number) {
      this.exits.push(code);
    },
  };
}

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> };
  child.kill = vi.fn();
  return child;
}

describe("parseArguments", () => {
  it("treats no arguments and every help spelling as the usage request", () => {
    for (const argv of [[], ["--help"], ["-h"], ["help"], ["dev", "--help"], ["build-site", "--help"], ["build-site", "-h"], ["seed", "--help"], ["seed", "-h"], ["generate", "--help"], ["generate", "-h"], ["grammar", "--help"], ["grammar", "-h"]]) {
      expect(parseArguments(argv)).toEqual({ command: "help" });
    }
  });

  it("defaults seed to the host's committed project and resolves explicit paths from the caller", () => {
    expect(parseArguments(["seed"])).toEqual({ command: "seed", options: {} });
    expect(parseArguments(["seed", "--root", "host/..", "--from", "committed/project.json"]))
      .toEqual({ command: "seed", options: { workspaceRoot: resolve("host/.."), from: resolve("committed/project.json") } });
    for (const argv of [["--from"], ["--from", "--root"], ["--from", ""]]) {
      expect(parseArguments(["seed", ...argv])).toEqual({ error: "--from requires a file." });
    }
    expect(parseArguments(["seed", "--root"])).toEqual({ error: "--root requires a directory." });
    for (const flag of ["--port", "--print-routes", "--verify", "--source-revision", "project.json"]) {
      expect(parseArguments(["seed", flag])).toEqual({ error: `Unknown seed option "${flag}".` });
    }
    expect(parseArguments(["dev", "--from", "project.json"])).toEqual({ error: 'Unknown dev option "--from".' });
    expect(parseArguments(["build-site", "--from", "project.json"])).toEqual({ error: 'Unknown build-site option "--from".' });
  });

  it("parses the ready workspace mode and its optional fresh output tree", () => {
    expect(parseArguments(["seed", "--output", "fresh tree", "--ready-workspace", "--root", "host"]))
      .toEqual({ command: "seed", options: { outputRoot: resolve("fresh tree"), readyWorkspace: true, workspaceRoot: resolve("host") } });
    expect(parseArguments(["seed", "--output", "fresh"])).toEqual({ error: "--output requires --ready-workspace." });
    expect(parseArguments(["seed", "--ready-workspace", "--output"])).toEqual({ error: "--output requires a directory." });
    expect(parseArguments(["dev", "--ready-workspace"])).toHaveProperty("error");
  });

  it("accepts generate with an optional host root and currency check", () => {
    expect(parseArguments(["generate"])).toEqual({ command: "generate", options: {} });
    expect(parseArguments(["generate", "--root", "host/..", "--check"]))
      .toEqual({ command: "generate", options: { workspaceRoot: resolve("host/.."), check: true } });
    expect(parseArguments(["generate", "--check", "--check"]))
      .toEqual({ command: "generate", options: { check: true } });
    expect(parseArguments(["generate", "--from", "project.json"])).toEqual({ error: 'Unknown generate option "--from".' });
  });

  it("accepts grammar with an optional host root, JSON output and a narrowing template id", () => {
    expect(parseArguments(["grammar"])).toEqual({ command: "grammar", options: {} });
    expect(parseArguments(["grammar", "--root", "host/..", "--json"]))
      .toEqual({ command: "grammar", options: { workspaceRoot: resolve("host/.."), json: true } });
    expect(parseArguments(["grammar", "--template", "category-page"]))
      .toEqual({ command: "grammar", options: { template: "category-page" } });
    expect(parseArguments(["grammar", "--template"])).toEqual({ error: "--template requires an id." });
    expect(parseArguments(["grammar", "--from", "project.json"])).toEqual({ error: 'Unknown grammar option "--from".' });
  });

  it("reads build-site paths relative to the caller and allows verification with route printing", () => {
    expect(parseArguments(["build-site"])).toEqual({ command: "build-site", options: {} });
    expect(parseArguments(["build-site", "--root", "host/..", "--print-routes", "--verify", "artifact"]))
      .toEqual({ command: "build-site", options: { workspaceRoot: resolve("host/.."), printRoutes: true, verifyDirectory: resolve("artifact") } });
  });

  it("rejects build-site flags with missing paths, dev-only flags and positional arguments", () => {
    for (const argv of [["--root"], ["--root", "--print-routes"], ["--root", ""]]) {
      expect(parseArguments(["build-site", ...argv])).toEqual({ error: "--root requires a directory." });
    }
    for (const argv of [["--verify"], ["--verify", "--print-routes"], ["--verify", ""]]) {
      expect(parseArguments(["build-site", ...argv])).toEqual({ error: "--verify requires a directory." });
    }
    for (const argv of [["--source-revision"], ["--source-revision", "--print-routes"], ["--source-revision", ""], ["--source-revision", "  "]]) {
      expect(parseArguments(["build-site", ...argv])).toEqual({ error: "--source-revision requires a nonempty revision." });
    }
    for (const flag of ["--port", "--host", "--strict-port", "host-dir"]) {
      expect(parseArguments(["build-site", flag])).toEqual({ error: `Unknown build-site option "${flag}".` });
    }
  });

  it("preserves an explicit host revision verbatim and keeps the option scoped to build-site", () => {
    const sourceRevision = "release:2026-09-13/candidate-2";
    expect(parseArguments(["build-site", "--source-revision", sourceRevision])).toEqual({ command: "build-site", options: { sourceRevision } });
    expect(parseArguments(["dev", "--source-revision", sourceRevision])).toEqual({ error: 'Unknown dev option "--source-revision".' });
  });

  it("reads the dev options", () => {
    expect(parseArguments(["dev", "--port", "0", "--strict-port", "--host"])).toEqual({
      command: "dev",
      options: { port: 0, strictPort: true, host: true },
    });
    expect(parseArguments(["dev", "--host", "0.0.0.0", "--root", "/tmp/host"])).toEqual({
      command: "dev",
      options: { host: "0.0.0.0", workspaceRoot: "/tmp/host" },
    });
  });

  it("rejects unknown commands, unknown dev options and value-less flags", () => {
    expect(parseArguments(["build"])).toEqual({ error: 'Unknown command "build".' });
    expect(parseArguments(["dev", "--open"])).toEqual({ error: 'Unknown dev option "--open".' });
    expect(parseArguments(["dev", "--port"])).toEqual({ error: "--port requires a number from 0 to 65535." });
    expect(parseArguments(["dev", "--port", "--host"])).toEqual({ error: "--port requires a number from 0 to 65535." });
    expect(parseArguments(["dev", "--port", "nope"])).toEqual({ error: '--port requires a number from 0 to 65535, not "nope".' });
    expect(parseArguments(["dev", "--port", "65536"])).toEqual({ error: '--port requires a number from 0 to 65535, not "65536".' });
    expect(parseArguments(["dev", "--port", "65535"])).toEqual({ command: "dev", options: { port: 65535 } });
    expect(parseArguments(["dev", "--root"])).toEqual({ error: "--root requires a directory." });
  });

  it("forwards every argument after `release` untouched", () => {
    expect(parseArguments(["release", "--anything", "-h"])).toEqual({ command: "release", rest: ["--anything", "-h"] });
  });

  it("accepts a manifest relative to the host, or JSON stdin, with scoped asset options", () => {
    expect(parseArguments(["assets", "import"])).toEqual({ command: "assets-import", options: {} });
    expect(parseArguments(["assets", "import", "images-src/manifest.json", "--root", "host"]))
      .toEqual({ command: "assets-import", options: { manifest: "images-src/manifest.json", workspaceRoot: resolve("host") } });
    for (const argv of [["assets", "--help"], ["assets", "import", "-h"]]) expect(parseArguments(argv)).toEqual({ command: "help" });
    for (const argv of [["assets"], ["assets", "list"]]) expect(parseArguments(argv)).toEqual({ error: 'assets requires the "import" subcommand.' });
    expect(parseArguments(["assets", "import", "--root"])).toEqual({ error: "--root requires a directory." });
    expect(parseArguments(["assets", "import", "a.json", "b.json"])).toEqual({ error: "assets import accepts one manifest path." });
    expect(parseArguments(["assets", "import", "  "])).toEqual({ error: "assets import requires a nonempty manifest path." });
    expect(parseArguments(["assets", "import", "--verify"])).toEqual({ error: 'Unknown assets import option "--verify".' });
  });
});

describe("runComposerCli", () => {
  it("supervises creation with a normalized target and paired packed dependencies", async () => {
    const proc = fakeProcess(), child = fakeChild(), spawn = vi.fn(() => child);
    await runComposerCli(["init", "host with spaces", "--name", "@team/site", "--tool-tarball", "tool.tgz", "--contract-tarball", "contract.tgz"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [INIT_ENTRY_PATH, resolve("host with spaces"), "--name", "@team/site", "--tool-tarball", resolve("tool.tgz"), "--contract-tarball", resolve("contract.tgz")], { stdio: "inherit" });
    proc.emitter.emit("SIGINT");
    expect(child.kill).toHaveBeenCalledWith("SIGINT");
  });

  it("reports a missing creator entry before launching a partial installation", async () => {
    const proc = fakeProcess(), spawn = vi.fn();
    await runComposerCli(["init", "new-host"], { proc, spawn: spawn as never, exists: () => false });
    expect(proc.err.join("")).toContain(INIT_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("runs hosted in-process without spawning, printing its own usage and refusals", async () => {
    const proc = { ...fakeProcess(), env: {} };
    const spawn = vi.fn();
    await runComposerCli(["hosted", "--help"], { proc, spawn: spawn as never });
    expect(proc.out.join("")).toMatch(/^Usage: zudo-composer hosted <verb>/);
    await runComposerCli(["hosted", "login", "--origin", "http://evil.test", "--client", "c"], { proc, spawn: spawn as never });
    expect(proc.exitCode).toBe(1);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("keeps the documented help output exact", async () => {
    const page = await readFile(resolve(import.meta.dirname, "../../../doc/src/content/docs/setup/cli.mdx"), "utf8");
    expect(page).toContain(`\`\`\`text\n${USAGE}\`\`\``);
  });

  it("prints the overview on stdout, and the reason with a pointer to the help on stderr", async () => {
    const help = fakeProcess();
    await runComposerCli([], { proc: help });
    expect(help.out.join("")).toBe(USAGE);
    expect(help.exitCode).toBeUndefined();

    for (const [argv, reason, hint] of [
      [["build"], 'Unknown command "build".', "Run `zudo-composer --help` for the list of commands."],
      [["constructor"], 'Unknown command "constructor".', "Run `zudo-composer --help` for the list of commands."],
      [["dev", "--port", "99999"], '--port requires a number from 0 to 65535, not "99999".', "Run `zudo-composer dev --help` for its usage."],
      [["mcp", "--root", "host"], "mcp takes no arguments; run it from the host directory.", "Run `zudo-composer mcp --help` for its usage."],
    ] as const) {
      const bad = fakeProcess();
      await runComposerCli([...argv], { proc: bad });
      expect(bad.err).toEqual([`[zudo-composer] ${reason}\n${hint}\n`]);
      expect(bad.out).toEqual([]);
      expect(bad.exitCode).toBe(1);
    }
  });

  it.each([
    ["mcp", ["mcp", "--help"]], ["init <dir> [options]", ["init", "-h"]], ["dev [options]", ["dev", "--help"]],
    ["edit <verb> [options]", ["edit", "--help"]], ["release", ["release", "-h"]], ["build-site [options]", ["build-site", "--help"]],
    ["build-hosted-editor [options]", ["build-hosted-editor", "--help"]],
    ["assets import [manifest] [options]", ["assets", "--help"]], ["assets import [manifest] [options]", ["assets", "import", "--help"]],
    ["generate [options]", ["generate", "-h"]], ["grammar [options]", ["grammar", "--help"]], ["seed [options]", ["seed", "--from", "a.json", "--help"]],
  ])("prints only the help of `%s`", async (synopsis, argv) => {
    const proc = fakeProcess(), spawn = vi.fn();
    await runComposerCli(argv, { proc, spawn: spawn as never, exists: () => true });
    const text = proc.out.join("");
    expect(text.split("\n", 1)).toEqual([`Usage: zudo-composer ${synopsis}`]);
    expect(text).toContain("  -h, --help       Print this help.\n");
    expect(text).not.toContain("Commands:");
    expect(proc.err).toEqual([]);
    expect(proc.exitCode).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("lists a command's own options and no other command's", () => {
    expect(commandUsage("dev")).toContain("--strict-port    Fail instead of moving to the next free port.");
    expect(commandUsage("dev")).not.toContain("--ready-workspace");
    expect(commandUsage("nothing-like-this")).toBe(USAGE);
  });

  it("prints the version, and causes for expected user errors without a stack", async () => {
    const version = fakeProcess();
    for (const flag of ["--version", "-v"]) await runComposerCli([flag], { proc: version });
    expect(version.out).toEqual(["0.0.0\n", "0.0.0\n"]);
    expect(parseArguments(["edit", "inspect", "--help"])).toEqual({ command: "edit", rest: ["inspect", "--help"] });

    const dev = fakeProcess();
    await runComposerCli(["dev"], { proc: dev, start: async () => { throw new Error("zudo-composer config: no host config at /missing/zudo-composer.config.ts, and `pack` is required."); } });
    expect(dev.err).toEqual(["[zudo-composer] dev failed: zudo-composer config: no host config at /missing/zudo-composer.config.ts, and `pack` is required.\n"]);
    expect(dev.exitCode).toBe(1);
  });

  it("spawns the release entry with this Node binary and forwards the remaining arguments", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["release", "--flag"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [RELEASE_ENTRY_PATH, "--flag"], { stdio: "inherit" });
  });

  it("supervises the build-site child and passes normalized explicit paths", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    const sourceRevision = "a".repeat(40);
    await runComposerCli(["build-site", "--root", "host", "--verify", "artifact", "--print-routes", "--source-revision", sourceRevision], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [BUILD_SITE_ENTRY_PATH, "--root", resolve("host"), "--print-routes", "--verify", resolve("artifact"), "--source-revision", sourceRevision], { stdio: "inherit" });
    proc.emitter.emit("SIGTERM");
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.emit("exit", 7, null);
    expect(proc.exits).toEqual([7]);
  });

  it("parses build-hosted-editor: paths relative to the caller, both server identities required", () => {
    expect(parseArguments(["build-hosted-editor", "--root", "host", "--authoring", "/projects/p/api/authoring", "--workspace", "pinsel", "--project", "p.json", "--out", "out", "--label", "Pinsel CMS", "--site-files", "public", "--account-link", "Team=/team", "--account-link", "Sign out=post:/signout"]))
      .toEqual({ command: "build-hosted-editor", options: { workspaceRoot: resolve("host"), authoringBase: "/projects/p/api/authoring", workspaceId: "pinsel", projectPath: resolve("p.json"), outDir: resolve("out"), label: "Pinsel CMS", siteFilesDir: resolve("public"),
        accountLinks: [{ label: "Team", href: "/team" }, { label: "Sign out", href: "/signout", method: "post" }] } });
    expect(parseArguments(["build-hosted-editor", "--authoring", "/a", "--workspace", "w", "--account-link", "Team"])).toEqual({ error: expect.stringContaining("--account-link requires") });
    expect(parseArguments(["build-hosted-editor", "--workspace", "pinsel"])).toEqual({ error: "build-hosted-editor requires --authoring <path>." });
    expect(parseArguments(["build-hosted-editor", "--authoring", "/a"])).toEqual({ error: "build-hosted-editor requires --workspace <id>." });
    expect(parseArguments(["build-hosted-editor", "--authoring"])).toEqual({ error: "--authoring requires a value." });
    expect(parseArguments(["build-hosted-editor", "--authoring", "/a", "--authoring", "/b"])).toEqual({ error: "--authoring may be supplied only once." });
    expect(parseArguments(["build-hosted-editor", "--port", "1"])).toEqual({ error: 'Unknown build-hosted-editor option "--port".' });
  });

  it("supervises the build-hosted-editor child with normalized explicit paths", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["build-hosted-editor", "--root", "host", "--authoring", "/a", "--workspace", "w", "--out", "out"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [BUILD_HOSTED_EDITOR_ENTRY_PATH, "--authoring", "/a", "--workspace", "w", "--root", resolve("host"), "--out", resolve("out")], { stdio: "inherit" });
    child.emit("exit", 0, null);
    expect(proc.exits).toEqual([0]);
  });

  it("hands the build-hosted-editor child every option", async () => {
    const spawn = vi.fn(() => fakeChild());
    const asked = ["build-hosted-editor", "--root", "host", "--authoring", "/a", "--workspace", "w", "--project", "p.json", "--out", "out", "--label", "Pinsel CMS", "--site-files", "public", "--account-link", "Team=/team", "--account-link", "Sign out=post:/signout"];
    await runComposerCli(asked, { proc: fakeProcess(), spawn: spawn as never, exists: () => true });
    const [, [entry, ...handed]] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(entry).toBe(BUILD_HOSTED_EDITOR_ENTRY_PATH);
    expect(parseArguments(["build-hosted-editor", ...handed])).toEqual(parseArguments(asked));
  });

  it("supervises asset import and preserves the manifest path for resolution by the host", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["assets", "import", "images-src/manifest.json", "--root", "host"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [ASSETS_IMPORT_ENTRY_PATH, "images-src/manifest.json", "--root", resolve("host")], { stdio: "inherit" });
    proc.emitter.emit("SIGINT");
    expect(child.kill).toHaveBeenCalledWith("SIGINT");
    child.emit("exit", 2, null);
    expect(proc.exits).toEqual([2]);
  });

  it("inherits JSON stdin for assets import and fails a partial install before spawn", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["assets", "import"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [ASSETS_IMPORT_ENTRY_PATH], { stdio: "inherit" });
    spawn.mockClear();
    await runComposerCli(["assets", "import"], { proc, spawn: spawn as never, exists: () => false });
    expect(spawn).not.toHaveBeenCalled();
    expect(proc.err.join("")).toContain(ASSETS_IMPORT_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
  });

  it("supervises seed and forwards normalized host/source paths and the failure exit status", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["seed", "--root", "host with spaces", "--from", "project.json"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [SEED_ENTRY_PATH, "--root", resolve("host with spaces"), "--from", resolve("project.json")], { stdio: "inherit" });
    proc.emitter.emit("SIGTERM");
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.emit("exit", 1, null);
    expect(proc.exits).toEqual([1]);
  });

  it("forwards ready generation and fresh output through the supervised seed child", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["seed", "--ready-workspace", "--output", "fresh tree"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [SEED_ENTRY_PATH, "--ready-workspace", "--output", resolve("fresh tree")], { stdio: "inherit" });
  });

  it("supervises generate and forwards the host root and check flag", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["generate", "--root", "host with spaces", "--check"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [GENERATE_ENTRY_PATH, "--root", resolve("host with spaces"), "--check"], { stdio: "inherit" });
    proc.emitter.emit("SIGTERM");
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.emit("exit", 1, null);
    expect(proc.exits).toEqual([1]);
  });

  it("refuses a missing generate entry and rejects invalid generate flags before spawning", async () => {
    const proc = fakeProcess();
    const spawn = vi.fn();
    await runComposerCli(["generate"], { proc, spawn: spawn as never, exists: () => false });
    expect(spawn).not.toHaveBeenCalled();
    expect(proc.err.join("")).toContain(GENERATE_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
    const bad = fakeProcess();
    await runComposerCli(["generate", "--from", "project.json"], { proc: bad, spawn: spawn as never });
    expect(spawn).not.toHaveBeenCalled();
    expect(bad.exitCode).toBe(1);
  });

  it("supervises grammar and forwards the host root, JSON flag and narrowing template id", async () => {
    const proc = fakeProcess();
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    await runComposerCli(["grammar", "--root", "host with spaces", "--json", "--template", "category-page"], { proc, spawn: spawn as never, exists: () => true });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/node", [GRAMMAR_ENTRY_PATH, "--root", resolve("host with spaces"), "--json", "--template", "category-page"], { stdio: "inherit" });
    proc.emitter.emit("SIGTERM");
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.emit("exit", 1, null);
    expect(proc.exits).toEqual([1]);
  });

  it("refuses a missing grammar entry and rejects invalid grammar flags before spawning", async () => {
    const proc = fakeProcess();
    const spawn = vi.fn();
    await runComposerCli(["grammar"], { proc, spawn: spawn as never, exists: () => false });
    expect(spawn).not.toHaveBeenCalled();
    expect(proc.err.join("")).toContain(GRAMMAR_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
    const bad = fakeProcess();
    await runComposerCli(["grammar", "--from", "project.json"], { proc: bad, spawn: spawn as never });
    expect(spawn).not.toHaveBeenCalled();
    expect(bad.exitCode).toBe(1);
  });

  it("refuses a missing seed entry and rejects invalid seed flags before spawning", async () => {
    const proc = fakeProcess();
    const spawn = vi.fn();
    await runComposerCli(["seed"], { proc, spawn: spawn as never, exists: () => false });
    expect(proc.err.join("")).toContain(SEED_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
    const bad = fakeProcess();
    await runComposerCli(["seed", "--from"], { proc: bad, spawn: spawn as never });
    expect(spawn).not.toHaveBeenCalled();
    expect(bad.exitCode).toBe(1);
  });

  it("does not start a missing builder or spawn for an invalid build-site option", async () => {
    const proc = fakeProcess();
    const spawn = vi.fn();
    await runComposerCli(["build-site"], { proc, spawn: spawn as never, exists: () => false });
    expect(spawn).not.toHaveBeenCalled();
    expect(proc.err.join("")).toContain(BUILD_SITE_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
    const bad = fakeProcess();
    await runComposerCli(["build-site", "--verify"], { proc: bad, spawn: spawn as never });
    expect(spawn).not.toHaveBeenCalled();
    expect(bad.exitCode).toBe(1);
  });

  it("names the resolved absolute path when the package file is missing, and spawns nothing", async () => {
    const proc = fakeProcess();
    const spawn = vi.fn();
    await runComposerCli(["release"], { proc, spawn: spawn as never, exists: () => false });
    expect(spawn).not.toHaveBeenCalled();
    expect(proc.err.join("")).toContain(RELEASE_ENTRY_PATH);
    expect(proc.exits).toEqual([1]);
  });

  it("starts the dev server with the parsed options and supervises it", async () => {
    const proc = fakeProcess();
    const server = { close: vi.fn(async () => {}), printUrls: vi.fn() };
    const start = vi.fn(async () => ({ server }));
    await runComposerCli(["dev", "--port", "0"], { proc, start: start as never });
    expect(start).toHaveBeenCalledWith({ port: 0 });
    expect(server.printUrls).toHaveBeenCalled();

    proc.emitter.emit("SIGINT");
    await vi.waitFor(() => expect(proc.exits).toEqual([128 + 2]));
    expect(server.close).toHaveBeenCalledTimes(1);
  });
});

describe("superviseDevServer", () => {
  it("closes once, even when the signal arrives repeatedly", async () => {
    const proc = fakeProcess();
    const server = { close: vi.fn(async () => {}) };
    superviseDevServer(server, proc);

    proc.emitter.emit("SIGTERM");
    proc.emitter.emit("SIGTERM");
    await vi.waitFor(() => expect(proc.exits.length).toBe(1));
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(proc.exits).toEqual([128 + 15]);
  });

  it("still exits when close rejects, so the port is never held by a stuck handler", async () => {
    const proc = fakeProcess();
    const server = { close: vi.fn(async () => { throw new Error("close failed"); }) };
    superviseDevServer(server, proc);

    proc.emitter.emit("SIGINT");
    await vi.waitFor(() => expect(proc.exits).toEqual([128 + 2]));
    expect(proc.err.join("")).toContain("close failed");
  });

  it("waits beyond the warning interval for owned writes to drain before exiting", async () => {
    vi.useFakeTimers();
    try {
      const proc = fakeProcess();
      let finish!: () => void;
      const server = { close: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })) };
      superviseDevServer(server, proc);
      proc.emitter.emit("SIGINT");
      await vi.advanceTimersByTimeAsync(CLOSE_GRACE_MS * 3);
      expect(proc.exits).toEqual([]);
      expect(proc.err).toEqual(["[zudo-composer] Waiting for safe dev server shutdown; active writes must finish before exit.\n"]);
      expect(vi.getTimerCount()).toBe(1);
      proc.emitter.emit("SIGTERM");
      expect(server.close).toHaveBeenCalledTimes(1);
      expect(proc.exits).toEqual([]);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(proc.exits).toEqual([128 + 2]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the keepalive when close throws synchronously", async () => {
    vi.useFakeTimers();
    try {
      const proc = fakeProcess();
      superviseDevServer({ close: () => { throw new Error("synchronous close failure"); } }, proc);
      proc.emitter.emit("SIGTERM");
      await vi.advanceTimersByTimeAsync(0);
      expect(proc.exits).toEqual([128 + 15]);
      expect(proc.err.join("")).toContain("synchronous close failure");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("superviseChild", () => {
  it("forwards SIGHUP only off Windows", () => {
    expect(forwardedSignals("darwin")).toEqual(["SIGINT", "SIGTERM", "SIGHUP"]);
    expect(forwardedSignals("win32")).toEqual(["SIGINT", "SIGTERM"]);
  });

  it("forwards each terminating signal to the child", () => {
    const proc = fakeProcess("darwin");
    const child = fakeChild();
    superviseChild(child as never, { label: "the API", entryPath: "/pkg/entry.mjs", proc: proc as never });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) proc.emitter.emit(signal);
    expect(child.kill.mock.calls.flat()).toEqual(["SIGINT", "SIGTERM", "SIGHUP"]);
  });

  it("re-raises the child's terminating signal on itself rather than reporting a plain exit code", () => {
    const proc = fakeProcess();
    const child = fakeChild();
    superviseChild(child as never, { label: "the API", entryPath: "/pkg/entry.mjs", proc: proc as never, signalNumbers: { SIGTERM: 15 } });
    child.emit("exit", null, "SIGTERM");
    expect(proc.kills).toEqual([[4242, "SIGTERM"]]);
    expect(proc.exits).toEqual([128 + 15]);
    // The forwarder must be gone before the re-raise, or it would swallow it.
    expect(proc.emitter.listenerCount("SIGTERM")).toBe(0);
  });

  it("passes a clean exit code through", () => {
    const proc = fakeProcess();
    const child = fakeChild();
    superviseChild(child as never, { label: "the API", entryPath: "/pkg/entry.mjs", proc: proc as never });
    child.emit("exit", 3, null);
    expect(proc.exits).toEqual([3]);
  });

  it("surfaces a spawn failure with the resolved path", () => {
    const proc = fakeProcess();
    const child = fakeChild();
    superviseChild(child as never, { label: "the API", entryPath: "/pkg/entry.mjs", proc: proc as never });
    child.emit("error", new Error("EACCES"));
    expect(proc.err.join("")).toContain("/pkg/entry.mjs");
    expect(proc.err.join("")).toContain("failed to start the API");
    expect(proc.exits).toEqual([1]);
  });
});
