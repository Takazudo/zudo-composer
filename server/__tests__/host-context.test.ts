import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import type { Description } from "@takazudo/zfb/zudo-react";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { COMPONENT_PACK_ID } from "../../plugins/component-pack-plugin.mjs";
import { resolveComposerDevConfig } from "../dev-server.mjs";
import { createHostContextReader, loadHostConfig, loadHostContext } from "../host-context.mjs";
import { createModuleEvaluator } from "../module-evaluator.mjs";

let directory: string;
let hostRoot: string;
let server: ViteDevServer | undefined;

beforeEach(async () => {
  directory = realpathSync(await mkdtemp(join(tmpdir(), "zudo-composer-host-context-")));
  hostRoot = join(directory, "host");
  await Promise.all([
    mkdir(join(hostRoot, "node_modules"), { recursive: true }),
    mkdir(join(hostRoot, "styles"), { recursive: true }),
  ]);
  await writeFile(join(hostRoot, "package.json"), JSON.stringify({ name: "host-context-fixture", type: "module" }));
  await writeFile(join(hostRoot, "styles/base.css"), "/* Host-owned stylesheet. */\n");
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  await rm(directory, { recursive: true, force: true });
});

async function createDevGraph() {
  const { inlineConfig } = await resolveComposerDevConfig({ workspaceRoot: hostRoot });
  // Use the real dev plugins and SSR graph. No listening port, watcher,
  // optimizer scan or app warmup is needed to evaluate this one pack.
  server = await createServer({
    ...inlineConfig,
    logLevel: "silent",
    optimizeDeps: { ...inlineConfig.optimizeDeps, noDiscovery: true, include: [] },
    server: { ...inlineConfig.server, middlewareMode: true, hmr: false, watch: null, warmup: { clientFiles: [] } },
  });
  return server;
}

interface IdentityProbe {
  (): Description;
  moduleUrl: string;
  dependency: { marker: string; moduleUrl: string };
  getScope: unknown;
  signal: unknown;
  jsx: unknown;
  editDoc: { resize: { width: number; height: number } };
}

