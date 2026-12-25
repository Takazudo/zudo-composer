import type { ComposerConfig } from "./config";

export declare function defineComposerConfig(config: ComposerConfig): ComposerConfig;

export type {
  ComposerConfig,
  ComposerConfigInput,
  ComposerConfigOverrides,
  ComposerPaths,
  ComposerRuntime,
  ResolvedComposerConfig,
  NativeEditingConfig,
  AssistantConfig,
  HostDocumentConfig,
  PageMetadataBinding,
  SiteHead,
  ContentValidationConfig,
} from "./config";
export type { ComposerSettingDefaults, ComposerSettings } from "./settings";
export type { RenderCapabilities } from "./render-capabilities";

export declare function checkRenderCapability(
  hostDocument: ComposerConfig["hostDocument"],
  capability: "overlay" | "occurrences" | "metadata",
): { status: "declared" } | {
  status: "unavailable";
  reason: "missing-renderer" | "undeclared" | "unsupported-version" | "unsupported-capability";
};
