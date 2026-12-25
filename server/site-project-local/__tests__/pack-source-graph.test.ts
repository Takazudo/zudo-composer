import { mkdir, mkdtemp, realpath, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModuleEvaluator } from "../../module-evaluator.mjs";
import { enforceComputedLoadBoundary } from "../load-boundary";
import { collectPackSourceGraph } from "../pack-source-graph";

async function host(files: Record<string, string>): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), "pack-source-graph-"));
  const root = join(parent, "host");
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name: "host", type: "module", exports: { "./components": "./components/index.tsx" } }),
    "components/index.tsx": "export const Widget = () => <div />;\n",
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

const collect = (root: string, extra: { sourceModules?: string[]; extraRoots?: string[] } = {}) =>
  collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: extra.sourceModules ?? [], extraRoots: extra.extraRoots });

const dependency = {
  "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.2.3", exports: { ".": "./index.js", "./style.css": "./style.css" } }),
  "node_modules/dep/index.js": "export const h = 1;\n",
  "node_modules/dep/style.css": ".dep {}\n",
  "node_modules/@scope/lib/package.json": JSON.stringify({ name: "@scope/lib", version: "0.4.0", exports: "./index.js" }),
  "node_modules/@scope/lib/index.js": "export const lib = 1;\n",
  "node_modules/@takazudo/zfb/package.json": JSON.stringify({ name: "@takazudo/zfb", version: "10.0.0", exports: { "./zudo-react": "./zudo-react.js", "./zudo-react/jsx-runtime": "./jsx-runtime.js" } }),
  "node_modules/@takazudo/zfb/zudo-react.js": "export const getScope = () => null;\n",
  "node_modules/@takazudo/zfb/jsx-runtime.js": "export const jsx = () => null;\n",
};