describe("host-owned module evaluation", () => {
  it("loads the same host dependency and zudo-react runtime in dev and non-dev pack lanes", async () => {
    const packRoot = join(hostRoot, "node_modules/evaluator-fixture-pack");
    const packEntry = join(packRoot, "pack.tsx");
    const dependencyRoot = join(hostRoot, "node_modules/host-owned-dependency");
    const hostRuntimeRoot = join(hostRoot, "node_modules/@takazudo/zfb");
    const nestedRuntimeRoot = join(packRoot, "node_modules/@takazudo/zfb");
    const installedRuntimeRoot = realpathSync(join(APP_ROOT, "node_modules/@takazudo/zfb"));
    await Promise.all([
      mkdir(join(packRoot, "node_modules/@takazudo"), { recursive: true }),
      mkdir(dependencyRoot),
      mkdir(join(hostRoot, "node_modules/@zudo-composer")),
      mkdir(join(hostRoot, "node_modules/@takazudo")),
    ]);
    await Promise.all([
      cp(installedRuntimeRoot, hostRuntimeRoot, { recursive: true }),
      cp(installedRuntimeRoot, nestedRuntimeRoot, { recursive: true }),
      symlink(realpathSync(join(APP_ROOT, "node_modules/@zudo-composer/component-contract")), join(hostRoot, "node_modules/@zudo-composer/component-contract"), "dir"),
      writeFile(join(dependencyRoot, "package.json"), JSON.stringify({ name: "host-owned-dependency", type: "module", exports: "./index.js" })),
      writeFile(join(dependencyRoot, "index.js"), 'export const identity = { marker: "host dependency", moduleUrl: import.meta.url };\n'),
      writeFile(join(packRoot, "package.json"), JSON.stringify({ name: "evaluator-fixture-pack", type: "module", exports: { "./composer-pack": "./pack.tsx" } })),
      writeFile(join(hostRoot, "zudo-composer.config.ts"), 'export default { pack: "evaluator-fixture-pack/composer-pack" };\n'),
      writeFile(packEntry, `
        import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
        import { getScope, signal } from "@takazudo/zfb/zudo-react";
        import { jsx } from "@takazudo/zfb/zudo-react/jsx-runtime";
        import { createEditDoc } from "@zudo-composer/image-editor";
        import { identity } from "host-owned-dependency";

        export const IdentityProbe = Object.assign(function IdentityProbe() {
          return <span>{identity.marker}</span>;
        }, {
          moduleUrl: import.meta.url, dependency: identity,
          getScope, signal, jsx,
          editDoc: createEditDoc({ width: 32, height: 24 }),
        });
        export const componentPack = defineComponentPack({
          packId: "evaluator-fixture-pack", packVersion: "1.0.0",
          components: [defineComponent()(IdentityProbe, {
            id: "identity.probe", schemaVersion: 1, title: "Identity probe",
            category: "Content", description: "Host resolution proof.",
            source: { module: "evaluator-fixture-pack/composer-pack", exportKind: "named", exportName: "IdentityProbe" },
            defaults: {}, fields: [],
          })],
        });
      `),
    ]);

    // Three different physical copies make an accidental tool-root or
    // importer-relative runtime resolution observable, even at one version.
    const requireHost = createRequire(join(hostRoot, "package.json"));
    const runtimePaths = [requireHost.resolve("@takazudo/zfb/zudo-react"), createRequire(packEntry).resolve("@takazudo/zfb/zudo-react"), createRequire(import.meta.url).resolve("@takazudo/zfb/zudo-react")];
    expect(new Set(runtimePaths).size).toBe(3);
    // The host's own node_modules chain must not carry the tool's private image editor. pnpm's
    // vitest bin shim adds the workspace's hoisted `.pnpm/node_modules` to NODE_PATH, so a bare
    // `require.resolve` would see it through the runner rather than through the host.
    const hostModulePaths = (Module as unknown as { _nodeModulePaths(from: string): string[] })._nodeModulePaths(hostRoot);
    expect(hostModulePaths[0]).toBe(join(hostRoot, "node_modules"));
    expect(hostModulePaths.filter((path) => existsSync(join(path, "@zudo-composer/image-editor")))).toEqual([]);

    const dev = await createDevGraph();
    const devModule = await dev.ssrLoadModule(COMPONENT_PACK_ID) as { componentPack: TrustedComponentPack };
    const context = await loadHostContext({ workspaceRoot: hostRoot });
    const devProbe = devModule.componentPack.runtime.components["identity.probe"].component as IdentityProbe;
    const nonDevProbe = context.pack.runtime.components["identity.probe"].component as IdentityProbe;
    expect(context.packIdentity.entryPath).toBe(packEntry);
    expect(devProbe.moduleUrl).toBe(pathToFileURL(packEntry).href);
    expect(nonDevProbe.moduleUrl).toBe(devProbe.moduleUrl);
    expect(nonDevProbe.dependency).toBe(devProbe.dependency);
    expect(nonDevProbe.dependency.moduleUrl).toBe(pathToFileURL(join(dependencyRoot, "index.js")).href);

    const runtimePackage = JSON.parse(await readFile(join(hostRuntimeRoot, "package.json"), "utf8")) as {
      exports: Record<string, { default: string }>;
    };
    for (const [subpath, exportName, field] of [
      ["./zudo-react", "getScope", "getScope"],
      ["./zudo-react", "signal", "signal"],
      ["./zudo-react/jsx-runtime", "jsx", "jsx"],
    ] as const) {
      const expectedPath = resolve(hostRuntimeRoot, runtimePackage.exports[subpath].default);
      const expectedModule = await import(/* @vite-ignore */ pathToFileURL(expectedPath).href);
      expect(nonDevProbe[field], subpath).toBe(devProbe[field]);
      expect(nonDevProbe[field], subpath).toBe(expectedModule[exportName]);
    }
    for (const probe of [devProbe, nonDevProbe]) {
      expect(probe().type).toBe("span");
      expect(probe().props.children).toBe("host dependency");
      expect(probe.editDoc.resize).toEqual({ width: 32, height: 24 });
    }
  });

  it("keeps tool-owned TypeScript imports available without exposing tool-only dependencies to the host", async () => {
    await writeFile(join(hostRoot, "zudo-composer.config.ts"), 'export default { pack: "host-context-fixture/components" };\n');
    // Config evaluation still crosses from tool-owned TypeScript into the
    // host's config. The tool's preview protocol also needs its own zod.
    const config = await loadHostConfig(hostRoot);
    expect(config.settings.pack).toBe("host-context-fixture/components");
    const { previewSessionSchema } = await createModuleEvaluator(APP_ROOT)(resolve(APP_ROOT, "src/features/composer/preview/protocol.ts")) as
      Pick<typeof import("../../src/features/composer/preview/protocol"), "previewSessionSchema">;
    expect(previewSessionSchema.safeParse({ mode: "preview", theme: "light", selectedId: null }).success).toBe(true);
    expect(() => createRequire(join(hostRoot, "package.json")).resolve("zod")).toThrow();
    const hostEntry = join(hostRoot, "requires-tool-dependency.ts");
    await writeFile(hostEntry, 'export { z } from "zod";\n');
    await expect(createModuleEvaluator(hostRoot)(hostEntry)).rejects.toThrow(/zod/);
  });

  it("refuses a missing host zudo-react peer instead of borrowing the tool's copy", async () => {
    await writeFile(join(hostRoot, "package.json"), JSON.stringify({
      name: "host-context-fixture", type: "module", exports: { "./components": "./pack.ts" },
    }));
    await writeFile(join(hostRoot, "zudo-composer.config.ts"), 'export default { pack: "host-context-fixture/components" };\n');
    await writeFile(join(hostRoot, "pack.ts"), 'import { getScope } from "@takazudo/zfb/zudo-react";\nexport const componentPack = { manifest: {}, getScope };\n');
    await expect(loadHostContext({ workspaceRoot: hostRoot })).rejects.toThrow(/@takazudo\/zfb/);
    await expect(createDevGraph()).rejects.toThrow(/@takazudo\/zfb/);
  });
});

