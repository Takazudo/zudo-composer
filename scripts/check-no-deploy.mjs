// @ts-check
// Audit validation entry points without running them. Follow package aliases,
// local workflow/actions, shell wrappers and JS/TS imports/command arguments.
// Cloudflare (cf, Wrangler) commands must have statically provable dry-run
// arguments; opaque
// Cloudflare wrappers and SDK/API calls are deliberately rejected.
import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { parse } from "yaml";
import { discoverConsumerHosts } from "./check-consumer-boundary.mjs";

// Exact reviewed third-party actions. mise-action installs only the Node.js and
// pnpm pinned in mise.toml; actions/cache stores the pnpm store. Neither deploys.
const REVIEWED_EXACT_ACTIONS = new Set([
  "actions/download-artifact@634f93cb2916e3fdff6788551b99b062d0335ce0",
  "jdx/mise-action@409a78585f16b1cb5a75497118d8054c35839b01",
  "actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
]);

const self = fileURLToPath(import.meta.url);
const localEntries = ["check", "hosted:installed", "sg:pins", "sg:build-site", "sg:build-styleguide", "sg:build-styleguides", "sg:computed-styles", "smoke:host-install", "packed-host:matrix", "consumer:boundary", "creator:check", "cms:check", "cms:regenerate", "public:check", "public:installed", "artifacts-sync:proof", "sample:check", "demo:build-sites", "demo:build-site", "demo:build-editor", "demo:build-editors", "test:browser:demo-editor", "site-static:verify", "doc:build-site", "doc:build", "doc:check"];
const packageOperations = new Set(["install", "pack", "add", "remove", "rebuild"]);
// zfb is a static site generator; it never talks to Cloudflare.
const localBinaries = new Set(["vite", "vitest", "tsc", "eslint", "playwright", "rollup", "zudo-composer", "zfb", "zudo-sg"]);
const shellBinaries = new Set(["sh", "bash", "zsh"]);
const vitePlusBinaries = new Set(["vp", "vpx", "vpr", "vite-plus"]);
const ordinaryBinaries = new Set(["git", "tar", "find", "grep", "echo", "printf", "test", "true", "false", "mkdir", "rm", "cp", "mv", "cat", "pwd", "chmod"]);
const processNames = new Set(["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "run", "runCommand", "runInitCommand"]);
const nativeProcessNames = new Set(["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync"]);
const unknown = "<dynamic>";
// Installers that copy a fixture into a disposable consumer and run its proofs
// there with the consumer as cwd. Node entries those proofs start are read from
// the fixture source; an entry that resolves to no single fixture file fails closed.
const installedFixtures = new Map([["scripts/verify-hosted-consumer.mjs", "fixtures/hosted-content-consumer"]]);
// A path computed from `import.meta.resolve("zudo-composer/<export>")`: provably inside the installed package root,
// which is this repository. Any other dynamic prefix stays `unknown`.
const installedPackage = "<installed:zudo-composer>";

/**
 * Read pnpm's workspace package globs and return every matching package
 * manifest, including brace patterns and exclusions. Only inspect matching
 * directories; dependencies and unrelated nested checkouts are not members.
 *
 * @param {string} root
 * @returns {string[]}
 */
function discoverWorkspaceManifests(root) {
  const workspaceFile = join(root, "pnpm-workspace.yaml");
  if (!existsSync(workspaceFile)) return [];
  const workspace = object(parse(readFileSync(workspaceFile, "utf8")));
  const patterns = workspace.packages === undefined ? [] : workspace.packages;
  if (!Array.isArray(patterns) || !patterns.every((pattern) => typeof pattern === "string" && pattern.length > 0)) {
    throw new Error("No-deploy assertion: pnpm workspace packages must be an array of nonempty glob strings");
  }
  /** @param {string[]} entries */
  const expand = (entries) => globSync(entries.map((pattern) => `${pattern.replace(/\/+$/u, "")}/package.json`), {
    cwd: root, exclude: (path) => path.split(/[/\\]/u).some((part) => ["node_modules", ".git", "bower_components"].includes(part)),
  }).map((manifest) => resolve(root, manifest));
  const included = expand(patterns.filter((pattern) => !pattern.startsWith("!")));
  const excluded = new Set(expand(patterns.filter((pattern) => pattern.startsWith("!")).map((pattern) => pattern.slice(1))));
  return [...new Set(included)].filter((manifest) => !excluded.has(manifest)).sort();
}

/** @param {unknown} value @returns {Record<string, any>} */
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};

/** Split shell words without dropping executable segments after ;, && or pipes.
 * Substitutions cannot supply commands unseen by the audit.
 * @param {string} source */
export function shellCommands(source) {
  /** @type {string[][]} */
  const commands = [];
  /** @type {string[]} */
  let words = [];
  let word = "", quote = "", active = false;
  const flush = () => { if (active) words.push(word); word = ""; active = false; };
  const finish = () => { flush(); if (words.length) commands.push(words); words = []; };
  source = source.replace(/\\\r?\n/gu, " ").replace(/\$\{\{[\s\S]*?\}\}/gu, unknown);
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"') word += source[++index] ?? "";
      else word += char;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; active = true; }
    else if (char === "\\") { word += source[++index] ?? ""; active = true; }
    else if (char === "#" && !active) { while (index < source.length && source[index] !== "\n") index++; finish(); }
    else if (";&|\n".includes(char)) finish();
    else if (/\s/u.test(char)) flush();
    else { word += char; active = true; }
  }
  if (quote) throw new Error("Unclosed shell quote");
  finish();
  return commands;
}

