// @ts-check
import { cp, lstat, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// This path belongs to the installed tool, never to the caller's project.
export const HOST_TEMPLATE_ROOT = fileURLToPath(new URL("../../templates/host/", import.meta.url));
const toolManifestPath = new URL("../../package.json", import.meta.url);
export const repository = "git+https://github.com/Takazudo/zudo-composer.git#";
const contractName = "@zudo-composer/component-contract";
const json = (/** @type {unknown} */ value) => `${JSON.stringify(value, null, 2)}\n`;

/** @typedef {{name: string, version: string, packageManager?: string, engines: {node: string, pnpm: string}, peerDependencies: Record<string, string>, dependencies?: Record<string, string>, devDependencies: Record<string, string>}} ToolManifest */
/** @typedef {{tool: ToolManifest, contractVersion: string, hostedAuth?: boolean, runtimeRev?: string, contractGit?: string}} CreatorMetadata */

/** @param {ToolManifest} tool @param {string} key */
export function installedName(tool, key) {
  if (tool.name !== "@takazudo/zudo-composer") return key;
  return key === contractName ? "@takazudo/zudo-composer-component-contract" : tool.name;
}

/** Resolve the installed ESM contract without requiring an unexported subpath. */
export async function readCreatorMetadata() {
  const tool = /** @type {ToolManifest} */ (JSON.parse(await readFile(toolManifestPath, "utf8")));
  creatorPackageManager(tool);
  let directory = dirname(fileURLToPath(import.meta.resolve(contractName)));
  for (;;) {
    try {
      const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
      if (manifest.name === installedName(tool, contractName) && typeof manifest.version === "string") {
        if (tool.name === "@takazudo/zudo-composer" &&
            tool.dependencies?.[contractName] !== `npm:${manifest.name}@${manifest.version}`) {
          throw new Error("Installed contract does not match the released runtime.");
        }
        return { tool, contractVersion: manifest.version };
      }
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") throw error;
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`Cannot read the installed ${contractName} version.`);
    directory = parent;
  }
}

/** pnpm strips packageManager on pack; engines is retained in the installed
 * manifest. Verify the source-only field when present, never depend on it.
 * The source field may carry Corepack's `+sha512.<hex>` integrity suffix; only
 * its version must equal the engine pin.
 * @param {ToolManifest} tool */
export function creatorPackageManager(tool) {
  if (!/^\d+\.\d+\.\d+$/.test(tool.engines.pnpm)) throw new Error("The creator requires an exact engines.pnpm version.");
  const expected = `pnpm@${tool.engines.pnpm}`;
  if (tool.packageManager !== undefined && tool.packageManager.replace(/\+sha512\.[0-9a-f]+$/, "") !== expected) throw new Error("Creator pnpm engine and tool packageManager versions disagree.");
  return expected;
}

/** The TypeScript range a host installs. In the tool, `typescript` is the version 6 JavaScript API that its linter and
 * scripts import, and this alias is the compiler; a host needs only the compiler, under its own name.
 * @param {ToolManifest} tool */
export function hostTypescriptRange(tool) {
  const range = /^npm:typescript@(.+)$/.exec(tool.devDependencies["@typescript/native"] ?? "")?.[1];
  if (!range) throw new Error("The creator requires the tool's @typescript/native compiler alias.");
  return range;
}

/** @param {string} name */
export function validateHostName(name) {
  if (name.length > 214 || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)
    || ["node_modules", "favicon.ico", "zudo-composer", contractName, "@takazudo/zudo-composer", "@takazudo/zudo-composer-component-contract", "@zudo-composer/ui", "@takazudo/zfb", "@types/node", "vitest", "typescript"].includes(name)
    || name.split("/").some((part) => part === "src")) {
    throw new Error(`Invalid host package name "${name}". Use a lowercase npm name, distinct from its dependencies.`);
  }
}

/** @param {CreatorMetadata} metadata */
export function creatorDependencyVersions({ tool, contractVersion, hostedAuth, runtimeRev, contractGit }) {
  const scoped = tool.name === "@takazudo/zudo-composer";
  // A new host needs one exact runtime even when an existing host can use another.
  const zfb = tool.devDependencies["@takazudo/zfb"];
  if (!/^\d+\.\d+\.\d+$/.test(zfb) || !tool.peerDependencies["@takazudo/zfb"]?.split(" || ").includes(zfb)) {
    throw new Error("The creator requires an exact supported @takazudo/zfb development pin.");
  }
  return {
    dependencies: {
      "@takazudo/zfb": zfb,
      "@zudo-composer/component-contract": scoped ? `npm:${installedName(tool, contractName)}@${contractVersion}` : contractGit ?? contractVersion,
      "zudo-composer": scoped ? `npm:${tool.name}@${tool.version}` : runtimeRev ? repository + runtimeRev : tool.version,
      ...(hostedAuth ? { "@noble/hashes": "2.5.1" } : {}),
    },
    devDependencies: /** @type {Record<string, string>} */ ({
      "@types/node": tool.devDependencies["@types/node"], typescript: hostTypescriptRange(tool), vitest: tool.devDependencies.vitest,
      ...(hostedAuth ? { miniflare: "5.20261217.1", "@playwright/test": "1.66.1", esbuild: "0.28.2" } : {}),
    }),
  };
}

