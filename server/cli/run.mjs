// @ts-check
// `zudo-composer <command>`.
//
// The commands are deliberately asymmetric. `dev` boots Vite in
// this process — the server object is what has to be closed to release the
// port, so there is nothing to gain from a child. `release` is the JSON-stdin
// SiteProject release API. `release`, `seed`, `assets import`, `generate` and the one-shot
// `build-site` run in child processes, supervised by `spawnSupervised`.

import { constants as osConstants } from "node:os";
import { resolve } from "node:path";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { forwardedSignals, spawnSupervised } from "./supervise.mjs";
import { answerUsage, TOOL_VERSION } from "./usage.mjs";

/** Delay before reporting a slow graceful shutdown; never a forced-exit deadline. */
export const CLOSE_GRACE_MS = 2000;

export const EDIT_ENTRY_PATH = resolve(APP_ROOT, "server/cli/edit-entry.mjs");
export const RELEASE_ENTRY_PATH = resolve(APP_ROOT, "server/cli/release-entry.mjs");
export const BUILD_SITE_ENTRY_PATH = resolve(APP_ROOT, "server/cli/build-site-entry.mjs");
export const BUILD_HOSTED_EDITOR_ENTRY_PATH = resolve(APP_ROOT, "server/cli/build-hosted-editor-entry.mjs");
export const ASSETS_IMPORT_ENTRY_PATH = resolve(APP_ROOT, "server/cli/assets-import-entry.mjs");
export const SEED_ENTRY_PATH = resolve(APP_ROOT, "server/cli/seed-entry.mjs");
export const GENERATE_ENTRY_PATH = resolve(APP_ROOT, "server/cli/generate-entry.mjs");
export const GRAMMAR_ENTRY_PATH = resolve(APP_ROOT, "server/cli/grammar-entry.mjs");
export const INIT_ENTRY_PATH = resolve(APP_ROOT, "server/cli/init-entry.mjs");
export const SYNC_ENTRY_PATH = resolve(APP_ROOT, "server/cli/sync-entry.mjs");

/**
 * @param {string[]} argv
 * @returns {import("./run.d.mts").ParsedComposerCommand}
 */
export function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") return { command: "help" };
  if (command === "--version" || command === "-v") return { command: "version" };
  if (command === "mcp") {
    if (rest.length === 0) return { command: "mcp" };
    return rest[0] === "--help" || rest[0] === "-h" ? { command: "help" } : { error: "mcp takes no arguments; run it from the host directory." };
  }
  if ((command === "edit" || command === "release") && (rest[0] === "--help" || rest[0] === "-h")) return { command: "help" };
  if (command === "edit") return { command: "edit", rest };
  if (command === "sync") return { command: "sync", rest };
  if (command === "release") return { command: "release", rest };
  if (command === "init") return parseInit(rest);
  if (command === "assets") return parseAssetsImport(rest);
  if (command === "build-hosted-editor") return parseBuildHostedEditor(rest);
  if (command !== "dev" && command !== "build-site" && command !== "seed" && command !== "generate" && command !== "grammar") return { error: `Unknown command "${command}".` };

  /** @type {Record<string, unknown> & import("../site-build/run.d.mts").BuildSiteOptions & import("./run.d.mts").SeedOptions & import("./run.d.mts").GenerateOptions & import("./run.d.mts").GrammarOptions} */
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    const value = () => {
      const next = rest[index + 1];
      if (next === undefined || next === "" || next.startsWith("-")) return undefined;
      index += 1;
      return next;
    };
    if (argument === "--help" || argument === "-h") return { command: "help" };
    else if (argument === "--root") {
      const root = value();
      if (root === undefined) return { error: "--root requires a directory." };
      options.workspaceRoot = resolve(root);
    } else if (command === "seed") {
      if (argument === "--ready-workspace") options.readyWorkspace = true;
      else if (argument === "--from" || argument === "--output") {
        const path = value();
        if (path === undefined) return { error: `${argument} requires ${argument === "--from" ? "a file" : "a directory"}.` };
        if (argument === "--from") options.from = resolve(path);
        else options.outputRoot = resolve(path);
      } else return { error: `Unknown seed option "${argument}".` };
    } else if (command === "build-site") {
      if (argument === "--print-routes") options.printRoutes = true;
      else if (argument === "--verify") {
        const directory = value();
        if (directory === undefined) return { error: "--verify requires a directory." };
        options.verifyDirectory = resolve(directory);
      } else if (argument === "--source-revision") {
        const revision = value();
        if (revision === undefined || revision.trim() === "") return { error: "--source-revision requires a nonempty revision." };
        options.sourceRevision = revision;
      } else return { error: `Unknown build-site option "${argument}".` };
    } else if (command === "generate") {
      if (argument === "--check") options.check = true;
      else return { error: `Unknown generate option "${argument}".` };
    } else if (command === "grammar") {
      if (argument === "--json") options.json = true;
      else if (argument === "--template") {
        const template = value();
        if (template === undefined) return { error: "--template requires an id." };
        options.template = template;
      } else return { error: `Unknown grammar option "${argument}".` };
    } else if (argument === "--strict-port") options.strictPort = true;
    else if (argument === "--host") options.host = value() ?? true;
    else if (argument === "--port") {
      const port = value();
      if (port === undefined || !/^\d+$/.test(port) || Number(port) > 65535) return { error: `--port requires a number from 0 to 65535${port === undefined ? "" : `, not "${port}"`}.` };
      options.port = Number(port);
    } else return { error: `Unknown dev option "${argument}".` };
  }
  if (command === "seed" && options.outputRoot !== undefined && !options.readyWorkspace) return { error: "--output requires --ready-workspace." };
  return { command, options };
}