/** @param {{root?: string, entries?: string[], hostRoots?: string[]}} [options] */
export function checkNoDeploy({ root = resolve(import.meta.dirname, ".."), entries = localEntries, hostRoots = [] } = {}) {
  root = realpathSync(root);
  const manifests = new Map([[root, object(JSON.parse(readFileSync(join(root, "package.json"), "utf8")))],
    ...discoverConsumerHosts(root).map((host) => /** @type {[string, Record<string, any>]} */ ([host, object(JSON.parse(readFileSync(join(host, "package.json"), "utf8")))]))]);
  // pnpm install/pack also reaches lifecycle hooks of non-host workspace
  // packages, including the component-contract prepare/build chain.
  for (const directory of ["packages", "fixtures"]) if (existsSync(join(root, directory))) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) if (entry.isDirectory()) {
      const path = join(root, directory, entry.name);
      if (existsSync(join(path, "package.json"))) manifests.set(path, JSON.parse(readFileSync(join(path, "package.json"), "utf8")));
    }
  }
  for (const host of hostRoots) manifests.set(resolve(host), JSON.parse(readFileSync(join(host, "package.json"), "utf8")));
  const toolManifest = /** @type {Record<string, any>} */ (manifests.get(root));
  const toolBins = new Set(Object.values(typeof toolManifest.bin === "string" ? { [toolManifest.name]: toolManifest.bin } : object(toolManifest.bin))
    .filter((value) => typeof value === "string").map((value) => resolve(root, value)));
  /** The installed tool's own entry points, which keep the repository's rules when a fixture proof runs them: its
   * package `bin` and the CLI under `server/cli/` (whatever those spawn is then reached with the tool's origin).
   * @param {string} file */
  const isToolEntry = (file) => toolBins.has(file) || file.startsWith(join(root, "server/cli") + sep);
  /** The exports target of `zudo-composer` / `zudo-composer/<subpath>` in this package, as `<installed>/<path>`.
   * @param {string} specifier @returns {string} */
  function installedExport(specifier) {
    const match = /^zudo-composer(\/[^\0]+)?$/u.exec(specifier);
    if (!match || toolManifest.name !== "zudo-composer") return unknown;
    const exported = object(toolManifest.exports)[match[1] ? `.${match[1]}` : "."];
    const target = typeof exported === "string" ? exported : [object(exported).import, object(exported).node, object(exported).default].find((value) => typeof value === "string");
    if (typeof target !== "string" || !target.startsWith("./")) return unknown;
    const path = posix.normalize(target.slice(2));
    return path.startsWith("../") || path === ".." ? unknown : `${installedPackage}/${path}`;
  }
  // Standalone styleguide hosts are deliberately outside the root pnpm
  // workspace, but their validation/build scripts run on CI and must receive
  // the same no-deploy audit as discovered consumer hosts.
  for (const manifest of globSync("styleguide/*/package.json", {
    cwd: root,
    exclude: (path) => path.split(/[/\\]/u).some((part) => ["node_modules", ".git", "bower_components"].includes(part)),
  })) {
    const directory = dirname(resolve(root, manifest));
    manifests.set(directory, object(JSON.parse(readFileSync(resolve(root, manifest), "utf8"))));
  }
  // Keep the existing package/fixture command discovery above, but include
  // every pnpm workspace member when following lifecycle hooks. Documentation
  // is a workspace package without a consumer-host role, so its ordinary
  // development scripts are not treated as repository validation entries.
  const lifecycleOnlyManifests = new Set();
  const workspaceMembers = discoverWorkspaceManifests(root).map((manifest) => dirname(manifest));
  for (const directory of workspaceMembers) {
    if (!manifests.has(directory)) lifecycleOnlyManifests.add(directory);
    manifests.set(directory, object(JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))));
  }
  const visitedScripts = new Set(), visitedSources = new Set(), visitedWorkflows = new Set();
  const commands = new Set();
  let inlineSequence = 0;
  /** @type {Map<string, {tree: import('typescript').SourceFile, bindings: Map<string, import('typescript').Expression>, imports: Map<string, {file: string, name: string}>}>} */
  const modules = new Map();
  /** @param {string} message @param {string} origin */
  /** @type {(message: string, origin: string) => never} */
  const fail = (message, origin) => { throw new Error(`No-deploy assertion: ${message}\nReachable from ${origin}`); };
  /** @param {string} path @param {string} origin */
  function assertAllowedPath(path, origin) {
    if (/(?:^|\/)scripts\/hosted-demo\/(?:deploy|live-check|workflow-guard)\.mjs$/u.test(path.replaceAll("\\", "/"))
      || path.endsWith("/.github/workflows/hosted-demo-deploy.yml")) fail(`production entry point ${path}`, origin);
  }
  /** @param {string} path */
  function sourcePath(path) {
    for (const candidate of [path, ...[".mjs", ".js", ".ts", ".tsx"].map((suffix) => path + suffix), path.replace(/\.js$/u, ".ts")]) {
      if (existsSync(candidate) && /\.(?:[cm]?[jt]sx?|sh|bash|zsh)$/u.test(candidate)) return resolve(candidate);
    }
    return undefined;
  }
  /** @param {string} directory @param {string} name @param {string} origin */
  function script(directory, name, origin) {
    if (name === "hosted-demo:deploy" || name === "hosted-demo:live-check" || name === "hosted-demo:workflow-guard") fail(`forbidden script ${name}`, origin);
    if (!manifests.has(directory) && existsSync(join(directory, "package.json"))) manifests.set(directory, JSON.parse(readFileSync(join(directory, "package.json"), "utf8")));
    const scripts = object(manifests.get(directory)?.scripts);
    if (typeof scripts[name] !== "string") fail(`unresolved package script ${name} in ${relative(root, directory) || "."}`, origin);
    const key = `${directory}:${name}`;
    if (visitedScripts.has(key)) return;
    visitedScripts.add(key);
    for (const hook of [`pre${name}`, name, `post${name}`]) if (typeof scripts[hook] === "string") shell(scripts[hook], directory, `${origin} -> ${relative(root, directory) || "."}/package.json#${hook}`);
  }
  /** @param {string[]} words @param {string} cwd @param {string} origin @param {boolean} [fromSource] */
  function invocation(words, cwd, origin, fromSource = false) {
    words = [...words];
    while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(words[0] ?? "")) words.shift();
    if (!words.length) return;
    const executable = words.shift() ?? "";
    const binary = basename(executable).replace(/\.cmd$/u, "");
    commands.add([binary, ...words].join(" "));
    if (binary.includes(unknown) || /[$`]/u.test(binary)) fail("dynamic shell executable needs explicit review", origin);
    if (binary === "env" || binary === "corepack") return invocation(words, cwd, origin, fromSource);
    if (binary === "wrangler" || /^wrangler@/u.test(binary)) {
      // Only this explicit shape may touch Cloudflare tooling. Flags that look
      // like --dry-run=false, --dry-run true or dry-run on `versions upload`
      // cannot turn another Wrangler command into a permitted operation.
      if (words[0] !== "deploy" || !words.includes("--dry-run") || words.some((word) => word.includes(unknown) || /^(?:--dry-run=|--no-dry-run)/u.test(word))
        || words.filter((word) => word === "--dry-run").length !== 1) fail(`Cloudflare command is not an explicit Wrangler deploy --dry-run: ${[binary, ...words].join(" ")}`, origin);
      const dry = words.indexOf("--dry-run");
      if (words[dry + 1] && !words[dry + 1].startsWith("--")) fail("--dry-run must be a standalone boolean flag", origin);
      return;
    }
    if (/^(?:cf|cloudflare)(?:@|$)/u.test(binary)) {
      // The cf CLI (bin names `cf` and `cloudflare`) gets exactly one shape:
      // `cf deploy <directory> --mode <target> --dry-run`, which builds Build
      // Output locally and sends no API request. The directory and mode may be
      // dynamic single arguments; every flag is a fixed word, so no value can
      // add --force, drop the trailing --dry-run or pick another verb.
      // The only other shape is the literal `cf deploy --prebuilt --dry-run`,
      // which validates an existing Build Output tree without an API request.
      if (words.join(" ") === "deploy --prebuilt --dry-run") return;
      const [verb, directory, modeFlag, mode, dryRun, ...rest] = words;
      const value = (/** @type {string | undefined} */ word) => typeof word === "string" && word.length > 0 && !word.startsWith("-");
      if (verb !== "deploy" || !value(directory) || modeFlag !== "--mode" || !value(mode) || dryRun !== "--dry-run" || rest.length) {
        fail(`Cloudflare command is not an explicit cf deploy <directory> --mode <target> --dry-run (or cf deploy --prebuilt --dry-run): ${[binary, ...words].join(" ")}`, origin);
      }
      return;
    }
    if ([binary, ...words].some((word) => /api\.cloudflare\.com|(?:^|\/)cloudflare(?:$|@)/iu.test(word))) fail("direct Cloudflare API/SDK invocation is outside build/verify/dry-run", origin);
    if (binary === "pnpm" || binary === "npm" || binary === "npx") {
      // CI prints the mise.toml package manager and locates its store for the
      // cache; these exact read-only queries run no package script.
      if (binary === "pnpm" && ["--version", "store path --silent >> $GITHUB_OUTPUT"].includes(words.join(" "))) return;
      if (binary === "npm" && origin.includes("scripts/npm/smoke.mjs") && words.join(" ") === "create @takazudo/zudo-composer@latest -- my-site") return;
      // The only release operations are script-free uploads of the reviewed archive.
      if (binary === "npm" && origin.includes("scripts/npm/release.mjs") &&
          (words.join(" ") === "--version" ||
           /^publish \.\/candidate\.tgz --ignore-scripts --access=public --tag=latest --registry=https:\/\/registry\.npmjs\.org --fetch-retries=0 --(?:dry-run|provenance)$/u.test(words.join(" ")))) return;
      while (words[0]?.startsWith("-")) {
        const option = words.shift();
        if (["--dir", "-C", "--prefix"].includes(option ?? "")) cwd = resolve(cwd, words.shift() ?? unknown);
        else if (option === "-w" || option === "--workspace-root") cwd = root;
        else if (option === "--filter" && binary === "pnpm" && cwd === root) {
          // Only one workspace package by its full name, and as the last option: a pattern, a path or another filter
          // could select packages whose scripts this audit does not follow.
          const name = words.shift();
          const selected = workspaceMembers.filter((directory) => manifests.get(directory)?.name === name);
          if (selected.length !== 1 || words[0]?.startsWith("-")) fail(`unsupported package-manager filter ${name}`, origin);
          cwd = selected[0];
        }
        else fail(`unsupported package-manager selector ${option}`, origin);
      }
      const verb = words.shift();
      if (!verb || verb.includes(unknown)) fail("unresolved package-manager command", origin);
      if (verb === "exec" || binary === "npx") return invocation(binary === "npx" ? [verb, ...words] : words, cwd, origin, fromSource);
      if (verb === "dlx") return invocation(words, cwd, origin, fromSource);
      if (packageOperations.has(verb)) {
        // Local lifecycle hooks are also reachable through installs and packs.
        for (const [directory, manifest] of manifests) for (const hook of ["preinstall", "install", "postinstall", "prepare", "prepack", "postpack"]) {
          if (typeof manifest.scripts?.[hook] === "string") script(directory, hook, origin);
        }
        return;
      }
      const name = verb === "run" || verb === "run-script" ? words.shift() : verb;
      if (!name) fail("missing script name", origin);
      const candidates = fromSource ? [...manifests.keys()].filter((directory) => typeof manifests.get(directory)?.scripts?.[name ?? ""] === "string") : [cwd];
      if (!candidates.length) fail(`unresolved package script ${name}`, origin);
      for (const directory of candidates) script(directory, /** @type {string} */ (name), origin);
      return;
    }
    if (shellBinaries.has(binary)) {
      if (words[0] === "-c" || words[0] === "-lc") return shell(words[1] ?? "", cwd, origin);
      const file = sourcePath(resolve(cwd, words[0] ?? ""));
      if (!file) fail(`unresolved shell wrapper ${words[0]}`, origin);
      return source(/** @type {string} */ (file), cwd, origin);
    }
    if (["node", "tsx"].includes(binary)) {
      const inline = words.findIndex((word) => ["-e", "--eval", "-p", "--print"].includes(word));
      if (inline >= 0) return javascript(words[inline + 1] ?? "", join(cwd, `.no-deploy-inline-${++inlineSequence}.mjs`), cwd, origin);
      const valueOptions = binary === "tsx" ? ["--import", "--loader", "--tsconfig"] : ["--import", "--loader"];
      const candidate = words.find((word, index) => !word.startsWith("-") && !valueOptions.includes(words[index - 1]));
      if (!candidate) fail("unresolved Node entry", origin);
      if (/(?:^|\/)wrangler\/(?:bin|wrangler-dist)\//u.test(candidate)) return invocation(["wrangler", ...words.slice(words.indexOf(candidate) + 1)], cwd, origin, fromSource);
      if (/(?:^|\/)cf\/(?:bin|dist)\//u.test(candidate)) return invocation(["cf", ...words.slice(words.indexOf(candidate) + 1)], cwd, origin, fromSource);
      assertAllowedPath(/** @type {string} */ (candidate), origin);
      const fixture = [...installedFixtures].find(([installer]) => origin.includes(installer))?.[1];
      // The installed tool's own files (e.g. its bin, run by a creator or a fixture proof) are this repository's source,
      // but only where the path provably names the installed package: `node_modules/zudo-composer/...`, or a path
      // computed from the package's own exports (`import.meta.resolve("zudo-composer/...")`). Any other dynamic prefix
      // is looked up in the fixture below and fails closed there.
      const installedTool = /(?:^|\/)node_modules\/zudo-composer\/(.+)$/u.exec(/** @type {string} */ (candidate))?.[1];
      let toolFile;
      if (/** @type {string} */ (candidate).startsWith(`${installedPackage}/`)) {
        const path = posix.normalize(/** @type {string} */ (candidate).slice(installedPackage.length + 1));
        toolFile = path.includes(unknown) || path.startsWith("../") || path === ".." ? undefined : sourcePath(resolve(root, path));
        if (!toolFile) fail(`unresolved installed-package Node entry ${candidate}`, origin);
      } else if (installedTool && !installedTool.includes(unknown) && !installedTool.split("/").includes("..")) toolFile = sourcePath(resolve(root, installedTool));
      const file = toolFile ?? sourcePath(resolve(cwd, candidate ?? ""));
      if (file) return source(file, cwd, origin);
      if (fixture) {
        const fixtureRoot = resolve(root, fixture);
        const copied = installedFixtureEntry(fixtureRoot, /** @type {string} */ (candidate), origin);
        return source(copied, fixtureRoot, `${origin} -> ${relative(root, copied)}`);
      }
      if (!fromSource) fail(`unresolved Node wrapper ${candidate}`, origin);
      return;
    }
    if (binary === "create-zudo-composer") {
      source(join(root, "packages/create-zudo-composer/bin/create-zudo-composer.mjs"), root, origin);
      return source(join(root, "bin/zudo-composer.mjs"), root, origin);
    }
    if (localBinaries.has(binary)) {
      // CLI/build configurations may import local wrappers too.
      for (const name of binary === "vite" ? ["vite.config"] : binary === "vitest" ? ["vitest.config", "vite.config"] : []) {
        const config = sourcePath(resolve(cwd, name));
        if (config) source(config, cwd, origin);
      }
      for (let index = 0; index < words.length; index++) if (words[index] === "--config") {
        const file = sourcePath(resolve(cwd, words[index + 1]));
        if (file) source(file, cwd, origin);
      }
      if (binary === "zudo-composer") source(join(root, "bin/zudo-composer.mjs"), root, origin);
      return;
    }
    if (ordinaryBinaries.has(binary)) return;
    // Vite+ adoption was deferred (zudo-composer#1007): `vp run`/`exec`/`dlx`
    // and the vpx/vpr shims can launch any command, so no Vite+ grammar is accepted.
    if (vitePlusBinaries.has(binary)) fail(`Vite+ command has no accepted no-deploy grammar: ${[binary, ...words].join(" ")}`, origin);
    const file = sourcePath(resolve(cwd, executable));
    if (file) return source(file, cwd, origin);
    fail(`unreviewed command ${binary}`, origin);
  }
  /** @param {string} text @param {string} cwd @param {string} origin */
  function shell(text, cwd, origin) {
    if (/`|\$\(/u.test(text)) fail("shell command substitution needs explicit review", origin);
    for (const words of shellCommands(text)) invocation(words, cwd, origin);
  }
  /** @param {string} text @param {string} file */
  function module(text, file) {
    const existing = modules.get(file);
    if (existing) return existing;
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    /** @type {Map<string, import('typescript').Expression>} */
    const bindings = new Map();
    /** @type {Map<string, {file: string, name: string}>} */
    const imports = new Map();
    /** @param {import('typescript').Node} node */
    function collect(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) bindings.set(node.name.text, node.initializer);
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith(".")) {
        const imported = sourcePath(resolve(dirname(file), node.moduleSpecifier.text));
        const named = node.importClause?.namedBindings;
        if (imported && named && ts.isNamedImports(named)) for (const item of named.elements) imports.set(item.name.text, { file: imported, name: (item.propertyName ?? item.name).text });
      }
      ts.forEachChild(node, collect);
    }
    collect(tree);
    const result = { tree, bindings, imports };
    modules.set(file, result);
    return result;
  }
  /** Evaluate literal command data, including aliases and concatenations.
   * Unknown arguments stay visible rather than disappearing from dry-run checks.
   * @param {import('typescript').Node | undefined} node @param {string} file @param {Set<string>} [seen] @param {Map<string, string[]>} [parameters] @returns {string[]} */
  function values(node, file, seen = new Set(), parameters = new Map()) {
    if (!node) return [unknown];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isSpreadElement(node)) return values(node.expression, file, seen, parameters);
    if (ts.isPropertyAccessExpression(node) && ["process.execPath", "proc.execPath"].includes(node.getText())) return ["node"];
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const binding = modules.get(file)?.bindings.get(node.expression.text);
      if (binding && ts.isObjectLiteralExpression(binding)) {
        const property = binding.properties.filter(ts.isPropertyAssignment).find((item) => item.name.getText().replaceAll(/["']/gu, "") === node.name.text);
        if (property) return values(property.initializer, file, seen, parameters);
      }
    }
    if (ts.isIdentifier(node)) {
      if (parameters.has(node.text)) return parameters.get(node.text) ?? [unknown];
      const key = `${file}:${node.text}`;
      if (seen.has(key)) return [unknown];
      seen = new Set([...seen, key]);
      const data = modules.get(file);
      const binding = data?.bindings.get(node.text);
      if (binding) return values(binding, file, seen, parameters);
      const imported = data?.imports.get(node.text);
      if (imported) {
        const target = module(readFileSync(imported.file, "utf8"), imported.file);
        return values(target.bindings.get(imported.name), imported.file, seen);
      }
      return [unknown];
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((item) => values(item, file, seen, parameters));
    if (ts.isConditionalExpression(node)) return [...values(node.whenTrue, file, seen, parameters), ...values(node.whenFalse, file, seen, parameters)];
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return [values(node.left, file, seen, parameters).join("") + values(node.right, file, seen, parameters).join("")];
    if (ts.isTemplateExpression(node)) return [node.head.text + node.templateSpans.map((span) => values(span.expression, file, seen, parameters).join("") + span.literal.text).join("")];
    if (ts.isCallExpression(node) && ["import.meta.resolve", "require.resolve"].includes(node.expression.getText())) {
      const specifier = values(node.arguments[0], file, seen, parameters);
      return [specifier.length === 1 ? installedExport(/** @type {string} */ (specifier[0])) : unknown];
    }
    if (ts.isCallExpression(node) && ["fileURLToPath", "dirname"].includes(node.expression.getText())) {
      const value = values(node.arguments[0], file, seen, parameters);
      if (value.length !== 1 || !value[0]?.startsWith(`${installedPackage}/`) || value[0].includes(unknown)) return [unknown];
      return [node.expression.getText() === "dirname" ? posix.dirname(value[0]) : value[0]];
    }
    if (ts.isCallExpression(node) && /(?:^|\.)(?:join|resolve)$/u.test(node.expression.getText())) return [node.arguments.map((item) => values(item, file, seen, parameters).join("")).join("/")];
    return [unknown];
  }
  /** @param {string} text @param {string} file @param {string} cwd @param {string} origin */
  function javascript(text, file, cwd, origin) {
    const data = module(text, file);
    const callableNames = new Set(processNames);
    const nativeNames = new Set(nativeProcessNames);
    const processNamespaces = new Set();
    const requireNames = new Set(["require"]);
    const createRequireNames = new Set(["createRequire"]);
    /** @param {import('typescript').Node} node */
    function aliases(node) {
      if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === "createRequire") createRequireNames.add(node.name.text);
      if (ts.isImportSpecifier(node) && processNames.has((node.propertyName ?? node.name).text)) {
        callableNames.add(node.name.text);
        if (nativeProcessNames.has((node.propertyName ?? node.name).text)) nativeNames.add(node.name.text);
      }
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /^(?:node:)?child_process$/u.test(node.moduleSpecifier.text)) {
        const binding = node.importClause?.namedBindings;
        if (binding && ts.isNamespaceImport(binding)) processNamespaces.add(binding.name.text);
        if (node.importClause?.name) processNamespaces.add(node.importClause.name.text);
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        if (ts.isIdentifier(node.initializer) && callableNames.has(node.initializer.text)) {
          callableNames.add(node.name.text);
          if (nativeNames.has(node.initializer.text)) nativeNames.add(node.name.text);
        }
        if (ts.isCallExpression(node.initializer) && createRequireNames.has(node.initializer.expression.getText())) requireNames.add(node.name.text);
      }
      ts.forEachChild(node, aliases);
    }
    let count;
    do { count = callableNames.size + requireNames.size + createRequireNames.size; aliases(data.tree); }
    while (count !== callableNames.size + requireNames.size + createRequireNames.size);
    /** Keep conditional command/argument alternatives separate; checking only
     * the CI platform's branch could hide a mutation behind another condition.
     * @param {import('typescript').Node | undefined} node @param {string} owner
     * @param {Map<string, string[]>} parameters @param {Set<string>} [seen]
     * @returns {string[][]} */
    function alternatives(node, owner, parameters, seen = new Set()) {
      if (!node) return [[unknown]];
      if (ts.isIdentifier(node) && !parameters.has(node.text)) {
        const key = `${owner}:${node.text}`;
        if (seen.has(key)) return [[unknown]];
        const next = new Set([...seen, key]);
        const local = modules.get(owner)?.bindings.get(node.text);
        if (local) return alternatives(local, owner, parameters, next);
        const imported = modules.get(owner)?.imports.get(node.text);
        if (imported) return alternatives(module(readFileSync(imported.file, "utf8"), imported.file).bindings.get(imported.name), imported.file, parameters, next);
      }
      if (ts.isConditionalExpression(node)) return [...alternatives(node.whenTrue, owner, parameters, seen), ...alternatives(node.whenFalse, owner, parameters, seen)];
      if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isSpreadElement(node)) return alternatives(node.expression, owner, parameters, seen);
      if (ts.isArrayLiteralExpression(node)) {
        /** @type {string[][]} */
        let variants = [[]];
        for (const item of node.elements) variants = variants.flatMap((prefix) => alternatives(item, owner, parameters, seen).map((suffix) => [...prefix, ...suffix]));
        return variants;
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return alternatives(node.left, owner, parameters, seen)
        .flatMap((left) => alternatives(node.right, owner, parameters, seen).map((right) => [left.join("") + right.join("")]));
      return [values(node, owner, seen, parameters)];
    }
    /** Bind ordinary local wrapper parameters from their actual call sites.
     * @param {import('typescript').CallExpression} command */
    function commandVariants(command) {
      /** @type {Map<string, string[]>[]} */
      const contexts = [new Map()];
      let parent = command.parent;
      while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
      if (parent && ts.isFunctionDeclaration(parent) && parent.name) {
        const wrapper = parent;
        /** @param {import('typescript').Node} node */
        function calls(node) {
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === wrapper.name?.text) {
            let variants = [new Map()];
            for (const [index, parameter] of wrapper.parameters.entries()) if (ts.isIdentifier(parameter.name)) {
              const name = parameter.name.text;
              variants = variants.flatMap((parameters) => alternatives(node.arguments[index], file, new Map()).map((value) => new Map([...parameters, [name, value]])));
            }
            contexts.push(...variants);
          }
          ts.forEachChild(node, calls);
        }
        calls(data.tree);
      }
      return contexts.flatMap((parameters) => alternatives(command.arguments[0], file, parameters)
        .flatMap((prefix) => command.arguments[1] ? alternatives(command.arguments[1], file, parameters).map((suffix) => [...prefix, ...suffix]) : [prefix]));
    }
    /** @param {import('typescript').Node} node */
    function visit(node) {
      if (ts.isPropertyAssignment(node) && node.name.getText().replaceAll(/["']/gu, "") === "scripts" && ts.isObjectLiteralExpression(node.initializer)) {
        const directory = join(dirname(file), `.generated-command-manifest-${node.pos}`);
        /** @type {Record<string, string>} */
        const scripts = {};
        for (const property of node.initializer.properties) {
          if (!ts.isPropertyAssignment(property) || !ts.isStringLiteralLike(property.initializer)) fail("generated scripts require literal reviewable commands", origin);
          const field = /** @type {import('typescript').PropertyAssignment & {initializer: import('typescript').StringLiteral}} */ (property);
          scripts[field.name.getText().replaceAll(/["']/gu, "")] = field.initializer.text;
        }
        manifests.set(directory, { scripts });
        for (const name of Object.keys(scripts)) script(directory, name, `${origin} -> ${relative(root, file)} generated scripts`);
        return;
      }
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const specifier = node.moduleSpecifier.text;
          if (/^(?:cloudflare|wrangler|cf)(?:\/|$)/u.test(specifier)) fail(`Cloudflare SDK import ${specifier}`, origin);
          if (specifier.startsWith(".")) {
            const imported = sourcePath(resolve(dirname(file), specifier));
            if (imported) source(imported, cwd, origin);
          }
        }
      }
      if (ts.isStringLiteralLike(node)) {
        assertAllowedPath(node.text, origin);
        if (/api\.cloudflare\.com/iu.test(node.text)) fail("direct Cloudflare API access", origin);
        // CLI dispatch tables and child-process paths are often URL/join data,
        // not ESM imports. Follow those literal local entries as well.
        if (/^(?:\.{1,2}\/|scripts\/|server\/|bin\/|plugins\/)[^\n"']+\.[cm]?[jt]sx?$/u.test(node.text)) {
          const target = sourcePath(resolve(node.text.startsWith(".") ? dirname(file) : root, node.text));
          if (target) source(target, cwd, origin);
        }
      }
      if (ts.isCallExpression(node)) {
        if (requireNames.has(node.expression.getText()) || ts.isCallExpression(node.expression) && createRequireNames.has(node.expression.expression.getText())) {
          for (const specifier of values(node.arguments[0], file)) {
            if (/^(?:cloudflare|wrangler|cf)(?:\/|$)/u.test(specifier)) fail(`Cloudflare SDK require ${specifier}`, origin);
            if (specifier.startsWith(".")) {
              const imported = sourcePath(resolve(dirname(file), specifier));
              if (imported) source(imported, cwd, origin);
            }
          }
        }
        for (const argument of node.arguments) if (ts.isObjectLiteralExpression(argument)) {
          const properties = new Map(argument.properties.filter(ts.isPropertyAssignment).map((property) => [property.name.getText(), property.initializer]));
          if (properties.has("command") && properties.has("args")) {
            const command = values(properties.get("command"), file);
            if (command.length === 1 && command[0] !== unknown) invocation([...command, ...values(properties.get("args"), file)], cwd, origin, true);
          }
        }
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteralLike(node.arguments[0])) {
          if (/^(?:cloudflare|wrangler|cf)(?:\/|$)/u.test(node.arguments[0].text)) fail(`Cloudflare SDK import ${node.arguments[0].text}`, origin);
          const imported = sourcePath(resolve(dirname(file), node.arguments[0].text));
          if (imported) source(imported, cwd, origin);
        }
        const name = node.expression.getText().split(".").at(-1) ?? "";
        const processCall = callableNames.has(name) && (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression) && processNamespaces.has(node.expression.expression.getText()));
        const commandLike = processCall || ts.isArrayLiteralExpression(node.arguments[1] ?? data.tree);
        if (processCall && nativeNames.has(name) && values(node.arguments[0], file).every((value) => value === unknown)) {
          // Generic process forwarding is checked at its call sites. Reading
          // the executable from env/computed expressions is not a forwarding
          // declaration and cannot bypass review by resolving to "unknown".
          let parent = node.parent;
          while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
          const argument = node.arguments[0];
          const parameters = parent && ts.isFunctionDeclaration(parent) ? parent.parameters.map((parameter) => parameter.name.getText()).join(" ") : "";
          if (!argument || !ts.isIdentifier(argument) || !parameters.split(/[^A-Za-z0-9_$]+/u).includes(argument.text)) fail("opaque subprocess executable needs explicit review", `${origin} -> ${relative(root, file)}`);
        }
        if (commandLike) for (const words of commandVariants(node)) {
          const command = words[0];
          if (!command || command === unknown) continue;
          if (/^(?:corepack|pnpm|npm|npx|wrangler|cf|cloudflare|node|bash|sh|zsh|tar|git)$/u.test(basename(command).replace(/\.cmd$/u, ""))) {
            // Pure forwarding sites are evaluated with their caller's literal
            // arguments. A Cloudflare executable never gets this exemption.
            if (["corepack", "pnpm", "npm"].includes(command) && words.includes(unknown) && words.findIndex((word) => word === unknown) <= (command === "corepack" ? 2 : 1)) continue;
            invocation(words, cwd, `${origin} -> ${relative(root, file)}:${data.tree.getLineAndCharacterOfPosition(node.pos).line + 1}`, true);
          } else if (processCall) {
            if (/\s/u.test(command)) shell(command, cwd, origin);
            else invocation(words, cwd, origin, true);
          }
        }
        // Any Wrangler or cf expression outside a statically readable command
        // array fails closed, including calls through renamed wrapper functions.
        const all = node.arguments.flatMap((item) => values(item, file));
        if (all.some((value) => /api\.cloudflare\.com/iu.test(value))) fail("direct Cloudflare API access", origin);
        if (all.some((value) => /(?:^|\/)(?:wrangler|cf|cloudflare)(?:\.cmd)?$/u.test(value)) && !commandLike) invocation(all, cwd, origin, true);
      }
      ts.forEachChild(node, visit);
    }
    visit(data.tree);
  }
  /** The installed tool is this repository's own source wherever it runs: a proof inside a copied fixture that runs
   * it does not turn the tool into fixture files, so its own dynamic entries keep the repository's rules.
   * @param {string} file @param {string} origin */
  function toolOrigin(file, origin) {
    return [...installedFixtures.keys()].some((installer) => origin.includes(installer)) ? `zudo-composer tool source ${relative(root, file)}, run from an installed-host proof` : origin;
  }
  /** Resolve a Node entry started inside a copied fixture: relative to its
   * root, else the one fixture file with that relative path (a proof may set
   * its own cwd). The consumer prefix of a computed path stays dynamic.
   * @param {string} fixtureRoot @param {string} candidate @param {string} origin @returns {string} */
  function installedFixtureEntry(fixtureRoot, candidate, origin) {
    const relativeEntry = candidate.replace(new RegExp(`^${unknown}/`, "u"), "");
    if (relativeEntry.includes(unknown) || relativeEntry.startsWith("/") || relativeEntry.split("/").includes("..")) fail(`opaque installed-fixture Node entry ${candidate}`, origin);
    const direct = sourcePath(resolve(fixtureRoot, relativeEntry));
    if (direct) return direct;
    const matches = globSync(`**/${relativeEntry}`, {
      cwd: fixtureRoot, exclude: (path) => path.split(/[/\\]/u).includes("node_modules"),
    });
    if (matches.length !== 1) fail(`installed-fixture Node entry ${candidate} matches ${matches.length} fixture files`, origin);
    return resolve(fixtureRoot, /** @type {string} */ (matches[0]));
  }
  /** @param {string} file @param {string} cwd @param {string} origin */
  function source(file, cwd, origin) {
    assertAllowedPath(file, origin);
    // The installed tool's own entry (its bin or CLI, run by a proof) keeps the repository's rules. Every other file
    // reached from an installed-fixture origin keeps that origin, so its dynamic entries still resolve in the fixture.
    const fixture = [...installedFixtures].find(([installer]) => origin.includes(installer))?.[1];
    if (fixture && !file.startsWith(resolve(root, fixture) + sep) && isToolEntry(file)) { origin = toolOrigin(file, origin); cwd = root; }
    const key = `${file}:${cwd}`;
    if (file === self || visitedSources.has(key)) return;
    visitedSources.add(key);
    const text = readFileSync(file, "utf8");
    if (/\.(?:sh|bash|zsh)$/u.test(file)) shell(text, cwd, `${origin} -> ${file}`);
    else javascript(text, file, cwd, origin);
  }
  /** @param {string} file */
  function workflow(file) {
    assertAllowedPath(file, file);
    if (visitedWorkflows.has(file)) return;
    visitedWorkflows.add(file);
    const document = object(parse(readFileSync(file, "utf8"), { uniqueKeys: true }));
    const runtime = object(document.runs).using;
    if (runtime !== undefined && runtime !== "composite" && !/^node\d+$/u.test(runtime)) fail(`unreviewed local action runtime ${runtime}`, file);
    /** @param {unknown} value @param {string} cwd */
    function walk(value, cwd) {
      if (Array.isArray(value)) { for (const item of value) walk(item, cwd); return; }
      if (!value || typeof value !== "object") return;
      const mapping = object(value);
      if (typeof mapping.shell === "string" && !["bash", "sh"].includes(mapping.shell)) fail(`unreviewed workflow shell ${mapping.shell}`, file);
      const defaultDirectory = object(object(mapping.defaults).run)["working-directory"];
      if (typeof defaultDirectory === "string") cwd = resolve(root, defaultDirectory);
      if (typeof mapping["working-directory"] === "string") cwd = resolve(root, mapping["working-directory"]);
      if (typeof mapping.run === "string") shell(mapping.run, cwd, relative(root, file));
      if (typeof mapping.uses === "string") {
        if (/cloudflare|wrangler/iu.test(mapping.uses)) fail(`Cloudflare action ${mapping.uses}`, file);
        if (mapping.uses.startsWith("./")) {
          const target = resolve(root, mapping.uses);
          if (/\.ya?ml$/u.test(target)) workflow(target);
          else {
            const action = ["action.yml", "action.yaml"].map((name) => join(target, name)).find(existsSync);
            if (!action) fail(`unresolved local action ${mapping.uses}`, file);
            workflow(/** @type {string} */ (action));
          }
        } else if (!REVIEWED_EXACT_ACTIONS.has(mapping.uses) && !/^actions\/(?:checkout|upload-artifact)@[a-f0-9]{40}$/u.test(mapping.uses)) fail(`unreviewed external action ${mapping.uses}`, file);
      }
      // All three Node-action lifecycle entries execute on the runner.
      for (const stage of ["pre", "main", "post"]) if (typeof mapping[stage] === "string") source(resolve(dirname(file), mapping[stage]), cwd, file);
      for (const [key, item] of Object.entries(mapping)) if (!["run", "uses", "pre", "main", "post"].includes(key)) walk(item, cwd);
    }
    walk(document, root);
  }

  for (const name of entries) script(root, name, "local installed-host validation");
  for (const [directory, manifest] of manifests) if (directory !== root && !lifecycleOnlyManifests.has(directory)) {
    for (const name of Object.keys(object(manifest.scripts))) script(directory, name, "discovered host commands");
  }
  const workflows = join(root, ".github/workflows");
  if (existsSync(workflows)) for (const file of readdirSync(workflows)) {
    if (/\.ya?ml$/u.test(file) && file !== "hosted-demo-deploy.yml") workflow(join(workflows, file));
  }
  return { scripts: visitedScripts.size, sources: visitedSources.size, workflows: visitedWorkflows.size, commands: commands.size };
}