/** @param {string} name @param {CreatorMetadata} metadata */
export function createHostManifest(name, metadata) {
  validateHostName(name);
  const manifest = {
    name, version: "0.0.0", private: true, type: "module",
    packageManager: creatorPackageManager(metadata.tool),
    engines: metadata.tool.engines,
    exports: { "./components": "./components/pack.ts", "./host-document": "./host-document.ts" },
    scripts: {
      dev: "zudo-composer dev",
      generate: "zudo-composer generate",
      "generate:check": "zudo-composer generate --check",
      "assets:import": "zudo-composer assets import images-src/manifest.json",
      seed: "zudo-composer assets import images-src/manifest.json && zudo-composer seed",
      "build:site": "zudo-composer build-site",
      test: "vitest run",
      typecheck: "tsc --noEmit",
      check: "pnpm generate:check && pnpm typecheck && pnpm test",
    },
    ...creatorDependencyVersions(metadata),
  };
  if (metadata.hostedAuth) Object.assign(manifest.scripts, {
    "auth:setup": "pnpm build:site && pnpm auth:build && pnpm auth:migrate && pnpm auth:status",
    "auth:build": "node hosted/build.mjs",
    "auth:migrate": "node hosted/local.mjs migrate",
    "auth:status": "node hosted/local.mjs status",
    "auth:proof": "pnpm auth:build && node hosted/local.mjs proof",
  });
  return manifest;
}

/** Compare written specs, not only the creator's version constants.
 * @param {ReturnType<typeof createHostManifest>} manifest @param {CreatorMetadata} metadata */
export function assertCreatorVersionParity(manifest, metadata) {
  // Read the tool metadata independently of the manifest-writing helper. A
  // wrong literal introduced into that helper must not become its own oracle.
  const scoped = metadata.tool.name === "@takazudo/zudo-composer";
  if (metadata.runtimeRev !== undefined && (scoped || !/^[a-f0-9]{40}$/.test(metadata.runtimeRev) ||
      !metadata.contractGit?.startsWith(repository) || !/^[a-f0-9]{40}$/.test(metadata.contractGit.slice(repository.length)))) {
    throw new Error("Invalid Git runtime or component contract.");
  }
  const expectedVersions = {
    dependencies: {
      "zudo-composer": scoped ? `npm:@takazudo/zudo-composer@${metadata.tool.version}` : metadata.runtimeRev ? repository + metadata.runtimeRev : metadata.tool.version,
      "@zudo-composer/component-contract": scoped ? `npm:@takazudo/zudo-composer-component-contract@${metadata.contractVersion}` : metadata.contractGit ?? metadata.contractVersion,
      ...(metadata.hostedAuth ? { "@noble/hashes": "2.5.1" } : {}),
      "@takazudo/zfb": metadata.tool.devDependencies["@takazudo/zfb"],
    },
    devDependencies: {
      "@types/node": metadata.tool.devDependencies["@types/node"],
      typescript: metadata.tool.devDependencies["@typescript/native"]?.replace("npm:typescript@", ""),
      vitest: metadata.tool.devDependencies.vitest,
      ...(metadata.hostedAuth ? { miniflare: "5.20261217.1", "@playwright/test": "1.66.1", esbuild: "0.28.2" } : {}),
    },
  };
  for (const [section, versions] of Object.entries(expectedVersions)) {
    for (const [name, expected] of Object.entries(versions)) {
      const written = /** @type {Record<string, string>} */ (manifest[/** @type {"dependencies" | "devDependencies"} */ (section)]);
      const actual = written?.[name];
      if (typeof expected !== "string" || !expected || actual !== expected) throw new Error(`Creator version mismatch: ${section}.${name} is ${JSON.stringify(actual)}; tool requires ${JSON.stringify(expected)}.`);
    }
  }
  if (manifest.packageManager !== creatorPackageManager(metadata.tool)) throw new Error("Creator package-manager version differs from the tool.");
}

