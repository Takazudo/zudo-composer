import type { InlineConfig, ViteDevServer } from "vite";
import type { ResolvedComposerConfig } from "zudo-composer/config";

export const OPTIMIZE_DEPS_EXCLUDE: readonly string[];

export function loadHostConfig(workspaceRoot: string, env?: Record<string, string | undefined>): Promise<ResolvedComposerConfig>;

export interface ComposerDevServerOptions {
  /** Resolve the current host session and authorize each local admin page operation. */
  adminPageService?: import("zudo-composer/config").AdminPageService;
  /** Host trash authority. Defaults to `localTrashAuthorizer`: one workspace, and no host file names the asset. */
  authorizeTrash?: import("zudo-composer/authoring").SourceTrashHost["authorizeTrash"];
  /** Trusted source-owned policy. Recovery is checked on the server at each save. */
  sourceContent?: Pick<import("zudo-composer/authoring").SourceContentHost, "policy" | "approvedFingerprint" | "recovery" | "createLimits">;
  /** Resolve the authenticated local editor independently of the MCP grant. */
  proposalReview?: import("./mcp/editor-review.mjs").ResolveEditor;
  nativeProposalReview?: import("./mcp/editor-review.mjs").NativeProposalReview;
  workspaceRoot?: string;
  env?: Record<string, string | undefined>;
  port?: number;
  host?: string | boolean;
  strictPort?: boolean;
}

export function resolveComposerDevConfig(
  options?: ComposerDevServerOptions,
): Promise<{ composerConfig: ResolvedComposerConfig; inlineConfig: InlineConfig }>;

export function startComposerDevServer(
  options?: ComposerDevServerOptions,
): Promise<{ server: ViteDevServer; composerConfig: ResolvedComposerConfig }>;

/** Check core package resources without loading host configuration or opening project storage. */
export function inspectComposerInstallation():
  | { readonly status: "ready" }
  | { readonly status: "unavailable"; readonly resources: readonly string[] };