/** @param {string[]} args @returns {import("./run.d.mts").ParsedComposerCommand} */
function parseBuildHostedEditor(args) {
  /** @type {Partial<import("../hosted-editor/run.d.mts").BuildHostedEditorOptions>} */
  const options = {};
  /** @type {Record<string, "workspaceRoot" | "authoringBase" | "workspaceId" | "projectPath" | "outDir" | "label" | "siteFilesDir">} */
  const keys = { "--root": "workspaceRoot", "--authoring": "authoringBase", "--workspace": "workspaceId", "--project": "projectPath", "--out": "outDir", "--label": "label", "--site-files": "siteFilesDir" };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") return { command: "help" };
    if (argument === "--account-link") {
      const value = args[++index] ?? "";
      const match = /^([^=]+)=(?:(get|post):)?(\/.*)$/.exec(value);
      if (!match) return { error: "--account-link requires <label>=[post:]<path>, for example Team=/team or \"Sign out=post:/signout\"." };
      (options.accountLinks ??= []).push({ label: match[1], href: match[3], ...(match[2] ? { method: /** @type {"get" | "post"} */ (match[2]) } : {}) });
      continue;
    }
    const key = keys[argument];
    if (key === undefined) return { error: `Unknown build-hosted-editor option "${argument}".` };
    const value = args[++index];
    if (value === undefined || value.trim() === "" || value.startsWith("-")) return { error: `${argument} requires a value.` };
    if (options[key] !== undefined) return { error: `${argument} may be supplied only once.` };
    options[key] = key === "workspaceRoot" || key === "projectPath" || key === "outDir" || key === "siteFilesDir" ? resolve(value) : value;
  }
  if (options.authoringBase === undefined) return { error: "build-hosted-editor requires --authoring <path>." };
  if (options.workspaceId === undefined) return { error: "build-hosted-editor requires --workspace <id>." };
  return { command: "build-hosted-editor", options: { ...options, authoringBase: options.authoringBase, workspaceId: options.workspaceId } };
}

/** @param {string[]} args @returns {import("./run.d.mts").ParsedComposerCommand} */
function parseInit(args) {
  /** @type {Partial<import("../creator/init.mjs").InitOptions>} */
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") return { command: "help" };
    if (argument === "--hosted-auth") {
      if (options.hostedAuth) return { error: "Duplicate --hosted-auth." };
      options.hostedAuth = true;
    } else if (["--name", "--runtime-rev", "--tool-tarball", "--contract-tarball"].includes(argument)) {
      const value = args[++index];
      if (!value || value.trim() === "" || value.startsWith("-")) return { error: `${argument} requires ${argument === "--name" ? "a package name" : "a file"}.` };
      const key = argument === "--runtime-rev" ? "runtimeRev" : argument === "--name" ? "name" : argument === "--tool-tarball" ? "toolTarball" : "contractTarball";
      if (options[key] !== undefined) return { error: `${argument} may be supplied only once.` };
      options[key] = key === "name" || key === "runtimeRev" ? value : resolve(value);
    } else if (argument.startsWith("-")) return { error: `Unknown init option "${argument}".` };
    else if (options.target !== undefined) return { error: "init accepts one new directory." };
    else if (argument.trim() === "") return { error: "init requires a new directory." };
    else if (argument.split(/[\\/]/u).includes("..")) return { error: "init refuses parent traversal in the target." };
    else options.target = resolve(argument);
  }
  if (options.target === undefined) return { error: "init requires a new directory." };
  if ((options.toolTarball === undefined) !== (options.contractTarball === undefined)) return { error: "--tool-tarball and --contract-tarball must be supplied together." };
  if (options.runtimeRev !== undefined && (!/^[a-f0-9]{40}$/.test(options.runtimeRev) || options.toolTarball !== undefined)) return { error: "Use one full --runtime-rev commit without tarball options." };
  return { command: "init", options: { ...options, target: options.target } };
}