// A host never runs the zfb CLI, so its ~123 MB native binary is not installed;
// the zudo-react runtime is plain JavaScript and imports without it.
export const ZFB_PLATFORM_PACKAGES = Object.freeze(["@takazudo/zfb-darwin-arm64", "@takazudo/zfb-darwin-x64", "@takazudo/zfb-linux-arm64-gnu", "@takazudo/zfb-linux-x64-gnu", "@takazudo/zfb-win32-x64-msvc"]);
const ZFB_IGNORED_OPTIONAL = `ignoredOptionalDependencies:\n${ZFB_PLATFORM_PACKAGES.map((name) => `  - "${name}"\n`).join("")}`;

export const HOST_GITIGNORE = `node_modules/
.zudo-site-project/
.zudo-authoring.lock
dist-site/
.vite/
coverage/
test-results/
playwright-report/
*.tsbuildinfo
cms/assets/.mutation.lock
.upload-*.stage
.*.tmp
*.zudo-sync/
`;

/** Source authority: `site-project.ts` owns structure and templates; the editor saves Content values and previews through `host-document.ts`.
 * @param {string} name */
export function hostConfigSource(name) {
  return `import { defineComposerConfig } from "zudo-composer/config";

// Source authority: page structure and templates are this host's code
// (\`site-project.ts\`, generated to \`site-project.json\`); the editor saves
// Content values only and previews saved pages through \`host-document.ts\`.
export default defineComposerConfig({
  pack: ${JSON.stringify(`${name}/components`)},
  nativeEditing: { source: "workspace" },
  hostDocument: {
    module: ${JSON.stringify(`${name}/host-document`)}, rendererId: "starter-pack", rendererVersion: "1",
    capabilities: { version: 1, preview: "overlay" },
  },
});
`;
}

/** These files are generated as code, so template copies cannot drift from policy.
 * @param {string} name @param {CreatorMetadata} metadata */
export function createHostConfigFiles(name, metadata) {
  const manifest = createHostManifest(name, metadata);
  const contractBuild = metadata.contractGit
    ? `  "@zudo-composer/component-contract@https://codeload.github.com/Takazudo/zudo-composer/tar.gz/${metadata.contractGit.slice(repository.length)}": true\n` : "";
  assertCreatorVersionParity(manifest, metadata);
  return {
    "package.json": json(manifest),
    "zudo-composer.config.ts": hostConfigSource(name),
    "tsconfig.json": json({
      compilerOptions: {
        target: "ES2023", lib: ["ES2023", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "Bundler",
        resolveJsonModule: true, verbatimModuleSyntax: true, moduleDetection: "force", noEmit: true,
        strict: true, skipLibCheck: true, jsx: "react-jsx", jsxImportSource: "@takazudo/zfb/zudo-react", types: ["node"],
      },
      include: ["components", "host-document.ts", "site-project.ts", "zudo-composer.config.ts", "vitest.config.ts", "tests"],
    }),
    "vitest.config.ts": `import { defineConfig } from "vitest/config";\n\nexport default defineConfig({\n  oxc: { jsx: { runtime: "automatic", importSource: "@takazudo/zfb/zudo-react" } },\n  resolve: { dedupe: ["@takazudo/zfb"] },\n  test: {\n    include: ["tests/**/*.spec.tsx"],\n    environment: "node",\n    testTimeout: 60_000,\n  },\n});\n`,
    ".gitignore": HOST_GITIGNORE + (metadata.hostedAuth ? ".local-auth/\ndist/auth/\n.dev.vars*\n.env*\n.wrangler/\n" : ""),
    "pnpm-workspace.yaml": `packages:\n  - .\n\nallowBuilds:\n${contractBuild}  esbuild: true\n${metadata.hostedAuth ? "  workerd: true\n" : ""}\n${ZFB_IGNORED_OPTIONAL}`,
  };
}

/** Copy the base tree verbatim, then add only the code-generated configuration.
 * The caller owns this fresh directory. No network, CMS writer or git mutation.
 * @param {string} root @param {string} name @param {CreatorMetadata} metadata */
export async function writeHostProject(root, name, metadata) {
  const files = createHostConfigFiles(name, metadata);
  const filter = async (/** @type {string} */ source) => {
    const stat = await lstat(source);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error("Only regular template files are allowed.");
    return true;
  };
  await cp(HOST_TEMPLATE_ROOT, root, { recursive: true, force: false, errorOnExist: true, filter });
  if (metadata.hostedAuth) {
    const extra = fileURLToPath(new URL("../../templates/hosted-auth/", import.meta.url));
    for (const item of ["HOSTED.md", "hosted"]) {
      await cp(join(extra, item), join(root, item), { recursive: true, force: false, errorOnExist: true, filter });
    }
  }
  for (const [path, source] of Object.entries(files)) await writeFile(join(root, path), source, { flag: "wx" });
  assertCreatorVersionParity(JSON.parse(await readFile(join(root, "package.json"), "utf8")), metadata);
}
