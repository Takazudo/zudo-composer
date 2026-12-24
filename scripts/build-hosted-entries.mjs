// @ts-check
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { build } from "vite";
import { rollup } from "rollup";
import { dts } from "rollup-plugin-dts";
import ts from "typescript";
import { ZUDO_REACT_JSX_IMPORT_SOURCE, zudoReactOxc } from "../plugins/module-resolution.mjs";
import { assertNoInlinedRuntime } from "./zudo-react-boundary.mjs";

const root = resolve(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const contentAllowed = new Set(["zod", "@lezer/markdown", "@zudo-composer/component-contract"]);
/**
 * Each group is one independent emitted graph. Only a Node entry may reach Node built-ins; check-hosted-boundary.mjs
 * proves the other graphs never do. Hosted teams is dependency-free: its graph may import no package at all.
 * @typedef {{ name: string, destination: string, entries: Record<string, string>, nodeEntries: Set<string>, declarationTypes?: string[], allowed: Set<string>, copies: Record<string, string> }} HostedGroup
 * @type {HostedGroup[]}
 */
const groups = [
  { name: "Hosted content", destination: "server/hosted-content", nodeEntries: new Set(["node"]), allowed: contentAllowed, copies: {},
    entries: { index: "src/hosted-content/index.ts", testing: "src/hosted-content/testing.ts", mcp: "src/hosted-content/mcp.ts", d1: "src/hosted-content/d1.ts", node: "server/content-ai/hosted-node.ts" } },
  // The Content store it converts records with declares its filesystem twin's types from Node-typed modules, so its
  // declarations compile with Node types; check-hosted-boundary.mjs still proves the emitted graph imports no Node.
  { name: "Hosted authoring", destination: "server/hosted-authoring", nodeEntries: new Set(), declarationTypes: ["node"], allowed: contentAllowed, copies: {},
    entries: { index: "src/hosted-authoring/index.ts", server: "src/hosted-authoring/server.ts" } },
  { name: "Hosted teams", destination: "server/hosted-teams", nodeEntries: new Set(), allowed: new Set(), copies: { "console.css": "src/hosted-teams/console/console.css" },
    entries: { index: "src/hosted-teams/index.ts", testing: "src/hosted-teams/testing.ts", oauth: "src/hosted-teams/oauth-entry.ts", console: "src/hosted-teams/console/index.ts" } },
];

/** @param {string} directory @returns {Promise<string[]>} */
async function files(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(path)); else result.push(path);
  }
  return result.sort();
}

/** @param {HostedGroup} group */
async function buildGroup({ name: groupName, destination: destinationPath, entries, nodeEntries, declarationTypes = [], allowed, copies }) {
const temporary = await mkdtemp(join(tmpdir(), "composer-hosted-build-"));
const output = join(temporary, "output");
const declarations = join(temporary, "types");
try {
  await build({
    configFile: false, root, logLevel: "error", oxc: zudoReactOxc(),
    build: { target: "es2022", minify: false, outDir: output, emptyOutDir: true, copyPublicDir: false,
      lib: { entry: Object.fromEntries(Object.entries(entries).map(([name, path]) => [name, resolve(root, path)])), formats: ["es"], fileName: (_format, name) => `${name}.mjs` },
      rolldownOptions: {
        external(id) {
          if (id.startsWith(".") || isAbsolute(id)) return false;
          assert.ok(allowed.has(id) || id.startsWith("node:") && nodeEntries.size > 0, `Forbidden dependency in ${groupName.toLowerCase()} graph: ${id}`);
          return true;
        },
        output: { entryFileNames: "[name].mjs", chunkFileNames: "chunks/[name]-[hash].mjs" },
      },
    },
  });
  const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX, jsxImportSource: ZUDO_REACT_JSX_IMPORT_SOURCE, strict: true, skipLibCheck: true,
    declaration: true, emitDeclarationOnly: true, rootDir: root, outDir: declarations,
    lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], types: [], newLine: ts.NewLineKind.LineFeed };
  // Portable and browser declarations compile without Node types; the Node entry alone gets them.
  for (const node of [false, true]) {
    const sources = Object.entries(entries).filter(([name]) => nodeEntries.has(name) === node).map(([, path]) => join(root, path));
    if (!sources.length) continue;
    const program = ts.createProgram(sources, { ...options, types: node ? ["node"] : declarationTypes });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (path) => path, getCurrentDirectory: () => root, getNewLine: () => "\n",
    }));
    assert.ok(!program.emit().emitSkipped, `${groupName} declaration emission failed`);
  }
  // TypeScript does not copy hand-written declarations of JavaScript modules; the bundler resolves them.
  for (const path of await files(join(root, "src"))) if (path.endsWith(".d.mts")) {
    const target = join(declarations, relative(root, path)); await mkdir(dirname(target), { recursive: true }); await writeFile(target, await readFile(path));
  }
  for (const [name, source] of Object.entries(entries)) {
    const bundle = await rollup({ input: join(declarations, source.replace(/\.tsx?$/, ".d.ts")),
      external: (id) => !id.startsWith(".") && !isAbsolute(id), plugins: [dts()], onwarn(warning) { throw new Error(warning.message); } });
    try { await bundle.write({ file: join(output, `${name}.d.mts`), format: "es" }); } finally { await bundle.close(); }
  }
  for (const [file, source] of Object.entries(copies)) await writeFile(join(output, file), await readFile(join(root, source)));
  const outputs = await files(output);
  for (const path of outputs) if (path.endsWith(".mjs")) assertNoInlinedRuntime(relative(output, path), await readFile(path, "utf8"));
  const destination = join(root, destinationPath);
  if (check) {
    /** @type {string[]} */
    let existing = [];
    try { existing = await files(destination); } catch { existing = []; }
    assert.deepEqual(existing.map((path) => relative(destination, path)), outputs.map((path) => relative(output, path)), `${groupName} output inventory drift`);
    for (const path of outputs) assert.equal(await readFile(join(destination, relative(output, path)), "utf8"), await readFile(path, "utf8"), `Stale ${groupName.toLowerCase()} output ${relative(output, path)}`);
  } else {
    await rm(destination, { recursive: true, force: true });
    for (const path of outputs) { const target = join(destination, relative(output, path)); await mkdir(dirname(target), { recursive: true }); await writeFile(target, await readFile(path)); }
  }
  console.log(`${groupName} entries ${check ? "are current" : "built"}: ${outputs.length} files.`);
} finally { await rm(temporary, { recursive: true, force: true }); }
}
for (const group of groups) await buildGroup(group);
