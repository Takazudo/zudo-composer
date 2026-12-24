import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import type { ResolvedComposerConfig } from "../config/config";
import type { ResolvedComponentPack } from "../../plugins/component-pack.mjs";
import type { SiteProject } from "../../src/site-project/model/types";
import { validateSiteProject } from "../../src/site-project/model/validation";
import { captureAuthoringWorkspace, resolveAuthoringPackIdentity, resolveAuthoringRendererIdentity, type AuthoringPublicFile } from "./capture";
import { compareSourceStructure, type SourceStructurePolicy } from "./source-policy";
import { sourceCreationLimits } from "./source-limits";
import { isMutationLockHeld } from "../../src/shared/node-fs";

const RECOVERY_LOCK_ATTEMPTS = 10;
const RECOVERY_LOCK_WAIT_MS = 200;

export { sourceCreationLimits };

export interface SiteProjectSourceOptions {
  composerConfig: ResolvedComposerConfig;
  pack: TrustedComponentPack;
  packIdentity: ResolvedComponentPack;
  /** The code-owned structure. Defaults to the host's generated root `site-project.json`. */
  project?: SiteProject;
  publicFiles?: readonly AuthoringPublicFile[];
}

export interface SiteProjectSourceBinding {
  policy: SourceStructurePolicy;
  approvedFingerprint: string;
  recovery: () => Promise<"clear" | "unknown">;
  createLimits: Readonly<Record<string, number>>;
}

/**
 * Open a source-authority host whose structure is its generated SiteProject:
 * the committed `site-project.json` is the reviewed structure, and only Content
 * values may differ in the saved workspace. Never seeds or rewrites a workspace.
 */
export async function openSiteProjectSource(options: SiteProjectSourceOptions): Promise<SiteProjectSourceBinding> {
  const { composerConfig, pack } = options;
  if (!composerConfig.hostDocument) {
    throw new Error("A SiteProject source needs a hostDocument renderer.");
  }
  const sourcePath = join(composerConfig.workspaceRoot, "site-project.json");
  const validated = validateSiteProject(options.project ?? JSON.parse(await readFile(sourcePath, "utf8")), { componentPack: pack.manifest });
  if (!validated.ok) throw new Error(`The source SiteProject is invalid: ${validated.diagnostics.map(({ path, message }) => `${path}: ${message}`).join("; ")}`);
  const inputs = {
    composerConfig, pack,
    packIdentity: await resolveAuthoringPackIdentity({ composerConfig, pack, packIdentity: options.packIdentity }),
    renderer: await resolveAuthoringRendererIdentity({ composerConfig }),
    ...(options.publicFiles ? { publicFiles: options.publicFiles } : {}),
  };
  const snapshot = await captureAuthoringWorkspace(inputs);
  const policy: SourceStructurePolicy = { version: 1, workspaceId: snapshot.workspaceId, project: validated.project, templatePolicy: {} };
  // A capture needs a ready selected workspace with coherent provider tokens;
  // browser journals are checked separately before the source editor mounts.
  // A store writer holding its mutation lock is busy, not pending recovery:
  // wait for it briefly, then report busy so the caller keeps its input.
  const recovery = async () => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return (await captureAuthoringWorkspace(inputs)).workspaceId === policy.workspaceId ? "clear" as const : "unknown" as const;
      } catch (error) {
        if (!isMutationLockHeld(error)) return "unknown" as const;
        if (attempt >= RECOVERY_LOCK_ATTEMPTS) {
          throw Object.assign(new Error("Another save is still writing. Retry after it finishes.", { cause: error }), { code: "authoring-busy" });
        }
        await new Promise(resolve => setTimeout(resolve, RECOVERY_LOCK_WAIT_MS));
      }
    }
  };
  const comparison = compareSourceStructure({ ...inputs, snapshot, policy, recovery: await recovery() });
  if (comparison.status === "blocked") throw new Error(`Source preflight blocked (${comparison.reason}).`);
  if (comparison.status === "drift") {
    throw new Error(`The saved workspace differs from site-project.json in ${comparison.changed.length} structural records (${comparison.changed.slice(0, 5).join(", ")}). Regenerate the host's CMS from source before editing.`);
  }
  return { policy, approvedFingerprint: comparison.fingerprint, recovery, createLimits: sourceCreationLimits(validated.project) };
}
