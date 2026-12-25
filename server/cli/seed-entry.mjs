// @ts-check
// The supervised child behind `zudo-composer seed`. Tool-owned TypeScript is
// evaluated through Vite so the same command works inside node_modules.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validateAssetStoreRoot } from "../../plugins/composer-file-provider-plugin.mjs";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { loadHostContext } from "../host-context.mjs";
import { createModuleEvaluator } from "../module-evaluator.mjs";
import { parseArguments } from "./run.mjs";
import { answerUsage } from "./usage.mjs";

const parsed = parseArguments(["seed", ...process.argv.slice(2)]);
if ("error" in parsed || parsed.command !== "seed") answerUsage(parsed, "seed");
else {
  try {
    const { composerConfig, pack, packIdentity } = await loadHostContext(parsed.options);
    const source = parsed.options.from ?? resolve(composerConfig.workspaceRoot, "site-project.json");
    const project = JSON.parse(await readFile(source, "utf8"));
    const evaluate = createModuleEvaluator(APP_ROOT);
    let result;
    if (parsed.options.readyWorkspace) {
      const { produceReadyWorkspace } = /** @type {typeof import("./ready-workspace.js")} */ (await evaluate(resolve(APP_ROOT, "server/cli/ready-workspace.ts")));
      result = await produceReadyWorkspace(project, { config: composerConfig, pack, packIdentity, outputRoot: parsed.options.outputRoot });
    } else {
      const { seedSiteProject } = /** @type {typeof import("../site-project-local/seed.js")} */ (await evaluate(resolve(APP_ROOT, "server/site-project-local/seed.ts")));
      result = await seedSiteProject(project, {
        pack, packIdentity, workspaceRoot: composerConfig.workspaceRoot, stylesPath: composerConfig.paths.styles,
        assetsStoreRoot: validateAssetStoreRoot(process.env.ZUDO_ASSETS_STORE_ROOT) ?? composerConfig.paths.assets,
      });
    }
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`[zudo-composer] seed failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
