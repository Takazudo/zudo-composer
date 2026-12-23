import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import type { ResolvedComposerConfig } from "../config/config";
import type { ResolvedComponentPack } from "../../plugins/component-pack.mjs";
import type { SiteProject } from "../../src/site-project/model/types";
import { validateSiteProject } from "../../src/site-project/model/validation";
import { captureAuthoringWorkspace, resolveAuthoringPackIdentity, resolveAuthoringRendererIdentity, type AuthoringPublicFile } from "./capture";
import { compareSourceStructure, type SourceStructurePolicy } from "./source-policy";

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
 * Blank-draft capacity per collection model: only collections every Mapping
 * lists without conditions or pins, sorted and limited, can grow, up to the
 * smallest such limit. Source code owns every other page.
 */
export function sourceCreationLimits(project: SiteProject): Record<string, number> {
  const limits: Record<string, number> = {};
  const provider = project.providers.content.find(row => row.id === "content-filesystem");
  if (!provider) return limits;
  const mappings = project.providers.mappings.flatMap(row => row.records.map(record => record.document));
  for (const { id, document } of provider.models) {
    if (document.kind !== "collection") continue;
    const uses = mappings.filter(mapping => mapping.contentModel.providerId === provider.id && mapping.contentModel.recordId === id);
    if (!uses.length) continue;
    const limit = Math.min(...uses.map(({ mode }) => {
      if (mode.kind !== "collection") return 0;
      const { conditions, pins, limit, sort } = mode.query;
      return conditions.length || pins.length || !sort.length || !Number.isSafeInteger(limit) ? 0 : limit;
    }));
    if (limit > 1) limits[id] = limit;
  }
  return limits;
}

/**
 * Open a source-authority host whose structure is its generated SiteProject:
 * the committed `site-project.json` is the reviewed structure, and only Content
 * values may differ in the saved workspace. Never seeds or rewrites a workspace.
 */
export async function openSiteProjectSource(options: SiteProjectSourceOptions): Promise<SiteProjectSourceBinding> {
  const { composerConfig, pack } = options;
  if (composerConfig.authoringAuthority !== "source" || !composerConfig.hostDocument) {
    throw new Error("A SiteProject source needs `authoringAuthority: \"source\"` and a hostDocument renderer.");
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
  const recovery = async () => {
    try {
      return (await captureAuthoringWorkspace(inputs)).workspaceId === policy.workspaceId ? "clear" as const : "unknown" as const;
    } catch {
      return "unknown" as const;
    }
  };
  const comparison = compareSourceStructure({ ...inputs, snapshot, policy, recovery: await recovery() });
  if (comparison.status === "blocked") throw new Error(`Source preflight blocked (${comparison.reason}).`);
  if (comparison.status === "drift") {
    throw new Error(`The saved workspace differs from site-project.json in ${comparison.changed.length} structural records (${comparison.changed.slice(0, 5).join(", ")}). Regenerate the host's CMS from source before editing.`);
  }
  return { policy, approvedFingerprint: comparison.fingerprint, recovery, createLimits: sourceCreationLimits(validated.project) };
}
