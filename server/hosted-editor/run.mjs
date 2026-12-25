// @ts-check
// Node entry for `zudo-composer build-hosted-editor`: the Composer editor for a hosted CMS, built from the
// installed package with the host's pack, styles and project, saving Content to the hosted authoring workspace.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { APP_ROOT, resolveWorkspaceRoot } from "../../plugins/roots.mjs";
import { createModuleEvaluator } from "../module-evaluator.mjs";

/**
 * @param {import("./run.d.mts").BuildHostedEditorOptions} options
 * @param {{build?: (config: import("vite").InlineConfig) => Promise<unknown>}} [deps]
 */
export async function runHostedEditorBuild(options, deps = {}) {
  const hostDir = resolveWorkspaceRoot(options.workspaceRoot);
  const { resolveHostedEditorConfig } = /** @type {typeof import("./vite-config.js")} */ (
    await createModuleEvaluator(APP_ROOT)(resolve(APP_ROOT, "server/hosted-editor/vite-config.ts"))
  );
  const config = await resolveHostedEditorConfig({
    hostDir,
    authoringBase: options.authoringBase,
    workspaceId: options.workspaceId,
    ...(options.projectPath === undefined ? {} : { projectPath: options.projectPath }),
    ...(options.outDir === undefined ? {} : { outDir: options.outDir }),
    ...(options.label === undefined ? {} : { label: options.label }),
    ...(options.siteFilesDir === undefined ? {} : { siteFilesDir: options.siteFilesDir }),
    ...(options.accountLinks === undefined ? {} : { accountLinks: options.accountLinks }),
  });
  // The editor artifact is only ever a production build; the config's own guard refuses anything else.
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const build = deps.build ?? (await import("vite")).build;
    await build(config);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  const outDir = /** @type {string} */ (config.build?.outDir);
  if (!existsSync(resolve(outDir, "index.html"))) throw new Error(`The hosted editor build wrote no index.html to ${outDir}.`);
  return { outDir };
}
