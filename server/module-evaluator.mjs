// @ts-check
// Evaluating tool-owned TypeScript and host-owned config/pack modules through
// Vite, rooted at the owner of the entry being evaluated.
//
// Neither can be `import()`ed: they are TypeScript, and Node refuses to strip
// types for anything under `node_modules` — which is exactly where an installed
// zudo-composer lives. This is the evaluator `loadComposerConfig({ load })`
// exists to receive. It is `runnerImport` rather than a dev server's
// `ssrLoadModule` because at config time no server exists yet, and a throwaway
// one would be a second Vite boot.
//
// It lives apart from `dev-server.mjs` so the `api` command can use it without
// pulling the whole dev-server plugin graph into its process.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { resolveComposerModules, zudoReactOxc, zudoReactSsr } from "../plugins/module-resolution.mjs";
import { APP_ROOT } from "../plugins/roots.mjs";

/**
 * @param {string} root Host root for config/pack modules; APP_ROOT for tool modules.
 * @param {{jsxImportSource?: string}} [options] Trusted isolated host renderer runtime; default is zudo-react.
 * @returns {(modulePath: string) => Promise<Record<string, unknown>>}
 */
export function createModuleEvaluator(root, options = {}) {
  return async (modulePath) => {
    const nodeEnv = process.env.NODE_ENV;
    // Vite's runnerImport resolves its own config with command "serve" before
    // loading the target module, and that resolveConfig call assigns
    // process.env.NODE_ENV globally (defaulting to "development") whenever it
    // was unset — before the config file even loads. Force a definite value
    // first so that assignment never fires, then restore exactly what the
    // caller had, including unset. An evaluated module that deliberately
    // chose a different value (e.g. a host config setting NODE_ENV itself)
    // is left as that module set it, for the caller to see.
    if (!nodeEnv) process.env.NODE_ENV = "production";
    try {
      const { module } = await runnerImport(pathToFileURL(modulePath).href, {
        configFile: false,
        root,
        resolve: resolveComposerModules(),
        // State the JSX runtime for tool/pack `.tsx` modules. A document host
        // may select its own runtime. Each runnerImport owns a new graph: never
        // reuse the dev server's pack/component cache for the document renderer.
        oxc: zudoReactOxc(options.jsxImportSource),
        ssr: zudoReactSsr(),
      });
      return /** @type {Record<string, unknown>} */ (module);
    } finally {
      if (!nodeEnv && process.env.NODE_ENV === "production") {
        if (nodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = nodeEnv;
      }
    }
  };
}

const TOOL_MODULES = Symbol.for("zudo-composer.tool-modules.v1");

/**
 * Evaluate one of this package's own modules once per process. The installed
 * tool does not change under a running process. Host config, packs and
 * renderers do, so those keep `createModuleEvaluator` and a new graph per load.
 * @param {string} modulePath Relative to APP_ROOT.
 * @returns {Promise<Record<string, unknown>>}
 */
export function loadToolModule(modulePath) {
  const shared = /** @type {typeof globalThis & { [key: symbol]: Map<string, Promise<Record<string, unknown>>> | undefined }} */ (globalThis);
  const modules = shared[TOOL_MODULES] ??= new Map();
  const path = resolve(APP_ROOT, modulePath);
  let loaded = modules.get(path);
  if (!loaded) {
    loaded = createModuleEvaluator(APP_ROOT)(path);
    modules.set(path, loaded);
    loaded.catch(() => modules.delete(path));
  }
  return loaded;
}
