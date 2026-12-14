import type { JsonValue } from "@zudo-composer/component-contract";
import type { VersionedAssetStore } from "../../assets/library";
import { verifyAssetLockIntegrity } from "../../assets/references";
import type { ComponentCatalog } from "../../composer/model/types";
import type { StagedRelease } from "../../site-project/api/types";
import { validateReleaseToolchain, validateStagedRelease } from "../../site-project/api/validation";
import { compileSiteProject, type SiteBuildPlan } from "../../site-project/compiler";
import { canonicalStringifyJson, serializeSiteProject } from "../../site-project/model/canonical";
import type { SiteProject } from "../../site-project/model/types";
import { validateSiteProject } from "../../site-project/model/validation";

interface StagedPreviewInputs {
  project: SiteProject;
  stage: StagedRelease;
  /** The local release service's current protocol-2 describe response field. */
  toolchain: unknown;
  catalog: ComponentCatalog;
  assetStore?: Pick<VersionedAssetStore, "provider" | "resolveVersion" | "pinManifest">;
}

const canonical = (value: unknown) => canonicalStringifyJson(value as JsonValue);
async function hash(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Compile only the retained revision. Mutable provider heads can legitimately have advanced. */
export async function compileStagedPreview(inputs: StagedPreviewInputs): Promise<SiteBuildPlan> {
  const { catalog, assetStore } = inputs;
  const { project, stage, toolchain } = structuredClone({
    project: inputs.project, stage: inputs.stage, toolchain: inputs.toolchain,
  });
  if (!validateStagedRelease(stage) || !validateReleaseToolchain(toolchain) ||
      canonical(toolchain) !== canonical(stage.toolchain)) {
    throw new Error("The staged compiler or component pack is unavailable. Inspect the stage again.");
  }
  const { packId, packVersion, contractVersion } = catalog.pack;
  if (canonical(toolchain.componentPack) !== canonical({ packId, packVersion, contractVersion })) {
    throw new Error("The installed component catalog differs from this stage.");
  }
  const validated = validateSiteProject(project, { componentPack: catalog.pack });
  const { revision, assetLock, buildId } = stage;
  if (!validated.ok || validated.project.id !== stage.projectId ||
      await hash(serializeSiteProject(validated.project)) !== revision ||
      await hash(canonical({ projectRevision: revision, assetLock, toolchain })) !== buildId) {
    throw new Error("The retained project or build inputs differ from the selected stage.");
  }
  if (assetLock && (!assetStore || assetStore.provider.id !== assetLock.providerId ||
      !await verifyAssetLockIntegrity(assetLock, assetStore))) {
    throw new Error("The exact staged asset versions could not be verified.");
  }
  const result = await compileSiteProject(validated.project, {
    policy: "release", componentCatalog: catalog, ...(assetLock ? { assetLock } : {}),
  });
  if (result.status === "blocked") {
    throw new Error("Staged preview blocked. " + result.diagnostics.map(issue => issue.message).join(" "));
  }
  return result.build;
}
