import { resolveComponentPack } from "../../plugins/component-pack.mjs";
import type { ResolvedComposerConfig } from "../config/config";
import { filesState } from "./file-values";
import { collectPackSourceGraph } from "./pack-source-graph";

/**
 * The kernel state of every file the host's config and pack are evaluated from.
 * It is undefined when that is not known, because host code can read files on
 * its own, and while one of them changed after `loadedAt`, or so shortly before
 * that an evaluation at that time may have seen older bytes.
 */
export async function hostSourceState(config: ResolvedComposerConfig, loadedAt = Date.now()): Promise<string | undefined> {
  const { entryPath } = resolveComponentPack(config.workspaceRoot, config.settings.pack);
  const graph = await collectPackSourceGraph({ hostRoot: config.workspaceRoot, entryPath, sourceModules: [], extraRoots: [config.configPath], attestExternalFiles: true });
  return graph.readsOtherFiles ? undefined : filesState(graph.attestedFiles ?? [], loadedAt);
}
