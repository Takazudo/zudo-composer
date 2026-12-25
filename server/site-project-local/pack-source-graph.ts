import { existsSync, realpathSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { BuildEnvironment, createIdResolver, parseAst, resolveConfig, transformWithOxc } from "vite";
import { resolveComposerModules, zudoReactOxc } from "../../plugins/module-resolution.mjs";
import { tailwindResolverAliases } from "../../plugins/tailwind-plugin.mjs";
import { fileValue } from "./file-values";
import { ResolutionPaths } from "./resolution-paths";

export interface PackSourceDependency {
  readonly name: string;
  readonly version: string;
}

export interface PackSourceGraph {
  /** Host-root-relative POSIX paths, sorted by code point, deduped, in-host only (no node_modules). */
  readonly files: readonly string[];
  /** Sorted by name (code point), deduped. */
  readonly dependencies: readonly PackSourceDependency[];
  /** Editing-only full executed graph, including installed dependency bytes. */
  readonly attestedFiles?: readonly string[];
  /**
   * Editing-only real paths of installed packages with a load the walk cannot prove. Their attestation is
   * complete only while `enforceComputedLoadBoundary` confines what those packages load to `attestedFiles`.
   */
  readonly confinedPackages?: readonly string[];
  /** Editing-only: a module outside `node_modules` can read files that no import names, so what it evaluates to may change without the graph. */
  readonly readsOtherFiles?: boolean;
}

export interface CollectPackSourceGraphOptions {
  readonly hostRoot: string;
  readonly attestExternalFiles?: boolean;
  /** Absolute path of the pack entry module. */
  readonly entryPath: string;
  /** Every component `source.module` specifier, resolved from the host root. */
  readonly sourceModules: readonly string[];
  /** Further absolute root files, e.g. the host `styles` entry. */
  readonly extraRoots?: readonly string[];
}

const SCRIPT_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
/** Every other Node built-in may lead to a file, a process or the network. */
const PURE_BUILTINS = new Set(["assert", "buffer", "crypto", "events", "path", "process", "querystring", "string_decoder", "url", "util"]);
const ATTEST_ONLY_QUERIES = new Set(["raw", "url"]);
const FOLLOW_QUERIES = new Set(["inline"]);

type Node = { type: string; [key: string]: unknown };
type PackageManifest = { name?: unknown; version?: unknown; dependencies?: unknown; optionalDependencies?: unknown; peerDependencies?: unknown };
type Resolver = (specifier: string, importer: string | undefined) => Promise<string | undefined>;

const realpath = realpathSync.native;
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

class PackSourceGraphError extends Error {}

function fail(message: string): never {
  throw new PackSourceGraphError(`Pack source graph: ${message}`);
}

interface RememberedGraph { readonly paths: ResolutionPaths; readonly graph: PackSourceGraph }

// Process-wide, so every evaluated copy of this module shares one memory.
const memoryKey = Symbol.for("zudo-composer.pack-source-graphs.v1");
const processState = globalThis as typeof globalThis & { [key: symbol]: Map<string, RememberedGraph> | undefined };
const MAX_REMEMBERED = 64;

/**
 * Every module a host-self pack loads. The graph is remembered until one of the
 * paths that decided it changes: a file it parsed, a manifest, or a directory
 * where a specifier was looked up. Asking again then costs one `stat` for each.
 */
export async function collectPackSourceGraph(options: CollectPackSourceGraphOptions): Promise<PackSourceGraph> {
  const hostRoot = realpath(resolve(options.hostRoot));
  const memory = processState[memoryKey] ??= new Map<string, RememberedGraph>();
  const key = JSON.stringify([hostRoot, resolve(options.entryPath), options.sourceModules, options.extraRoots ?? [], options.attestExternalFiles === true, process.env.NODE_ENV ?? null]);
  const known = memory.get(key);
  if (known?.paths.unchanged()) return known.graph;
  const paths = new ResolutionPaths(hostRoot);
  const graph = await walkPackSources(options, hostRoot, paths);
  memory.delete(key);
  if (paths.unchanged()) {
    memory.set(key, { paths, graph });
    if (memory.size > MAX_REMEMBERED) memory.delete(memory.keys().next().value!);
  }
  return graph;
}

/**
 * Walk the modules, resolving through the same Vite resolver options
 * `createModuleEvaluator` uses. Anything the walk cannot prove statically
 * (computed dynamic imports, globs, computed asset URLs, a path leaving the
 * host root) is refused rather than silently left out. `paths` receives every
 * path whose change could alter the result.
 */
async function walkPackSources(options: CollectPackSourceGraphOptions, hostRoot: string, paths: ResolutionPaths): Promise<PackSourceGraph> {
  // preserveSymlinks keeps an installed dependency on its `node_modules/<name>`
  // link path, so a workspace-linked package is still recognised as installed.
  // The Tailwind aliases resolve `tailwindcss/*` from the tool root, exactly as
  // the site build and dev server do: an isolated host install has no
  // `tailwindcss` of its own.
  const composerModules = resolveComposerModules();
  // resolveConfig("serve") assigns NODE_ENV="development" when it is unset,
  // which would make a later build in this process ship dev-mode JSX. Hold a
  // definite value across the call and restore the caller's, as
  // createModuleEvaluator does.
  const nodeEnv = process.env.NODE_ENV;
  if (!nodeEnv) process.env.NODE_ENV = "production";
  let config: Awaited<ReturnType<typeof resolveConfig>>;
  try {
    config = await resolveConfig(
      {
        configFile: false,
        root: hostRoot,
        logLevel: "silent",
        resolve: { ...composerModules, alias: [...composerModules.alias, ...tailwindResolverAliases()], preserveSymlinks: true },
      },
      "serve",
    );
  } finally {
    if (!nodeEnv && process.env.NODE_ENV === "production") delete process.env.NODE_ENV;
  }
  const environment = new BuildEnvironment("ssr", config);
  const scriptResolver = createIdResolver(config);
  // Mirrors Vite's CSS `@import` resolver.
  const cssResolver = createIdResolver(config, {
    extensions: [".css"],
    mainFields: ["style"],
    conditions: ["style"],
    preferRelative: true,
    tryIndex: false,
  });
  const resolveScript: Resolver = (specifier, importer) => scriptResolver(environment, specifier, importer);
  const resolveCss: Resolver = (specifier, importer) => cssResolver(environment, specifier, importer);

  const files = new Set<string>();
  const attestedFiles = new Set<string>();
  const dependencies = new Map<string, PackSourceDependency>();
  const followed = new Set<string>();
  const widened = new Set<string>();
  // Real directories of every package whose whole contents are attested.
  const widenedReal = new Set<string>();
  const confined = new Set<string>();
  const manifests = new Map<string, PackageManifest>();
  const queue: string[] = [];
  let readsOtherFiles = false;

  function followFile(real: string): void {
    if (followed.has(real)) return;
    followed.add(real);
    queue.push(real);
  }

  async function admit(resolvedId: string, from: string, follow: boolean): Promise<void> {
    if (resolvedId.startsWith("\0") || !isAbsolute(resolvedId)) fail(`"${from}" resolved to non-file module "${resolvedId}".`);
    const path = resolve(resolvedId);
    const segments = path.split(sep);
    const modulesIndex = segments.lastIndexOf("node_modules");
    if (modulesIndex !== -1) await admitDependency(segments, modulesIndex, from);
    paths.add(path);
    let real: string;
    try {
      real = realpath(path);
    } catch (error) {
      fail(`"${from}" resolved to "${path}", which cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    paths.add(real);
    if (modulesIndex !== -1 && !options.attestExternalFiles) return;
    if (options.attestExternalFiles) {
      attestedFiles.add(real);
      if (follow) followFile(real);
      return;
    }
    const inHost = relative(hostRoot, real);
    if (inHost === "" || inHost.startsWith(`..${sep}`) || inHost === ".." || isAbsolute(inHost)) {
      fail(`"${from}" resolves to "${real}", outside the host root ${hostRoot}.`);
    }
    files.add(inHost.split(sep).join("/"));
    if (follow) followFile(real);
  }

  async function packageManifest(packageDir: string): Promise<PackageManifest> {
    const known = manifests.get(packageDir);
    if (known !== undefined) return known;
    await paths.addManifest(packageDir);
    const manifest = await fileValue(realpath(join(packageDir, "package.json")), "package-manifest", (bytes) => JSON.parse(bytes.toString("utf8")) as PackageManifest);
    manifests.set(packageDir, manifest);
    return manifest;
  }

  async function admitDependency(segments: string[], modulesIndex: number, from: string): Promise<void> {
    const first = segments[modulesIndex + 1];
    const nameSegments = first?.startsWith("@") ? segments.slice(modulesIndex + 1, modulesIndex + 3) : segments.slice(modulesIndex + 1, modulesIndex + 2);
    const packageDir = segments.slice(0, modulesIndex + 1 + nameSegments.length).join(sep);
    let manifest: PackageManifest;
    try {
      manifest = await packageManifest(packageDir);
    } catch (error) {
      fail(`"${from}" resolves into ${packageDir}, whose package.json cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
      fail(`${join(packageDir, "package.json")} (reached from "${from}") must declare a string name and version.`);
    }
    dependencies.set(`${manifest.name}\0${manifest.version}`, { name: manifest.name, version: manifest.version });
  }

  async function admitSpecifier(specifier: string, importer: string, resolver: Resolver, guarded = false): Promise<void> {
    if (isBuiltin(specifier)) {
      readsOtherFiles ||= !importer.split(sep).includes("node_modules") && !PURE_BUILTINS.has(specifier.replace(/^node:/, "").split("/")[0]!);
      return;
    }
    const from = `${specifier}" in "${relative(hostRoot, importer).split(sep).join("/")}`;
    const [bare, query] = splitQuery(specifier);
    let follow = true;
    if (query !== undefined) {
      if (ATTEST_ONLY_QUERIES.has(query)) follow = false;
      else if (!FOLLOW_QUERIES.has(query)) fail(`"${from}" uses the unsupported import query "?${query}".`);
    }
    await paths.addSpecifier(bare, dirname(importer), resolver === resolveCss);
    const resolvedId = await resolver(bare, importer);
    if (resolvedId === undefined) {
      // A widened installed package may probe an optional bare dependency in a
      // try block (debug's `supports-color`). Unresolvable, it loads no file,
      // so nothing escapes attestation; host source still fails closed.
      if (guarded && !specifier.startsWith(".") && !isAbsolute(specifier) && [...widenedReal].some(directory => importer.startsWith(directory + sep))) return;
      fail(`"${from}" does not resolve.`);
    }
    await admit(splitQuery(resolvedId)[0], from, follow);
  }

  async function admitRoot(path: string, from: string): Promise<void> {
    if (!options.attestExternalFiles && path.split(sep).includes("node_modules")) fail(`${from} (${path}) is an installed package, not host-owned source.`);
    await admit(path, from, true);
  }

  await admitRoot(resolve(options.entryPath), "the pack entry");
  for (const extra of options.extraRoots ?? []) await admitRoot(resolve(extra), `root "${extra}"`);
  for (const specifier of options.sourceModules) {
    await paths.addSpecifier(specifier, hostRoot);
    const resolvedId = await resolveScript(specifier, undefined);
    if (resolvedId === undefined) fail(`source.module "${specifier}" does not resolve from ${hostRoot}.`);
    await admitRoot(splitQuery(resolvedId)[0], `source.module "${specifier}"`);
  }

  // An installed file whose loads cannot be proven statically (a computed
  // `import()` in a WASM loader, say) could reach any file at all, so a
  // declaration is no confinement. The editing attestation widens to its own
  // package and the packages it declares: every byte is attested, every module
  // in it is followed like a statically reached one, and an undeclared or
  // missing dependency refuses the graph. The package is then recorded as
  // confined, and `enforceComputedLoadBoundary` refuses at load time anything
  // it resolves outside the attested files. Host-owned source still fails closed.
  async function widenToPackage(file: string, reason: string): Promise<void> {
    const segments = file.split(sep);
    const modulesIndex = segments.lastIndexOf("node_modules");
    const inHost = relative(hostRoot, file);
    const hostOwned = !inHost.startsWith(`..${sep}`) && !isAbsolute(inHost) && !inHost.split(sep).includes("node_modules");
    if (!options.attestExternalFiles || modulesIndex === -1 || hostOwned) fail(reason);
    const scoped = segments[modulesIndex + 1]?.startsWith("@") ?? false;
    const packageDir = segments.slice(0, modulesIndex + (scoped ? 3 : 2)).join(sep);
    confined.add(realpath(packageDir));
    await widenPackageDir(packageDir, reason);
  }

  async function widenPackageDir(packageDir: string, reason: string): Promise<void> {
    if (widened.has(packageDir)) return;
    widened.add(packageDir);
    widenedReal.add(realpath(packageDir));
    const segments = packageDir.split(sep);
    await admitDependency(segments, segments.lastIndexOf("node_modules"), reason);
    const walk = async (directory: string): Promise<void> => {
      paths.add(directory);
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.name === "node_modules") continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile()) {
          const real = realpath(path);
          attestedFiles.add(real);
          const extension = extname(real);
          if ((SCRIPT_EXTENSIONS.has(extension) || extension === ".css") && !/\.d\.[cm]?ts$/.test(real)) followFile(real);
        }
        else fail(`${path} (in installed package ${packageDir}) is neither a regular file nor a directory; ${reason}`);
      }
    };
    await walk(packageDir);
    let manifest: PackageManifest;
    try {
      manifest = await packageManifest(packageDir);
    } catch (error) {
      fail(`${join(packageDir, "package.json")} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    const names = (value: unknown) => value !== null && typeof value === "object" ? Object.keys(value) : [];
    const optional = new Set([...names(manifest.optionalDependencies), ...names(manifest.peerDependencies)]);
    for (const name of [...new Set([...names(manifest.dependencies), ...optional])].sort(byCodePoint)) {
      // Node resolves a package's own dependencies from its real directory: in
      // an isolated pnpm store they sit beside the real path, not the link.
      await paths.addSpecifier(name, packageDir);
      await paths.addSpecifier(name, realpath(packageDir));
      const found = findInstalledPackage(packageDir, name) ?? findInstalledPackage(realpath(packageDir), name);
      if (found === undefined) {
        if (optional.has(name)) continue;
        fail(`${packageDir} declares "${name}", which is not installed where it can be reached; ${reason}`);
      }
      await widenPackageDir(found, `${reason} (via ${packageDir})`);
    }
  }

  while (queue.length > 0) {
    const file = queue.shift()!;
    paths.add(file);
    const extension = extname(file);
    if (SCRIPT_EXTENSIONS.has(extension)) {
      const where = relative(hostRoot, file).split(sep).join("/");
      const { specifiers, unprovable, unparsable } = await fileValue(file, "script-specifiers", (bytes) => scriptSpecifiers(file, bytes.toString("utf8")));
      if (unparsable !== undefined) fail(`${where} cannot be parsed: ${unparsable}`);
      if (unprovable !== undefined) await widenToPackage(file, `${where} ${unprovable}`);
      for (const specifier of specifiers) {
        await admitSpecifier(specifier.value, file, specifier.relativeToFile ? relativeFileResolver(file) : resolveScript, specifier.guarded === true);
      }
    } else if (extension === ".css") {
      const { imports, urls, plugins } = await fileValue(file, "css-specifiers", (bytes) => cssSpecifiers(bytes.toString("utf8")));
      for (const specifier of imports) await admitSpecifier(specifier, file, resolveCss);
      for (const specifier of urls) {
        // Vite leaves an unresolvable root-absolute url() (a publicDir file) untouched.
        await paths.addSpecifier(specifier, dirname(file), true);
        if (specifier.startsWith("/") && await resolveCss(specifier, file) === undefined) continue;
        await admitSpecifier(specifier, file, resolveCss);
      }
      for (const specifier of plugins) await admitSpecifier(specifier, file, resolveScript);
    }
  }

  return {
    files: [...files].sort(byCodePoint),
    ...(options.attestExternalFiles ? { attestedFiles: [...attestedFiles].sort(byCodePoint), confinedPackages: [...confined].sort(byCodePoint), readsOtherFiles } : {}),
    dependencies: [...dependencies.values()].sort((a, b) => byCodePoint(a.name, b.name) || byCodePoint(a.version, b.version)),
  };
}

/** Node's lookup: `<ancestor>/node_modules/<name>` from the package directory upward. */
function findInstalledPackage(packageDir: string, name: string): string | undefined {
  for (let directory = packageDir; ; directory = dirname(directory)) {
    if (basename(directory) !== "node_modules") {
      const candidate = join(directory, "node_modules", ...name.split("/"));
      if (existsSync(join(candidate, "package.json"))) return candidate;
    }
    if (dirname(directory) === directory) return undefined;
  }
}

function splitQuery(id: string): [string, string | undefined] {
  const index = id.search(/[?#]/);
  return index === -1 ? [id, undefined] : [id.slice(0, index), id.slice(index + 1) || undefined];
}

function relativeFileResolver(importer: string): Resolver {
  // `new URL("./x", import.meta.url)` is plain URL arithmetic, not module resolution.
  return async (specifier) => resolve(dirname(importer), specifier);
}

interface ScriptSpecifiers {
  readonly specifiers: readonly { readonly value: string; readonly relativeToFile: boolean; readonly guarded?: boolean }[];
  /** Why the file's loads cannot be proven, to follow the file's name in a message. */
  readonly unprovable?: string;
  readonly unparsable?: string;
}

async function scriptSpecifiers(file: string, source: string): Promise<ScriptSpecifiers> {
  const extension = extname(file);
  const code = extension === ".js" || extension === ".mjs" || extension === ".cjs"
    ? source
    : (await transformWithOxc(source, file, zudoReactOxc())).code;
  let program: Node;
  try {
    program = parseAst(code) as unknown as Node;
  } catch (error) {
    return { specifiers: [], unparsable: error instanceof Error ? error.message : String(error) };
  }
  const found: { value: string; relativeToFile: boolean; guarded?: boolean }[] = [];
  // The caller decides whether an unprovable load fails or widens the attestation.
  let unprovable: string | undefined;
  const refuse = (reason: string) => { unprovable ??= reason; };
  visit(program, (node, guarded) => {
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration": {
        const value = literalString(node.source);
        if (value !== undefined) found.push({ value, relativeToFile: false });
        break;
      }
      case "ImportExpression": {
        const value = literalString(node.source);
        if (value === undefined) { refuse("has a dynamic import() whose specifier is not a string literal."); break; }
        found.push({ value, relativeToFile: false, ...(guarded ? { guarded } : {}) });
        break;
      }
      case "CallExpression": {
        const callee = node.callee as Node;
        if (callee.type === "Identifier" && callee.name === "require") {
          const value = literalString((node.arguments as Node[])[0]);
          if (value === undefined) { refuse("has a require() whose specifier is not a string literal."); break; }
          found.push({ value, relativeToFile: false, ...(guarded ? { guarded } : {}) });
        }
        break;
      }
      case "MemberExpression":
        if (isImportMeta(node.object) && propertyName(node) !== undefined && propertyName(node)!.startsWith("glob")) {
          refuse(`uses import.meta.${propertyName(node)}, whose matches cannot be attested statically.`);
        }
        break;
      case "NewExpression": {
        const callee = node.callee as Node;
        const args = node.arguments as Node[];
        if (callee.type === "Identifier" && callee.name === "URL" && args.length >= 2 && isImportMetaUrl(args[1])) {
          const value = literalString(args[0]);
          if (value === undefined) { refuse("has new URL(…, import.meta.url) whose first argument is not a string literal."); break; }
          found.push({ value, relativeToFile: true });
        }
        break;
      }
    }
  });
  return { specifiers: found, unprovable };
}

/** `guarded` is true inside a `try` block, where a failed load is caught. */
function visit(node: unknown, onNode: (node: Node, guarded: boolean) => void, guarded = false): void {
  if (Array.isArray(node)) {
    for (const child of node) visit(child, onNode, guarded);
    return;
  }
  if (node === null || typeof node !== "object" || typeof (node as Node).type !== "string") return;
  onNode(node as Node, guarded);
  for (const [key, child] of Object.entries(node)) {
    if (key !== "type" && child !== null && typeof child === "object") visit(child, onNode, guarded || ((node as Node).type === "TryStatement" && key === "block"));
  }
}

function literalString(node: unknown): string | undefined {
  if (node === null || typeof node !== "object") return undefined;
  const candidate = node as Node;
  if (candidate.type === "Literal" && typeof candidate.value === "string") return candidate.value;
  if (candidate.type === "TemplateLiteral" && (candidate.expressions as unknown[]).length === 0) {
    const quasis = candidate.quasis as { value: { cooked: string | null } }[];
    return quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

function isImportMeta(node: unknown): boolean {
  const candidate = node as Node | null;
  return candidate?.type === "MetaProperty"
    && (candidate.meta as Node).name === "import"
    && (candidate.property as Node).name === "meta";
}

function propertyName(node: Node): string | undefined {
  const property = node.property as Node;
  if (!node.computed && property.type === "Identifier") return property.name as string;
  return literalString(property);
}

function isImportMetaUrl(node: unknown): boolean {
  const candidate = node as Node | null;
  return candidate?.type === "MemberExpression" && isImportMeta(candidate.object) && propertyName(candidate) === "url";
}

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const CSS_IMPORT = /@import\s+(?:url\(\s*(["']?)([^"')]+)\1\s*\)|(["'])(.+?)\3)[^;]*;?/g;
const CSS_URL = /url\(\s*(["']?)([^"')]*)\1\s*\)/g;
// Tailwind's `@plugin` / `@config` load JavaScript modules.
const CSS_CODE_DIRECTIVE = /@(?:plugin|config)\s+(["'])(.+?)\1/g;

function cssSpecifiers(source: string): { imports: string[]; urls: string[]; plugins: string[] } {
  const stripped = source.replace(CSS_COMMENT, "");
  const plugins = [...stripped.matchAll(CSS_CODE_DIRECTIVE)].map((match) => match[2]!);
  const imports: string[] = [];
  const rest = stripped.replace(CSS_IMPORT, (_match, _q1, urlValue: string | undefined, _q2, quotedValue: string | undefined) => {
    imports.push((urlValue ?? quotedValue ?? "").trim());
    return "";
  });
  const urls: string[] = [];
  for (const match of rest.matchAll(CSS_URL)) {
    const value = match[2]!.trim();
    if (value === "" || /^(?:data:|#|[a-z][a-z\d+.-]*:\/\/|\/\/)/i.test(value)) continue;
    // A fragment or cache-busting query (`sprite.svg#icon`, `font.eot?#iefix`) addresses the same file.
    urls.push(value.replace(/[?#].*$/, ""));
  }
  return { imports: imports.filter((value) => !/^(?:[a-z][a-z\d+.-]*:\/\/|\/\/)/i.test(value)), urls, plugins };
}