const DELIVERY_WORKFLOW_RUN_IF = [
  "(github.event_name == 'workflow_dispatch' ||",
  "(github.event_name == 'workflow_run' &&",
  "github.event.workflow_run.event == 'push' &&",
  "github.event.workflow_run.head_branch == 'main' &&",
  "github.event.workflow_run.head_repository.full_name == github.repository &&",
  "github.event.workflow_run.conclusion == 'success'))",
].join(" ");

/**
 * Prove that the hosted-demo production workflow matches the delivery switch in
 * scripts/hosted-demo/delivery-state.mjs.
 *
 * Both states: the guard runs from a trusted `main` checkout before any
 * Cloudflare-secret step, and each target deploys one run at a time.
 * - "stopped": the only trigger is workflow_dispatch, and the guard and
 *   deploy.mjs refuse a fully valid event before any lookup, credential use or
 *   cf call.
 * - "enabled": the triggers are a completed main CI workflow_run plus
 *   workflow_dispatch, the job condition admits only a successful same-repository
 *   push run, the guard refuses every untrusted event (other events, PR or fork
 *   runs, failed runs, a stale main head) while accepting a trusted one, and
 *   deploy.mjs refuses to start without Cloudflare credentials.
 *
 * @param {{ root?: string }} [options]
 */