/** @param {string[]} rest @returns {import("./run.d.mts").ParsedComposerCommand} */
function parseAssetsImport(rest) {
  const [verb, ...args] = rest;
  if (verb === "--help" || verb === "-h") return { command: "help" };
  if (verb !== "import") return { error: 'assets requires the "import" subcommand.' };
  /** @type {{workspaceRoot?: string, manifest?: string}} */
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") return { command: "help" };
    if (argument === "--root") {
      const root = args[++index];
      if (root === undefined || root === "" || root.startsWith("-")) return { error: "--root requires a directory." };
      options.workspaceRoot = resolve(root);
    } else if (argument.startsWith("-")) return { error: `Unknown assets import option "${argument}".` };
    else if (argument.trim() === "") return { error: "assets import requires a nonempty manifest path." };
    else if (options.manifest !== undefined) return { error: "assets import accepts one manifest path." };
    else options.manifest = argument;
  }
  return { command: "assets-import", options };
}

/**
 * Close the dev server on a terminating signal, then exit with the shell's
 * 128+n convention for death-by-signal. Without the close, an in-process
 * server keeps its port bound for as long as Node takes to unwind.
 *
 * There is no child here whose cause of death has to be relayed, so this
 * exits rather than re-raising: re-raising an in-process signal races an
 * already-empty event loop and would report a signal or a plain 0 depending
 * on which won.
 * @param {{close(): Promise<void>}} server
 * @param {any} proc
 */
export function superviseDevServer(server, proc = process) {
  let closing = false;
  for (const signal of forwardedSignals(proc.platform)) {
    proc.on(signal, async () => {
      if (closing) return;
      closing = true;
      // A pending Promise alone does not keep Node alive. Keep a referenced
      // handle until close has drained owned requests and released their locks.
      // A deadline cannot distinguish a stalled optimizer from a safe write.
      let warned = false;
      const keepAlive = globalThis.setInterval(() => {
        if (warned) return;
        warned = true;
        proc.stderr.write("[zudo-composer] Waiting for safe dev server shutdown; active writes must finish before exit.\n");
      }, CLOSE_GRACE_MS);
      try {
        await server.close();
      } catch (error) {
        proc.stderr.write(`[zudo-composer] dev server did not shut down cleanly: ${error instanceof Error ? error.message : String(error)}\n`);
      } finally {
        globalThis.clearInterval(keepAlive);
      }
      const number = osConstants.signals[/** @type {NodeJS.Signals} */ (signal)];
      proc.exit(number ? 128 + number : 1);
    });
  }
  return server;
}

/**
 * @param {string[]} argv
 * @param {{proc?: any, start?: (options: Record<string, unknown>) => Promise<{server: any}>, spawn?: typeof import("node:child_process").spawn, exists?: (path: string) => boolean}} [deps]
 */
