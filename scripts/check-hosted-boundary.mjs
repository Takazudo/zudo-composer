// @ts-check
import assert from "node:assert/strict";
import { dirname, isAbsolute, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { assertNoInlinedRuntime } from "./zudo-react-boundary.mjs";

const root = resolve(import.meta.dirname, "..");
const allowed = new Set(["zod", "@lezer/markdown", "@zudo-composer/component-contract"]);
/** @param {string} path @param {Set<string>} seen */
async function visit(path, seen, node = false, dependencies = allowed) {
  if (seen.has(path)) return;
  seen.add(path);
  const program = ts.createProgram([path], { allowJs: true, noLib: true, noResolve: true, types: [] });
  const tree = program.getSourceFile(path);
  assert.ok(tree, `Missing emitted source ${path}`);
  assertNoInlinedRuntime(path, await readFile(path, "utf8"));
  const checker = program.getTypeChecker();
  const nodeGraph = node;
  /** @type {string[]} */
  const imports = [];
  /** @param {import('typescript').Node} node @param {boolean} [serialized] */
  const inspect = (node, serialized = false) => {
    // Generated visitor JSX embeds this handler's source text; the portable graph may only stringify it.
    if (ts.isFunctionDeclaration(node) && node.name?.text === "downloadAsset") serialized = true;
    if (ts.isIdentifier(node) && node.text === "downloadAsset" && !serialized && !ts.isFunctionDeclaration(node.parent))
      assert.ok(ts.isPropertyAccessExpression(node.parent) && node.parent.name.text === "toString" && ts.isCallExpression(node.parent.parent), `${path}: downloadAsset may only be serialized`);
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      assert.ok(node.arguments[0] && ts.isStringLiteral(node.arguments[0]), `${path}: dynamic import cannot be audited`);
      imports.push(node.arguments[0].text);
    }
    const propertyName = node.parent && (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
      || (ts.isPropertyAssignment(node.parent) || ts.isMethodDeclaration(node.parent)) && node.parent.name === node);
    if (ts.isIdentifier(node) && !propertyName) {
      const locallyDeclared = checker.getSymbolAtLocation(node)?.declarations?.some(declaration => declaration.getSourceFile().fileName === path);
      if (!locallyDeclared) {
        if (!nodeGraph) assert.ok(!["process", "Buffer", "require"].includes(node.text), `${path}: Node global ${node.text}`);
        if (!serialized) assert.ok(!["window", "document", "HTMLElement", "MutationObserver"].includes(node.text), `${path}: DOM global ${node.text}`);
      }
    }
    ts.forEachChild(node, (child) => inspect(child, serialized));
  };
  inspect(tree);
  for (const id of imports) {
    if (id.startsWith(".")) await visit(resolve(dirname(path), id), seen, node, dependencies);
    else if (node && id.startsWith("node:")) continue;
    else {
      assert.ok(!isAbsolute(id) && !id.startsWith("node:") && !id.startsWith("virtual:"), `${path}: forbidden import ${id}`);
      assert.ok(dependencies.has(id), `${path}: unexpected dependency ${id}`);
    }
  }
}
const portable = new Set();
await visit(resolve(root, "server/hosted-content/index.mjs"), portable);
await visit(resolve(root, "server/hosted-content/testing.mjs"), portable);
await visit(resolve(root, "server/hosted-content/mcp.mjs"), portable);
await visit(resolve(root, "server/hosted-content/d1.mjs"), portable);
await visit(resolve(root, "server/hosted-authoring/index.mjs"), portable);
await visit(resolve(root, "server/hosted-authoring/server.mjs"), portable);
// The Node entry may use Node built-ins and process; the graphs above prove none of it reaches them.
const nodeOnly = new Set();
await visit(resolve(root, "server/hosted-content/node.mjs"), nodeOnly, true);
for (const path of portable) assert.ok(!path.endsWith("/node.mjs"), `${path}: a portable graph reaches the Node entry`);
// Hosted teams is portable (Worker or Node), DOM-free and dependency-free: no package import at all.
const teams = new Set();
await visit(resolve(root, "server/hosted-teams/index.mjs"), teams, false, new Set());
await visit(resolve(root, "server/hosted-teams/testing.mjs"), teams, false, new Set());
await visit(resolve(root, "server/hosted-teams/oauth.mjs"), teams, false, new Set());
await visit(resolve(root, "server/hosted-teams/console.mjs"), teams, false, new Set());
const teamsRoot = resolve(root, "server/hosted-teams");
for (const path of teams) assert.ok(path.startsWith(teamsRoot + "/"), `${path}: the hosted-teams graph leaves its own emitted directory`);
for (const path of [...portable, ...nodeOnly]) assert.ok(!path.startsWith(teamsRoot + "/"), `${path}: a hosted-content graph reaches hosted teams`);
// Sign-in code belongs only to the hosted-teams entry: the local app, the CLI and plugins never import it.
const sources = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", "src", "server", "plugins", "bin"], { cwd: root, encoding: "utf8" }).split("\n")
  .filter(path => /\.(?:[cm]?[jt]sx?)$/.test(path) && !path.startsWith("src/hosted-teams/") && !path.startsWith("server/hosted-teams/"));
for (const path of sources) {
  const text = await readFile(resolve(root, path), "utf8");
  assert.ok(!/(?:from\s*|import\s*\(\s*|import\s+)["'`][^"'`]*hosted-teams/.test(text), `${path}: only the hosted-teams entry may import hosted-teams code`);
}
console.log(`Hosted emitted boundaries verified: ${portable.size} portable modules; ${nodeOnly.size} Node-entry modules; ${teams.size} dependency-free hosted-teams modules; ${sources.length} app sources never import hosted teams.`);