export async function checkProductionDelivery({ root = resolve(import.meta.dirname, "..") } = {}) {
  /** @type {(message: string) => never} */
  const fail = (message) => { throw new Error(`Production-delivery assertion: ${message}`); };
  const stateModule = await import(pathToFileURL(join(root, "scripts/hosted-demo/delivery-state.mjs")).href);
  const state = stateModule.PRODUCTION_DELIVERY_STATE;
  if (state !== "stopped" && state !== "enabled") fail(`delivery-state.mjs is ${JSON.stringify(state)}, not "stopped" or "enabled"`);

  const workflowFile = join(root, ".github/workflows/hosted-demo-deploy.yml");
  const document = object(parse(readFileSync(workflowFile, "utf8"), { uniqueKeys: true }));
  const triggers = document.on;
  const triggerNames = typeof triggers === "string" ? [triggers] : Array.isArray(triggers) ? triggers.map(String) : Object.keys(object(triggers));
  const jobs = Object.entries(object(document.jobs));
  if (jobs.length !== 1) fail("hosted-demo-deploy.yml must contain exactly one job");
  const job = object(jobs[0][1]);
  const condition = String(job.if ?? "").replace(/\s+/gu, " ").trim();
  if (state === "stopped") {
    if (triggerNames.length !== 1 || triggerNames[0] !== "workflow_dispatch") fail(`while stopped, hosted-demo-deploy.yml must be triggered only by workflow_dispatch, found ${JSON.stringify(triggerNames)}`);
    if (condition !== "github.event_name == 'workflow_dispatch'") fail("while stopped, the deploy job must be reachable only from workflow_dispatch");
  } else {
    if (JSON.stringify(triggerNames) !== JSON.stringify(["workflow_run", "workflow_dispatch"])) fail(`while enabled, hosted-demo-deploy.yml must be triggered by workflow_run and workflow_dispatch, found ${JSON.stringify(triggerNames)}`);
    const run = object(object(triggers).workflow_run);
    const list = (/** @type {unknown} */ value) => JSON.stringify(Array.isArray(value) ? value : [value]);
    if (list(run.workflows) !== '["CI"]' || list(run.types) !== '["completed"]' || list(run.branches) !== '["main"]') fail("while enabled, workflow_run must follow only completed CI runs on main");
    if (condition !== DELIVERY_WORKFLOW_RUN_IF) fail("while enabled, the deploy job condition must admit only workflow_dispatch or a successful same-repository main push CI run");
  }
  const concurrency = object(job.concurrency);
  if (concurrency.group !== "hosted-demo-production-${{ matrix.target }}" || concurrency["cancel-in-progress"] !== false) fail("each target must deploy one run at a time without cancelling a rollout in progress");
  const steps = Array.isArray(job.steps) ? job.steps.map(object) : [];
  const guardIndex = steps.findIndex((step) => typeof step.run === "string" && /\bscripts\/hosted-demo\/workflow-guard\.mjs\b/u.test(step.run));
  if (guardIndex < 0) fail("deploy job has no workflow-guard step");
  if (steps[guardIndex]["working-directory"] !== "trusted-main") fail("workflow-guard must run from the trusted-main checkout");
  const trustedCheckout = steps.slice(0, guardIndex).find((step) => object(step.with).path === "trusted-main");
  if (!trustedCheckout || object(trustedCheckout.with).ref !== "main") fail("trusted-main must be checked out from ref main before the guard");
  const firstSecretStep = steps.findIndex((step) => /secrets\.CLOUDFLARE/u.test(JSON.stringify(step)));
  if (firstSecretStep >= 0 && firstSecretStep < guardIndex) fail("a Cloudflare-secret step precedes the guard");
  const verifyIndex = steps.findIndex((step) => typeof step.run === "string" && /\bhosted-demo:verify\b/u.test(step.run));
  const deployIndex = steps.findIndex((step) => typeof step.run === "string" && /\bhosted-demo:deploy\b/u.test(step.run));
  if (verifyIndex < 0 || deployIndex < 0 || !(guardIndex < verifyIndex && verifyIndex < deployIndex)) fail("the deploy step must follow the guard and the artifact verification");
  // The release tree needs its own path: a checkout at the workspace root
  // deletes trusted-main/, and the trusted setup action's post step then fails
  // a rollout that succeeded.
  const releaseCheckouts = steps.slice(guardIndex + 1).filter((step) => typeof step.uses === "string" && step.uses.startsWith("actions/checkout@"));
  const releasePath = releaseCheckouts.length === 1 ? object(releaseCheckouts[0].with).path : undefined;
  if (typeof releasePath !== "string" || !/^[A-Za-z0-9_-]+$/u.test(releasePath) || releasePath === "trusted-main") fail("the release tree must be one checkout after the guard into its own directory, never the workspace root or trusted-main");
  if (steps[verifyIndex]["working-directory"] !== releasePath || steps[deployIndex]["working-directory"] !== releasePath) fail(`artifact verification and deployment must run in the ${releasePath} checkout`);

  const sha = "a".repeat(40);
  const repository = "Takazudo/zudo-composer";
  const trustedRun = { GITHUB_EVENT_NAME: "workflow_run", HOSTED_DEMO_WORKFLOW_EVENT: "push", HOSTED_DEMO_HEAD_BRANCH: "main", HOSTED_DEMO_HEAD_REPOSITORY: repository, HOSTED_DEMO_CONCLUSION: "success", HOSTED_DEMO_HEAD_SHA: sha, HOSTED_DEMO_RUN_ID: "1" };
  const trustedDispatch = { GITHUB_EVENT_NAME: "workflow_dispatch", HOSTED_DEMO_DISPATCH_SHA: sha, HOSTED_DEMO_DISPATCH_RUN_ID: "1" };
  const { guardWorkflow } = await import(pathToFileURL(join(root, "scripts/hosted-demo/workflow-guard.mjs")).href);
  /** @param {Record<string, unknown>} [overrides] */
  const apiRun = (overrides = {}) => ({ id: 1, name: "CI", event: "push", head_branch: "main", repository: { full_name: repository }, conclusion: "success", head_sha: sha, ...overrides });
  /**
   * @param {Record<string, string>} fields
   * @param {{ run?: Record<string, unknown>, mainSha?: string }} [mocks]
   */
  const guard = async (fields, mocks = {}) => {
    const reached = { github: false, git: false };
    const fetchImpl = async () => { reached.github = true; return new globalThis.Response(JSON.stringify(mocks.run ?? apiRun()), { status: 200 }); };
    const runCommand = async () => { reached.git = true; return { stdout: `${mocks.mainSha ?? sha}\trefs/heads/main\n` }; };
    const error = await guardWorkflow({ GITHUB_REPOSITORY: repository, GITHUB_TOKEN: "token", ...fields }, { fetchImpl, runCommand }).then(() => undefined, (/** @type {unknown} */ caught) => caught);
    return { error, reached };
  };

  if (state === "stopped") {
    const events = { workflow_run: trustedRun, workflow_dispatch: trustedDispatch };
    for (const [name, fields] of Object.entries(events)) {
      const { error, reached } = await guard(fields);
      if (reached.github || reached.git) fail(`workflow-guard reached GitHub or git for a ${name} event`);
      if (!(error instanceof Error) || error.message !== stateModule.PRODUCTION_DELIVERY_STOPPED_MESSAGE) fail(`workflow-guard accepted or misreported a ${name} event`);
    }
  } else {
    for (const [name, fields] of Object.entries({ workflow_run: trustedRun, workflow_dispatch: trustedDispatch })) {
      const { error } = await guard(fields);
      if (error) fail(`workflow-guard refused a trusted ${name} event: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** @type {Record<string, { fields: Record<string, string>, run?: Record<string, unknown>, mainSha?: string, offline?: boolean }>} */
  const untrusted = {
    "pull_request event": { fields: { ...trustedRun, GITHUB_EVENT_NAME: "pull_request" }, offline: true },
    "push event": { fields: { ...trustedRun, GITHUB_EVENT_NAME: "push" }, offline: true },
    "pull-request CI run": { fields: { ...trustedRun, HOSTED_DEMO_WORKFLOW_EVENT: "pull_request" }, offline: true },
    "fork CI run": { fields: { ...trustedRun, HOSTED_DEMO_HEAD_REPOSITORY: "someone/zudo-composer" }, offline: true },
    "CI run on another branch": { fields: { ...trustedRun, HOSTED_DEMO_HEAD_BRANCH: "feature" }, offline: true },
    "failed CI run": { fields: { ...trustedRun, HOSTED_DEMO_CONCLUSION: "failure" }, offline: true },
    "dispatch without a full SHA": { fields: { ...trustedDispatch, HOSTED_DEMO_DISPATCH_SHA: "abc123" }, offline: true },
    "dispatch of a pull-request run": { fields: trustedDispatch, run: apiRun({ event: "pull_request" }) },
    "dispatch of a failed run": { fields: trustedDispatch, run: apiRun({ conclusion: "failure" }) },
    "dispatch of another workflow": { fields: trustedDispatch, run: apiRun({ name: "Publish" }) },
    "stale main head": { fields: trustedRun, mainSha: "b".repeat(40) },
  };
  for (const [name, { fields, run, mainSha, offline }] of Object.entries(untrusted)) {
    const { error, reached } = await guard(fields, { run, mainSha });
    if (!(error instanceof Error)) fail(`workflow-guard accepted a ${name}`);
    if (state === "enabled" && offline && (reached.github || reached.git)) fail(`workflow-guard reached GitHub or git before refusing a ${name}`);
  }

  // No credentials or PATH: deploy.mjs must refuse before any cf call.
  const expected = state === "stopped" ? stateModule.PRODUCTION_DELIVERY_STOPPED_MESSAGE : "Missing Cloudflare deployment credentials";
  let output = "";
  try {
    execFileSync(process.execPath, [join(root, "scripts/hosted-demo/deploy.mjs"), "--target", "doc"], { cwd: root, env: { HOSTED_DEMO_TARGET: "doc" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 });
    fail("deploy.mjs exited successfully without credentials");
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Production-delivery assertion")) throw error;
    const failure = /** @type {{ stderr?: string, stdout?: string }} */ (error);
    output = `${failure.stdout ?? ""}${failure.stderr ?? ""}`;
  }
  if (!output.includes(expected)) fail(`deploy.mjs did not refuse with "${expected}" before deployment`);
  return { state, triggers: triggerNames, refusedEvents: Object.keys(untrusted) };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 2) throw new Error("Usage: check-no-deploy.mjs");
  console.log(`No-deploy assertion passed: ${JSON.stringify(checkNoDeploy())}`);
  console.log(`Production delivery assertion passed: ${JSON.stringify(await checkProductionDelivery())}`);
}