export async function runComposerCli(argv, deps = {}) {
  const proc = deps.proc ?? process;
  if (argv[0] === "hosted") {
    // Network only and in-process: no host project, config, child process or CMS state.
    const { runHostedCli } = await import("./hosted.mjs");
    await runHostedCli(argv.slice(1), { proc: { stdout: proc.stdout, stderr: proc.stderr, platform: proc.platform, env: proc.env ?? {},
      set exitCode(value) { proc.exitCode = value; }, get exitCode() { return proc.exitCode; } } });
    return;
  }
  const parsed = parseArguments(argv);

  if ("error" in parsed || parsed.command === "help") {
    answerUsage(parsed, argv[0], proc);
    return;
  }
  if (parsed.command === "version") {
    proc.stdout.write(`${TOOL_VERSION}\n`);
    return;
  }
  if (parsed.command === "mcp") {
    try {
      const { runStdio } = await import("../mcp/stdio.mjs");
      await runStdio(proc);
    } catch (error) {
      proc.stderr.write(`[zudo-composer] mcp failed: ${error instanceof Error ? error.message : String(error)}\n`);
      proc.exitCode = 1;
    }
    return;
  }
  if (parsed.command === "edit") {
    spawnSupervised({ command: proc.execPath, args: [EDIT_ENTRY_PATH, ...parsed.rest], label: "the deterministic editor", entryPath: EDIT_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}), ...(deps.exists ? { exists: deps.exists } : {}), proc });
    return;
  }
  if (parsed.command === "sync") {
    spawnSupervised({ command: proc.execPath, args: [SYNC_ENTRY_PATH, ...parsed.rest], label: "Artifacts sync", entryPath: SYNC_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}), ...(deps.exists ? { exists: deps.exists } : {}), proc });
    return;
  }
  if (parsed.command === "release") {
    spawnSupervised({
      command: proc.execPath,
      args: [RELEASE_ENTRY_PATH, ...parsed.rest],
      label: "the SiteProject release API",
      entryPath: RELEASE_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "init") {
    const { target, name, toolTarball, contractTarball } = parsed.options;
    const args = [INIT_ENTRY_PATH, target];
    if (name !== undefined) args.push("--name", name);
    if (parsed.options.hostedAuth) args.push("--hosted-auth");
    if (parsed.options.runtimeRev) args.push("--runtime-rev", parsed.options.runtimeRev);
    if (toolTarball !== undefined) args.push("--tool-tarball", toolTarball);
    if (contractTarball !== undefined) args.push("--contract-tarball", contractTarball);
    spawnSupervised({
      command: proc.execPath, args, label: "the host creator", entryPath: INIT_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "assets-import") {
    const args = [ASSETS_IMPORT_ENTRY_PATH];
    if (parsed.options.manifest !== undefined) args.push(parsed.options.manifest);
    if (parsed.options.workspaceRoot !== undefined) args.push("--root", parsed.options.workspaceRoot);
    spawnSupervised({
      command: proc.execPath,
      args,
      label: "the Assets importer",
      entryPath: ASSETS_IMPORT_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "build-site") {
    const { workspaceRoot, printRoutes, verifyDirectory, sourceRevision } = parsed.options;
    const args = [BUILD_SITE_ENTRY_PATH];
    if (workspaceRoot !== undefined) args.push("--root", workspaceRoot);
    if (printRoutes) args.push("--print-routes");
    if (verifyDirectory !== undefined) args.push("--verify", verifyDirectory);
    if (sourceRevision !== undefined) args.push("--source-revision", sourceRevision);
    spawnSupervised({
      command: proc.execPath,
      args,
      label: "the static website builder",
      entryPath: BUILD_SITE_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "build-hosted-editor") {
    const { workspaceRoot, authoringBase, workspaceId, projectPath, outDir, label, siteFilesDir, accountLinks = [] } = parsed.options;
    const args = [BUILD_HOSTED_EDITOR_ENTRY_PATH, "--authoring", authoringBase, "--workspace", workspaceId];
    if (workspaceRoot !== undefined) args.push("--root", workspaceRoot);
    if (projectPath !== undefined) args.push("--project", projectPath);
    if (outDir !== undefined) args.push("--out", outDir);
    if (label !== undefined) args.push("--label", label);
    if (siteFilesDir !== undefined) args.push("--site-files", siteFilesDir);
    for (const { label: name, href, method } of accountLinks) args.push("--account-link", `${name}=${method ? `${method}:` : ""}${href}`);
    spawnSupervised({
      command: proc.execPath,
      args,
      label: "the hosted editor builder",
      entryPath: BUILD_HOSTED_EDITOR_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "seed") {
    const { workspaceRoot, from, readyWorkspace, outputRoot } = parsed.options;
    const args = [SEED_ENTRY_PATH];
    if (workspaceRoot !== undefined) args.push("--root", workspaceRoot);
    if (from !== undefined) args.push("--from", from);
    if (readyWorkspace) args.push("--ready-workspace");
    if (outputRoot !== undefined) args.push("--output", outputRoot);
    spawnSupervised({
      command: proc.execPath,
      args,
      label: "the SiteProject seed command",
      entryPath: SEED_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "generate") {
    const { workspaceRoot, check } = parsed.options;
    const args = [GENERATE_ENTRY_PATH];
    if (workspaceRoot !== undefined) args.push("--root", workspaceRoot);
    if (check) args.push("--check");
    spawnSupervised({
      command: proc.execPath,
      args,
      label: "the SiteProject generator",
      entryPath: GENERATE_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }
  if (parsed.command === "grammar") {
    const { workspaceRoot, json, template } = parsed.options;
    const args = [GRAMMAR_ENTRY_PATH];
    if (workspaceRoot !== undefined) args.push("--root", workspaceRoot);
    if (json) args.push("--json");
    if (template !== undefined) args.push("--template", template);
    spawnSupervised({
      command: proc.execPath,
      args,
      label: "the composition grammar",
      entryPath: GRAMMAR_ENTRY_PATH,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
      ...(deps.exists ? { exists: deps.exists } : {}),
      proc,
    });
    return;
  }

  const start = deps.start ?? (async (options) => (await import("../dev-server.mjs")).startComposerDevServer(options));
  let server;
  try {
    ({ server } = await start(parsed.options));
  } catch (error) {
    proc.stderr.write(`[zudo-composer] dev failed: ${error instanceof Error ? error.message : String(error)}\n`);
    proc.exitCode = 1;
    return;
  }
  superviseDevServer(server, proc);
  server.printUrls?.();
  return server;
}
