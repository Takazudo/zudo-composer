import type { ResolvedComposerConfig } from "../config/config";
import { createFilesystemCompositionStore } from "../../src/composer/storage/filesystem";
import { isMutationLockHeld } from "../../src/shared/node-fs";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import { openSelectedWorkspace } from "../edit/inspect";

const LOCK_ATTEMPTS = 10;
const LOCK_WAIT_MS = 200;

export interface AuthoringWorkspaceRecoveryOptions { composerConfig: ResolvedComposerConfig; workspaceId: string }

/**
 * Whether the saved workspace can be edited now: it is the selected ready one,
 * all its stores exist, and no reviewed page edit is left half-applied. An
 * interrupted edit with a durable journal is completed here.
 *
 * This reads no records. Every edit captures the workspace under its write
 * barriers anyway, and that capture refuses a damaged record or catalog.
 */
export async function authoringWorkspaceRecovery(options: AuthoringWorkspaceRecoveryOptions): Promise<"clear" | "unknown"> {
  // A store writer holding its mutation lock is busy, not pending recovery:
  // wait for it briefly, then report busy so the caller keeps its input.
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await executeAuthoringOperation(options.composerConfig.workspaceRoot, () => inspectRecovery(options));
    } catch (error) {
      if (!isMutationLockHeld(error)) return "unknown";
      if (attempt >= LOCK_ATTEMPTS) {
        throw Object.assign(new Error("Another save is still writing. Retry after it finishes.", { cause: error }), { code: "authoring-busy" });
      }
      await new Promise(resolve => setTimeout(resolve, LOCK_WAIT_MS));
    }
  }
}

async function inspectRecovery({ composerConfig, workspaceId }: AuthoringWorkspaceRecoveryOptions): Promise<"clear" | "unknown"> {
  const selected = await openSelectedWorkspace(composerConfig);
  if (selected.workspaceId !== workspaceId) return "unknown";
  const compositions = await createFilesystemCompositionStore({
    compositionsRoot: selected.roots.compositions,
    provideJsx: () => { throw new Error("Recovery never generates JSX."); },
  });
  await compositions.recoverReviewedEdit();
  return "clear";
}