describe("reading a host again and again", () => {
  const packSource = (description: string) => `
    import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
    import { title } from "./title";
    export const Probe = () => null;
    export const componentPack = defineComponentPack({ packId: "host-context-fixture", packVersion: "1.0.0", components: [defineComponent()(Probe, {
      id: "probe", schemaVersion: 1, title, category: "Content", description: ${JSON.stringify(description)},
      source: { module: "host-context-fixture/components", exportKind: "named", exportName: "Probe" }, defaults: {}, fields: [],
    })] });
  `;

  async function fixture() {
    await mkdir(join(hostRoot, "node_modules/@zudo-composer"));
    await symlink(realpathSync(join(APP_ROOT, "node_modules/@zudo-composer/component-contract")), join(hostRoot, "node_modules/@zudo-composer/component-contract"), "dir");
    await writeFile(join(hostRoot, "package.json"), JSON.stringify({ name: "host-context-fixture", type: "module", exports: { "./components": "./pack.ts" } }));
    await writeFile(join(hostRoot, "zudo-composer.config.ts"), 'export default { pack: "host-context-fixture/components" };\n');
    await writeFile(join(hostRoot, "pack.ts"), packSource("First"));
    await writeFile(join(hostRoot, "title.ts"), 'export const title = "Probe";\n');
    return createHostContextReader({ workspaceRoot: hostRoot });
  }
  const component = (context: Awaited<ReturnType<typeof loadHostContext>>) => context.pack.manifest.components[0]!;
  afterEach(() => { vi.restoreAllMocks(); });

  it("keeps the context while none of the host's files changed, and reads a changed host again", async () => {
    const read = await fixture();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    const first = await read();
    expect(component(first)).toMatchObject({ title: "Probe", description: "First" });
    expect(await read()).toBe(first);

    await writeFile(join(hostRoot, "unrelated.ts"), "export {};\n");
    expect(await read()).toBe(first);
    await writeFile(join(hostRoot, "title.ts"), 'export const title = "Imported by the pack";\n');
    const second = await read();
    expect(component(second).title).toBe("Imported by the pack");
    expect(await read()).toBe(second);
    await writeFile(join(hostRoot, "pack.ts"), packSource("Second description"));
    expect(component(await read()).description).toBe("Second description");
    await writeFile(join(hostRoot, "zudo-composer.config.ts"), 'export default { pack: "host-context-fixture/components", dataDir: "elsewhere" };\n');
    expect((await read()).composerConfig.paths.data).toBe(join(hostRoot, "elsewhere"));
  });

  it("evaluates a host every time while its code reads files that no import names", async () => {
    const read = await fixture();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    await writeFile(join(hostRoot, "title.ts"), `
      import { readFileSync } from "node:fs";
      import { join } from "node:path";
      export const title = readFileSync(join(import.meta.dirname, "title.txt"), "utf8");
    `);
    await writeFile(join(hostRoot, "title.txt"), "From a file");
    expect(component(await read()).title).toBe("From a file");
    await writeFile(join(hostRoot, "title.txt"), "Changed in the file");
    expect(component(await read()).title).toBe("Changed in the file");
  });

  it("does not hide a broken host behind the last good context", async () => {
    const read = await fixture();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    const first = await read();
    await writeFile(join(hostRoot, "pack.ts"), "export const componentPack = ;\n");
    await expect(read()).rejects.toThrow();
    await expect(read()).rejects.toThrow();
    await writeFile(join(hostRoot, "pack.ts"), packSource("Repaired"));
    expect(component(await read()).description).toBe("Repaired");
    expect(component(first).description).toBe("First");
    await rm(join(hostRoot, "title.ts"));
    await expect(read()).rejects.toThrow(/title/);
  });

  it("reads a host again while its files changed only moments ago", async () => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now);
    const read = await fixture();
    const first = await read();
    const second = await read();
    expect(second).not.toBe(first);
    expect(second.pack.manifest).toEqual(first.pack.manifest);
  });
});
