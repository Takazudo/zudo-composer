// @ts-check
// The host's resolved config and component pack, for the lanes that have no
// Vite server to ask.
//
// `zudo-composer dev` builds a server around this; `zudo-composer release` runs in
// a child process with no server at all and still has to validate against the
// host's pack. Both reach TypeScript through the module evaluator, because Node
// refuses to strip types under `node_modules` — which is where an installed
// zudo-composer lives.

import { resolveWorkspaceRoot } from "../plugins/roots.mjs";
import { assertPackSourcesResolvable, loadComponentPack } from "../plugins/component-pack.mjs";
import { createModuleEvaluator, loadToolModule } from "./module-evaluator.mjs";

/**
 * Resolve the host's `zudo-composer.config.ts`.
 * @param {string} workspaceRoot
 * @param {Record<string, string | undefined>} [env]
 */
export async function loadHostConfig(workspaceRoot, env) {
  const { loadComposerConfig } = /** @type {{loadComposerConfig: (options: unknown) => Promise<any>}} */ (
    await loadToolModule("server/config/index.ts")
  );
  return loadComposerConfig({ workspaceRoot, env, load: createModuleEvaluator(workspaceRoot) });
}

/**
 * @typedef {import("./host-context.mjs").HostContext} HostContext
 * @typedef {{workspaceRoot?: string, env?: Record<string, string | undefined>}} HostContextOptions
 */

/** @param {HostContext} context */
async function checkEditingSources({ composerConfig: config, pack, packIdentity }) {
  if (!config.nativeEditing) return;
  const { createEditingService } = /** @type {typeof import("./edit/service.js")} */ (await loadToolModule("server/edit/service.ts"));
  await createEditingService({ config, pack, packIdentity }).initializeSourceEpoch();
}

/**
 * The config plus the loaded pack it names. Resolution failure and an
 * unresolvable `source.module` both throw here, naming the specifier and the
 * path they were looked for at; there is no fallback pack.
 * @param {HostContextOptions} [options]
 * @returns {Promise<HostContext>}
 */
export async function loadHostContext(options = {}) {
  const workspaceRoot = resolveWorkspaceRoot(options.workspaceRoot);
  const composerConfig = await loadHostConfig(workspaceRoot, options.env);
  const evaluateHost = createModuleEvaluator(workspaceRoot);
  const { identity, pack } = await loadComponentPack(workspaceRoot, composerConfig.settings.pack, evaluateHost);
  const context = { composerConfig, pack, packIdentity: identity, workspaceRoot };
  await checkEditingSources(context);
  return context;
}

/**
 * Read what `loadHostContext` would return now, again and again. Evaluating a
 * host takes far longer than checking its files, so the last context is kept
 * while no file it was evaluated from has changed.
 * @param {HostContextOptions} [options]
 * @returns {() => Promise<HostContext>}
 */
export function createHostContextReader(options = {}) {
  /** @type {{state: string, context: HostContext} | undefined} */
  let last;
  return async () => {
    const { hostSourceState } = /** @type {typeof import("./site-project-local/host-source-state.js")} */ (await loadToolModule("server/site-project-local/host-source-state.ts"));
    if (last && await hostSourceState(last.context.composerConfig).catch(() => undefined) === last.state) {
      const { composerConfig, pack, workspaceRoot } = last.context;
      assertPackSourcesResolvable(workspaceRoot, pack.manifest, composerConfig.settings.pack);
      await checkEditingSources(last.context);
      return last.context;
    }
    last = undefined;
    const loadedAt = Date.now();
    const context = await loadHostContext(options);
    const state = await hostSourceState(context.composerConfig, loadedAt).catch(() => undefined);
    if (state !== undefined) last = { state, context };
    return context;
  };
}