describe("collectPackSourceGraph", () => {
  it("follows scripts, re-exports, JSON, CSS and assets and records installed packages", async () => {
    const root = await host({
      ...dependency,
      "pack.ts": [
        'import type { Shape } from "./types";',
        'import { value } from "./lib/value";',
        'export * from "./reexport";',
        'import data from "./data.json";',
        'import raw from "./notes.txt?raw";',
        'import href from "./font.woff2?url";',
        'import inlined from "./inline.css?inline";',
        'import logo from "./logo.svg";',
        'import "./styles.css";',
        'import { h } from "dep";',
        'import { lib } from "@scope/lib";',
        'import { readFileSync } from "node:fs";',
        'import legacy from "./legacy.cjs";',
        'const lazy = () => import("./lazy");',
        'const template = () => import(`./template`);',
        'const asset = new URL("./asset.bin", import.meta.url);',
        "export const all: Shape | undefined = undefined;",
        "export { value, data, raw, href, inlined, logo, h, lib, lazy, template, asset, readFileSync, legacy };",
      ].join("\n"),
      "types.ts": "export interface Shape { a: number }\n",
      "lib/value.ts": 'export { deep } from "../deep";\nexport const value = 1;\n',
      "deep.ts": "export const deep = 1;\n",
      "reexport.tsx": "export const Re = () => <span />;\n",
      "data.json": "{}\n",
      "notes.txt": "raw import that must not be parsed as { code\n",
      "font.woff2": "font",
      "inline.css": '@import "./inline-nested.css";\n',
      "inline-nested.css": ".n {}\n",
      "logo.svg": "<svg />",
      "styles.css": '/* @import "./commented.css"; */\n@import "./nested.css";\n@import url(dep/style.css);\n.a { background: url("./images/bg.png"); mask: url(data:image/png;base64,AA); }\n.b { background: url(https://example.com/x.png); }\n',
      "nested.css": ".c { background: url(./images/nested.png) }\n",
      "images/bg.png": "png",
      "images/nested.png": "png",
      "lazy.ts": "export const lazy = 1;\n",
      "legacy.cjs": 'module.exports = require("./legacy-dep.cjs");\n',
      "legacy-dep.cjs": "module.exports = 1;\n",
      "template.ts": "export const template = 1;\n",
      "asset.bin": "bin",
    });
    const graph = await collect(root, { sourceModules: ["host/components"] });
    expect(graph.files).toEqual([
      "asset.bin",
      "components/index.tsx",
      "data.json",
      "deep.ts",
      "font.woff2",
      "images/bg.png",
      "images/nested.png",
      "inline-nested.css",
      "inline.css",
      "lazy.ts",
      "legacy-dep.cjs",
      "legacy.cjs",
      "lib/value.ts",
      "logo.svg",
      "nested.css",
      "notes.txt",
      "pack.ts",
      "reexport.tsx",
      "styles.css",
      "template.ts",
    ]);
    expect(graph.dependencies).toEqual([
      { name: "@scope/lib", version: "0.4.0" },
      // The automatic JSX runtime import is part of the loaded graph.
      { name: "@takazudo/zfb", version: "10.0.0" },
      { name: "dep", version: "1.2.3" },
    ]);
  });

  it("takes extra roots such as the host stylesheet", async () => {
    const root = await host({ "pack.ts": "export {};\n", "styles/base.css": '@import "./more.css";\n', "styles/more.css": "" });
    expect((await collect(root, { extraRoots: [join(root, "styles/base.css")] })).files).toEqual(["pack.ts", "styles/base.css", "styles/more.css"]);
  });

  it("resolves tailwindcss CSS subpaths from the tool root when the host installs no tailwindcss", async () => {
    const root = await host({ "pack.ts": "export {};\n", "styles/base.css": '@import "tailwindcss/theme" layer(theme);\n@import "tailwindcss/preflight";\n' });
    const graph = await collect(root, { extraRoots: [join(root, "styles/base.css")] });
    expect(graph.files).toEqual(["pack.ts", "styles/base.css"]);
    expect(graph.dependencies.map((entry) => entry.name)).toEqual(["tailwindcss"]);
  });

  it("fails closed on a stylesheet the tool's Tailwind does not have", async () => {
    const root = await host({ "pack.ts": "export {};\n", "styles/base.css": '@import "tailwindcss/utilties";\n' });
    await expect(collect(root, { extraRoots: [join(root, "styles/base.css")] })).rejects.toThrow(/"tailwindcss\/utilties" in "styles\/base\.css" resolved to .*utilties\.css", which cannot be read/);
  });

  it("records a bare CSS @import through an exports style/.css mapping in an isolated pnpm layout", async () => {
    const store = "node_modules/.pnpm/kit@2.0.0/node_modules/kit";
    const root = await host({
      "pack.ts": "export {};\n",
      "styles/base.css": '@import "kit/theme";\n@import "kit/base.css";\n',
      [`${store}/package.json`]: JSON.stringify({ name: "kit", version: "2.0.0", exports: { "./theme": { style: "./dist/theme.css" }, "./base.css": "./dist/base.css" } }),
      [`${store}/dist/theme.css`]: ".theme {}\n",
      [`${store}/dist/base.css`]: ".base {}\n",
    });
    await symlink(join(root, store), join(root, "node_modules/kit"), "dir");
    const graph = await collect(root, { extraRoots: [join(root, "styles/base.css")] });
    expect(graph.files).toEqual(["pack.ts", "styles/base.css"]);
    expect(graph.dependencies).toEqual([{ name: "kit", version: "2.0.0" }]);
  });

  it("resolves CSS url() fragments and cache-busting queries to the file", async () => {
    const root = await host({
      "pack.ts": 'import "./icons.css";\n',
      "icons.css": ".icon { background: url(sprite.svg#icon); }\n@font-face { src: url(font.eot?#iefix) format(\"embedded-opentype\"); }\n",
      "sprite.svg": "<svg/>",
      "font.eot": "",
    });
    expect((await collect(root)).files).toEqual(["font.eot", "icons.css", "pack.ts", "sprite.svg"]);
  });

  it("skips an unresolvable root-absolute CSS url() but records one that resolves", async () => {
    const root = await host({
      "pack.ts": 'import "./fonts.css";\n',
      "fonts.css": "@font-face { src: url(/fonts/public.woff2); }\n.logo { background: url(/logo.svg); }\n",
      "logo.svg": "<svg/>",
    });
    expect((await collect(root)).files).toEqual(["fonts.css", "logo.svg", "pack.ts"]);
  });

  it("still fails closed on an unresolvable relative CSS url()", async () => {
    const root = await host({
      "pack.ts": 'import "./broken.css";\n',
      "broken.css": ".x { background: url(missing.png); }\n",
    });
    await expect(collect(root)).rejects.toThrow(/does not resolve/);
  });

  it.each([
    ["a computed dynamic import", "const name = './x'; export const load = () => import(name);", /dynamic import\(\)/],
    ["an interpolated template import", "const n = 'x'; export const load = () => import(`./${n}`);", /dynamic import\(\)/],
    ["a computed new URL", "const n = './x'; export const url = new URL(n, import.meta.url);", /new URL/],
    ["import.meta.glob", "export const modules = import.meta.glob('./*.ts');", /import\.meta\.glob/],
    ["a computed require", "declare const require: (id: string) => unknown; const n = './x'; export const x = require(n);", /require\(\)/],
    ["an unsupported query", "import worker from './pack.ts?worker'; export { worker };", /unsupported import query/],
    ["an unresolvable import", "import './missing';", /does not resolve/],
    ["a relative escape", "import '../outside';", /outside the host root/],
    ["an asset URL escape", "export const url = new URL('../outside.ts', import.meta.url);", /outside the host root/],
  ])("fails closed on %s", async (_label, source, message) => {
    const root = await host({ "pack.ts": source });
    await writeFile(join(root, "..", "outside.ts"), "export {};\n");
    await expect(collect(root)).rejects.toThrow(message);
  });

  it("attests a whole installed package whose loads cannot be proven, for editing", async () => {
    const root = await host({
      "node_modules/@scope/wasm/package.json": JSON.stringify({ name: "@scope/wasm", version: "5.1.5", exports: "./index.js" }),
      "node_modules/@scope/wasm/index.js": 'export const load = (specifier) => import(specifier);\nexport const glue = new URL("./glue.mjs", import.meta.url);\n',
      "node_modules/@scope/wasm/glue.mjs": "export {};\n",
      "node_modules/@scope/wasm/wasm/unreached.wasm": "bytes",
      "node_modules/@scope/wasm/node_modules/nested/index.js": "export {};\n",
      "pack.ts": 'import { load } from "@scope/wasm";\nexport { load };\n',
    });
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    const installed = (graph.attestedFiles ?? []).map(path => path.split(sep).join("/")).filter(path => path.includes("/@scope/wasm/")).map(path => path.split("/@scope/wasm/")[1]);
    expect(installed.sort()).toEqual(["glue.mjs", "index.js", "package.json", "wasm/unreached.wasm"]);
    expect(graph.dependencies).toContainEqual({ name: "@scope/wasm", version: "5.1.5" });
  });

  const installedUnder = (graph: { attestedFiles?: readonly string[] }, marker: string) =>
    (graph.attestedFiles ?? []).map(path => path.split(sep).join("/")).filter(path => path.includes(marker)).map(path => path.slice(path.lastIndexOf(marker) + marker.length)).sort();
  const computedLoader = {
    "node_modules/@scope/wasm/package.json": JSON.stringify({ name: "@scope/wasm", version: "5.1.5", exports: "./index.js", dependencies: { nested: "1.0.0", sibling: "2.0.0" }, optionalDependencies: { absent: "1.0.0" } }),
    "node_modules/@scope/wasm/index.js": "export const load = (specifier) => import(specifier);\n",
    "node_modules/@scope/wasm/internal/lazy.js": 'import { phantom } from "phantom";\nexport { phantom };\n',
    "node_modules/@scope/wasm/node_modules/nested/package.json": JSON.stringify({ name: "nested", version: "1.0.0", exports: "./index.js", dependencies: { deep: "3.0.0" } }),
    "node_modules/@scope/wasm/node_modules/nested/index.js": 'export * from "./more.js";\n',
    "node_modules/@scope/wasm/node_modules/nested/more.js": "export const more = 1;\n",
    "node_modules/@scope/wasm/node_modules/nested/node_modules/deep/package.json": JSON.stringify({ name: "deep", version: "3.0.0", exports: "./index.js" }),
    "node_modules/@scope/wasm/node_modules/nested/node_modules/deep/index.js": "export const deep = 1;\n",
    "node_modules/sibling/package.json": JSON.stringify({ name: "sibling", version: "2.0.0", exports: "./index.js" }),
    "node_modules/sibling/index.js": "export const sibling = 1;\n",
    "node_modules/phantom/package.json": JSON.stringify({ name: "phantom", version: "9.0.0", exports: "./index.js" }),
    "node_modules/phantom/index.js": "export const phantom = 1;\n",
    "pack.ts": 'import { load } from "@scope/wasm";\nexport { load };\n',
  };

  it("attests a computed load's nested and sibling declared dependencies, transitively", async () => {
    const root = await host(computedLoader);
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    expect(installedUnder(graph, "/@scope/wasm/node_modules/nested/").filter(path => !path.startsWith("node_modules/"))).toEqual(["index.js", "more.js", "package.json"]);
    expect(installedUnder(graph, "/nested/node_modules/deep/")).toEqual(["index.js", "package.json"]);
    expect(installedUnder(graph, "/node_modules/sibling/")).toEqual(["index.js", "package.json"]);
    expect(graph.dependencies.map(({ name }) => name)).toEqual(expect.arrayContaining(["@scope/wasm", "nested", "deep", "sibling"]));
  });

  it("confines an installed computed loader to attested files when it loads an undeclared nested or sibling target", async () => {
    const root = await host({
      ...computedLoader,
      "node_modules/@scope/wasm/glue.mjs": "export const glue = \"own\";\n",
      "node_modules/@scope/wasm/node_modules/undeclared/package.json": JSON.stringify({ name: "undeclared", version: "1.0.0", exports: "./index.js" }),
      "node_modules/@scope/wasm/node_modules/undeclared/index.js": "export const undeclared = 1;\n",
      "node_modules/stray/package.json": JSON.stringify({ name: "stray", version: "1.0.0", exports: "./index.js" }),
      "node_modules/stray/index.js": "export const stray = 1;\n",
      "loose.js": "export const loose = 1;\n",
    });
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    expect(graph.confinedPackages).toEqual([await realpath(join(root, "node_modules/@scope/wasm"))]);
    // The attestation itself never lists the undeclared targets, so only load-time confinement can cover them.
    expect(installedUnder(graph, "/wasm/node_modules/undeclared/")).toEqual([]);
    expect(installedUnder(graph, "/node_modules/stray/")).toEqual([]);
    enforceComputedLoadBoundary(graph);
    const file = (path: string) => pathToFileURL(join(root, path)).href;
    // Evaluate the pack exactly as editing does: the installed loader is externalized to native Node loading.
    const { load } = await createModuleEvaluator(root)(join(root, "pack.ts")) as { load: (specifier: string) => Promise<Record<string, unknown>> };
    await expect(load(file("node_modules/@scope/wasm/glue.mjs"))).resolves.toMatchObject({ glue: "own" });
    await expect(load(file("node_modules/@scope/wasm/node_modules/nested/more.js"))).resolves.toMatchObject({ more: 1 });
    await expect(load("sibling")).resolves.toMatchObject({ sibling: 1 });
    await expect(load(file("node_modules/@scope/wasm/node_modules/undeclared/index.js"))).rejects.toThrow(/did not attest/);
    await expect(load("undeclared")).rejects.toThrow(/did not attest/);
    await expect(load("stray")).rejects.toThrow(/did not attest/);
    await expect(load(file("loose.js"))).rejects.toThrow(/did not attest/);
    await expect(load("data:text/javascript,export default 1")).rejects.toThrow(/did not attest/);
    await expect(load("node:path")).resolves.toHaveProperty("join");
  });

  it("follows a dynamically reachable internal module into the dependency it imports", async () => {
    const root = await host(computedLoader);
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    expect(installedUnder(graph, "/@scope/wasm/")).toContain("internal/lazy.js");
    expect(installedUnder(graph, "/node_modules/phantom/")).toEqual(["index.js"]);
    expect(graph.dependencies).toContainEqual({ name: "phantom", version: "9.0.0" });
  });

  it("refuses a computed load whose declared dependency is not installed, or whose reachable module does not resolve", async () => {
    const missing = await host(computedLoader);
    await rm(join(missing, "node_modules/sibling"), { recursive: true, force: true });
    await expect(collectPackSourceGraph({ hostRoot: missing, entryPath: join(missing, "pack.ts"), sourceModules: [], attestExternalFiles: true })).rejects.toThrow(/declares "sibling", which is not installed/);
    const unresolved = await host({ ...computedLoader, "node_modules/@scope/wasm/internal/lazy.js": 'import "not-installed";\n' });
    await expect(collectPackSourceGraph({ hostRoot: unresolved, entryPath: join(unresolved, "pack.ts"), sourceModules: [], attestExternalFiles: true })).rejects.toThrow(/"not-installed" in ".*internal\/lazy\.js" does not resolve/);
  });

  it("finds a widened dependency's own dependencies beside its real path in an isolated pnpm layout", async () => {
    const loader = "node_modules/.pnpm/loader@1.0.0/node_modules/loader";
    const typesA = "node_modules/.pnpm/types-a@1.0.0/node_modules/types-a";
    const root = await host({
      "pack.ts": 'import { load } from "loader";\nexport { load };\n',
      [`${loader}/package.json`]: JSON.stringify({ name: "loader", version: "1.0.0", exports: "./index.js", dependencies: { "types-a": "1.0.0" } }),
      [`${loader}/index.js`]: "export const load = (specifier) => import(specifier);\n",
      [`${typesA}/package.json`]: JSON.stringify({ name: "types-a", version: "1.0.0", dependencies: { "types-b": "1.0.0" } }),
      "node_modules/.pnpm/types-a@1.0.0/node_modules/types-b/package.json": JSON.stringify({ name: "types-b", version: "1.0.0" }),
    });
    await symlink(join(root, loader), join(root, "node_modules/loader"), "dir");
    await symlink(join(root, typesA), join(root, "node_modules/.pnpm/loader@1.0.0/node_modules/types-a"), "dir");
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    expect(installedUnder(graph, "/types-b/")).toEqual(["package.json"]);
  });

  it("skips an attested package's unresolvable optional probe inside a try block", async () => {
    const root = await host({ ...computedLoader, "node_modules/@scope/wasm/internal/lazy.js": 'try { require("optional-color"); } catch {}\nexport {};\n' });
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    expect(installedUnder(graph, "/@scope/wasm/")).toContain("internal/lazy.js");
  });

  it("still fails closed on an unprovable load in host-owned source while attesting installed files", async () => {
    const root = await host({ "pack.ts": "const name = './x'; export const load = () => import(name);" });
    await expect(collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true })).rejects.toThrow(/dynamic import\(\)/);
  });

  it.each<[string, Record<string, string>, boolean]>([
    ["only loads what it imports", { "pack.ts": 'import "node:path";\nimport "util/types";\nimport "reader";\n' }, false],
    ["reads a file", { "pack.ts": 'import { readFileSync } from "node:fs";\nexport { readFileSync };\n' }, true],
    ["imports a module that reads a file", { "pack.ts": 'import "./lib";\n', "lib.ts": 'export * from "fs/promises";\n' }, true],
    ["makes its own `require`", { "pack.ts": 'import { createRequire } from "module";\nexport { createRequire };\n' }, true],
  ])("tells an editor when host code can read files that no import names: code that %s", async (_label, files, readsOtherFiles) => {
    const root = await host({
      "node_modules/reader/package.json": JSON.stringify({ name: "reader", version: "1.0.0", exports: "./index.js" }),
      "node_modules/reader/index.js": 'import "node:fs";\n',
      ...files,
    });
    const graph = await collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: [], attestExternalFiles: true });
    expect(graph.readsOtherFiles).toBe(readsOtherFiles);
    expect(await collect(root)).not.toHaveProperty("readsOtherFiles");
  });

  it("fails closed on a CSS escape and on a symlink leaving the host", async () => {
    const cssRoot = await host({ "pack.ts": 'import "./a.css";', "a.css": '@import "../outside.css";' });
    await writeFile(join(cssRoot, "..", "outside.css"), "");
    await expect(collect(cssRoot)).rejects.toThrow(/outside the host root/);

    const linkRoot = await host({ "pack.ts": 'import "./linked";' });
    await writeFile(join(linkRoot, "..", "target.ts"), "export {};\n");
    await symlink(join(linkRoot, "..", "target.ts"), join(linkRoot, "linked.ts"));
    await expect(collect(linkRoot)).rejects.toThrow(/outside the host root/);
  });

  it("lists the self-host fixture's components and imported CSS", async () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/self-host");
    const graph = await collectPackSourceGraph({
      hostRoot: root,
      entryPath: join(root, "components/pack.ts"),
      sourceModules: ["self-host/components"],
      extraRoots: [join(root, "styles/base.css")],
    });
    expect(graph.files).toEqual(["components/components.tsx", "components/pack.ts", "styles/base.css"]);
    expect(graph.dependencies.map((entry) => entry.name)).toEqual(["@takazudo/zfb", "@zudo-composer/component-contract", "tailwindcss"]);
  });
});

