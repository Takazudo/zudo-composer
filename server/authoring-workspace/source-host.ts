import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonValue, TrustedComponentPack } from "@zudo-composer/component-contract";
import type { ResolvedComposerConfig } from "../config/config";
import type { ResolvedComponentPack } from "../../plugins/component-pack.mjs";
import type { SiteProject } from "../../src/site-project/model/types";
import { validateSiteProject } from "../../src/site-project/model/validation";
import { pageMetadataProblems } from "../../src/site-project/page-head";
import { captureAuthoringWorkspaceState, resolveAuthoringPackIdentity, resolveAuthoringRendererIdentity, type AuthoringPublicFile } from "./capture";
import { authoringWorkspaceRecovery } from "./recovery";
import { compareCapturedStructure, type SourceStructurePolicy } from "./source-policy";
import { sourceCreationLimits } from "./source-limits";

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
  const { site, pageMetadata } = composerConfig.hostDocument;
  const problems = pageMetadataProblems(validated.project, pageMetadata);
  if (problems.length) throw new Error(`hostDocument.pageMetadata does not fit the site: ${problems.join(" ")}`);
  const templatePolicy = JSON.parse(JSON.stringify({ site, pageMetadata })) as JsonValue;
  const inputs = {
    composerConfig, pack,
    packIdentity: await resolveAuthoringPackIdentity({ composerConfig, pack, packIdentity: options.packIdentity }),
    renderer: await resolveAuthoringRendererIdentity({ composerConfig }),
    ...(options.publicFiles ? { publicFiles: options.publicFiles } : {}),
  };
  const snapshot = await captureAuthoringWorkspaceState(inputs);
  const policy: SourceStructurePolicy = { version: 1, workspaceId: snapshot.workspaceId, project: validated.project, templatePolicy };
  // Browser journals are checked separately before the source editor mounts.
  const recovery = () => authoringWorkspaceRecovery({ composerConfig, workspaceId: policy.workspaceId });
  const comparison = compareCapturedStructure({ ...inputs, snapshot, policy, recovery: await recovery() });
  if (comparison.status === "blocked") throw new Error(`Source preflight blocked (${comparison.reason}).`);
  if (comparison.status === "drift") {
    throw new Error(`The saved workspace differs from site-project.json in ${comparison.changed.length} structural records (${comparison.changed.slice(0, 5).join(", ")}). Regenerate the host's CMS from source before editing.`);
  }
  return { policy, approvedFingerprint: comparison.fingerprint, recovery, createLimits: sourceCreationLimits(validated.project, pageMetadata) };
}
