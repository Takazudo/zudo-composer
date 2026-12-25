import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { resolveComponentPack } from "../../plugins/component-pack.mjs";
import { createModuleEvaluator } from "../module-evaluator.mjs";
import { loadHostConfig } from "../host-context.mjs";
import { fileDigest } from "../site-project-local/file-values";
import { collectPackSourceGraph } from "../site-project-local/pack-source-graph";
import { enforceComputedLoadBoundary } from "../site-project-local/load-boundary";
import type { ResolvedComposerConfig } from "../config/config";
import type { ContentValidationPolicy } from "../../src/content/validation";
export interface ContentValidationIdentity { id: string; version: string; module: string; digest: string }
interface PolicyEpoch { digest: string; policy?: Promise<ContentValidationPolicy> }
export async function contentValidationIdentity(config: ResolvedComposerConfig): Promise<ContentValidationIdentity | undefined> {
  return (await policySource(config))?.identity;
}
async function policySource(config: ResolvedComposerConfig): Promise<{ identity: ContentValidationIdentity; readsOtherFiles: boolean } | undefined> {
  if (!config.contentValidation) return undefined;
  const entry = resolveComponentPack(config.workspaceRoot, config.contentValidation.module).entryPath;
  const graph = await collectPackSourceGraph({ hostRoot: config.workspaceRoot, entryPath: entry, sourceModules: [], extraRoots: [config.configPath], attestExternalFiles: true });
  enforceComputedLoadBoundary(graph);
  const files = await Promise.all((graph.attestedFiles ?? []).map(async path => [relative(config.workspaceRoot, path), await fileDigest(path)]));
  if (!files.length) throw new Error("Content policy graph is unavailable.");
  files.sort(([a], [b]) => a!.localeCompare(b!));
  const digest = createHash("sha256").update(JSON.stringify({ policy: config.contentValidation, files, dependencies: graph.dependencies })).digest("hex");
  return { identity: { ...config.contentValidation, digest }, readsOtherFiles: graph.readsOtherFiles === true };
}
export async function loadContentValidation(config: ResolvedComposerConfig): Promise<ContentValidationPolicy | undefined> {
  const source = await policySource(config), identity = source?.identity;
  // Native ESM caches bare dependencies across Vite evaluator instances.
  // A new loader must not attest changed bytes while executing old exports.
  const epochKey = Symbol.for("zudo-composer.content-validation-epochs.v2");
  const state = globalThis as typeof globalThis & { [key: symbol]: Map<string, PolicyEpoch> | undefined };
  const epochs = state[epochKey] ??= new Map<string, PolicyEpoch>();
  const root = await realpath(config.workspaceRoot), digest = JSON.stringify(identity ?? null);
  const epoch = epochs.get(root) ?? { digest };
  if (epoch.digest !== digest) throw new Error("Content validation source changed in this process. Restart authoring before loading a new policy.");
  epochs.set(root, epoch);
  if (!identity) return undefined;
  if (source!.readsOtherFiles) return evaluatePolicy(config, identity);
  // One epoch runs one policy, so its module needs evaluating only once.
  epoch.policy ??= evaluatePolicy(config, identity).catch((error: unknown) => { delete epoch.policy; throw error; });
  return epoch.policy;
}
async function evaluatePolicy(config: ResolvedComposerConfig, identity: ContentValidationIdentity): Promise<ContentValidationPolicy> {
  const entry = resolveComponentPack(config.workspaceRoot, identity.module).entryPath;
  const module = await createModuleEvaluator(config.workspaceRoot)(entry);
  if (typeof module.validateContentField !== "function") throw new Error("Content policy must export validateContentField.");
  const assertCurrent = async () => {
    if (JSON.stringify(await contentValidationIdentity(config)) !== JSON.stringify(identity)) throw new Error("Content validation source changed. Restart authoring and review again.");
  };
  await assertCurrent();
  return { identity: identity.digest, validateContentField: module.validateContentField as ContentValidationPolicy["validateContentField"], assertCurrent };
}
/** Resolve only the host config, without loading a pack or touching authored data. */
export async function hostContentValidationConfig(workspaceRoot: string): Promise<ResolvedComposerConfig | undefined> {
  try { await lstat(join(workspaceRoot, "zudo-composer.config.ts")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  return loadHostConfig(workspaceRoot);
}
export async function loadHostContentValidation(workspaceRoot: string): Promise<ContentValidationPolicy | undefined> {
  const config = await hostContentValidationConfig(workspaceRoot);
  return config ? loadContentValidation(config) : undefined;
}
