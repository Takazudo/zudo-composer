// @ts-check
// The supervised child behind `zudo-composer sync`. It loads the host config
// and component pack without initializing any CMS state (clone targets an
// absent data root), then evaluates the TypeScript sync module through the
// tool-rooted module runner.
import { resolve } from "node:path";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { resolveWorkspaceRoot } from "../../plugins/roots.mjs";
import { loadComponentPack } from "../../plugins/component-pack.mjs";
import { loadHostConfig } from "../host-context.mjs";
import { createModuleEvaluator } from "../module-evaluator.mjs";

const evaluate = createModuleEvaluator(APP_ROOT);
const sync = /** @type {typeof import("../artifacts-sync/cli.js")} */ (await evaluate(resolve(APP_ROOT, "server/artifacts-sync/cli.ts")));
try {
  const request = sync.parseSyncArguments(process.argv.slice(2));
  if ("help" in request) process.stdout.write(sync.SYNC_USAGE);
  else {
    const workspaceRoot = resolveWorkspaceRoot(request.workspaceRoot);
    const composerConfig = await loadHostConfig(workspaceRoot);
    const { pack } = await loadComponentPack(workspaceRoot, composerConfig.settings.pack, createModuleEvaluator(workspaceRoot));
    const result = await sync.runSync(request, {
      composerConfig, pack,
      nativeTransport: async () => (await import("@takazudo/zudo-artifacts-store/node")).createNativeGitTransport(),
    });
    process.stdout.write(`${JSON.stringify({ ok: true, result }, null, 2)}\n`);
  }
} catch (error) {
  const failure = /** @type {{ code?: string, message?: string }} */ (error);
  process.stdout.write(`${JSON.stringify({ ok: false, error: { code: failure.code ?? "sync-failed", message: failure.message ?? "Sync failed." } }, null, 2)}\n`);
  process.exitCode = 2;
}