describe("remembering the source graph", () => {
  const manifest = (value: Record<string, unknown>) => JSON.stringify({ version: "1.0.0", ...value });
  // A folder keeps a `kept` file where a later change must alter nothing but that folder.
  const files = {
    ...dependency,
    "pack.ts": [
      'import "./lib/value";',
      'import "./lib/folder";',
      'import "./lib/output.js";',
      'import "./nested/deep/leaf";',
      'import "./area/linked/part";',
      'import "./styles/main.css";',
      'import "host/components";',
      'import "plain";',
      'import "plain/sub";',
      'import "loader";',
      'import "prober";',
      'import "switched";',
    ].join("\n"),
    "lib/value.ts": "export {};\n",
    "lib/folder/index.ts": "export {};\n",
    "lib/output.ts": "export {};\n",
    "nested/deep/leaf.ts": 'import "dep";\nimport "@scope/lib";\nimport "plain";\n',
    "nested/node_modules/plain/package.json": manifest({ name: "plain" }),
    "nested/node_modules/plain/start.js": "export {};\n",
    "area/kept": "",
    "outer/shared/part.ts": "export {};\n",
    "styles/main.css": '@import "dep/style.css";\n.logo { background: url(/public/logo.svg); }\n',
    "styles/dep/kept": "",
    "public/kept": "",
    "node_modules/plain/package.json": manifest({ name: "plain", main: "./built/start.js" }),
    "node_modules/plain/index.js": "export {};\n",
    "node_modules/plain/built/kept": "",
    "node_modules/plain/sub/package.json": manifest({ main: "./first.js" }),
    "node_modules/plain/sub/first.js": "export {};\n",
    "node_modules/plain/sub/second.js": "export {};\n",
    "node_modules/loader/package.json": manifest({ name: "loader", exports: "./index.js", optionalDependencies: { optional: "1.0.0" } }),
    "node_modules/loader/index.js": "export const load = (name) => import(name);\n",
    "node_modules/loader/parts/lazy.js": "export {};\n",
    "node_modules/loader/node_modules/kept": "",
    "node_modules/prober/package.json": manifest({ name: "prober", exports: "./index.js" }),
    "node_modules/prober/index.js": 'export const load = (name) => import(name);\ntry { require("probed"); } catch {}\n',
    "node_modules/prober/node_modules/kept": "",
    "versions/one/package.json": manifest({ name: "switched", exports: "./index.js" }),
    "versions/one/index.js": "export {};\n",
    "versions/two/package.json": manifest({ name: "switched", version: "2.0.0", exports: "./index.js" }),
    "versions/two/index.js": "export {};\n",
  };
  const attested = (root: string) => collectPackSourceGraph({ hostRoot: root, entryPath: join(root, "pack.ts"), sourceModules: ["host/components"], attestExternalFiles: true });
  const forget = () => (globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>)[Symbol.for("zudo-composer.pack-source-graphs.v1")]?.clear();
  const linkedHost = async () => {
    const root = await host(files);
    await symlink("../outer/shared", join(root, "area/linked"), "dir");
    await symlink("../versions/one", join(root, "node_modules/switched"), "dir");
    return root;
  };
  const write = async (root: string, added: Record<string, string>) => {
    for (const [path, content] of Object.entries(added)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
  };
  const relink = async (path: string, target: string) => { await unlink(path); await symlink(target, path, "dir"); };
  let later = 0;
  beforeEach(() => {
    const now = Date.now.bind(Date);
    later = 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => now() + later);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("walks once while nothing it can reach changes", async () => {
    const root = await linkedHost();
    await write(root, { "content/entry.json": "{}" });
    const graph = await attested(root);
    expect(await attested(root)).toBe(graph);
    await write(root, { "content/entry.json": '{"title":"Saved"}', "content/other.json": "{}" });
    expect(await attested(root)).toBe(graph);
  });

  it("does not remember what changed a moment ago, since one more change could go unseen", async () => {
    later = 0;
    const root = await linkedHost();
    expect(await attested(root)).not.toBe(await attested(root));
  });

  it.each<[string, (root: string) => Promise<unknown>]>([
    ["an edited import", root => write(root, { "lib/value.ts": 'import "./folder/other";\n', "lib/folder/other.ts": "" })],
    ["a file with an earlier extension", root => write(root, { "lib/value.js": "export {};\n" })],
    ["a file beside a folder of its name", root => write(root, { "lib/folder.ts": "export {};\n" })],
    ["a manifest that gives a folder another entry", root => write(root, { "lib/folder/package.json": '{"main":"./main.ts"}', "lib/folder/main.ts": "" })],
    ["the JavaScript a TypeScript file stood in for", root => write(root, { "lib/output.js": "export {};\n" })],
    ["a removed file", root => unlink(join(root, "nested/deep/leaf.ts"))],
    ["a renamed file", root => rename(join(root, "lib/value.ts"), join(root, "lib/renamed.ts"))],
    ["a main field whose file was missing", root => write(root, { "node_modules/plain/built/start.js": "export {};\n" })],
    ["another main field", root => write(root, { "node_modules/plain/package.json": manifest({ name: "plain", main: "./sub/second.js" }) })],
    ["another main field inside a package", root => write(root, { "node_modules/plain/sub/package.json": manifest({ main: "./second.js" }) })],
    ["a file beside a folder inside a package", root => write(root, { "node_modules/plain/sub.js": "export {};\n" })],
    ["other exports", root => write(root, { "node_modules/dep/package.json": manifest({ name: "dep", exports: { ".": "./moved.js", "./style.css": "./style.css" } }), "node_modules/dep/moved.js": "" })],
    ["another version", root => write(root, { "node_modules/dep/package.json": manifest({ name: "dep", version: "1.2.4", exports: { ".": "./index.js", "./style.css": "./style.css" } }) })],
    ["a nearer package that gets an entry", root => write(root, { "nested/node_modules/plain/package.json": manifest({ name: "plain", main: "./start.js" }) })],
    ["a nearer installed package", root => write(root, { "nested/node_modules/dep/package.json": manifest({ name: "dep", exports: "./index.js" }), "nested/node_modules/dep/index.js": "" })],
    ["a nearer installed scoped package", root => write(root, { "nested/node_modules/@scope/lib/package.json": manifest({ name: "@scope/lib", exports: "./index.js" }), "nested/node_modules/@scope/lib/index.js": "" })],
    ["a nearer manifest that takes an imported name", root => write(root, { "nested/package.json": manifest({ name: "@scope/lib", exports: "./own.ts" }), "nested/own.ts": "" })],
    ["another self-reference", root => write(root, { "package.json": manifest({ name: "host", exports: { "./components": "./components/other.tsx" } }), "components/other.tsx": "export {};\n" })],
    ["another version behind a link", root => relink(join(root, "node_modules/switched"), "../versions/two")],
    ["a folder that moved together with the link to it", root => rename(join(root, "outer/shared"), join(root, "outer/moved")).then(() => relink(join(root, "area/linked"), "../outer/moved"))],
    ["an optional dependency installed later", root => write(root, { "node_modules/loader/node_modules/optional/package.json": manifest({ name: "optional" }) })],
    ["a probed package installed later", root => write(root, { "node_modules/prober/node_modules/probed/package.json": manifest({ name: "probed" }), "node_modules/prober/node_modules/probed/index.js": "" })],
    ["a file added to a package that loads by name", root => write(root, { "node_modules/loader/parts/added.js": "export {};\n" })],
    ["an edited file that such a package never imports by a literal", root => write(root, { "node_modules/loader/parts/lazy.js": 'import "@takazudo/zfb/zudo-react";\n' })],
    ["a file beside a stylesheet that its package import now means", root => write(root, { "styles/dep/style.css": "" })],
    ["a root-absolute url() that now has a file", root => write(root, { "public/logo.svg": "<svg/>" })],
  ])("notices %s", async (_label, change) => {
    const root = await linkedHost();
    const before = await attested(root);
    expect(await attested(root)).toBe(before);
    await change(root);
    const read = () => attested(root).catch((error: Error) => error.message);
    const seen = await read();
    forget();
    const fresh = await read();
    expect(seen).toEqual(fresh);
    expect(fresh).not.toEqual(before);
  });
});
