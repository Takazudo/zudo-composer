import type { SiteCompiledRoute } from "../../src/site-project/compiler/types";
import type { RenderedTarget } from "../../src/site-project/rendered/targets";

export interface HostDocumentIdentity {
  workspaceId: string;
  revision: string;
  pathname: string;
  packId: string;
  packVersion: string;
  rendererId: string;
  rendererVersion: string;
  rendererDigest: string;
}
export type HostDocumentTarget = RenderedTarget;
export interface HostDocumentRenderInput {
  /** Exact referenced versions from the same capture. Never resolve a live head. */
  assetPins?: readonly import("../../src/assets/model").AssetVersionPin[];
  purpose?: "preview" | "visitor";
  route: SiteCompiledRoute;
  project?: import("../../src/site-project/model/types").SiteProject;
  identity: HostDocumentIdentity;
  targets: readonly HostDocumentTarget[];
}
/** Trusted host code, never model-generated source. Mark selectable elements with data-composer-target. */
export interface HostDocumentRenderer {
  renderDocument(input: HostDocumentRenderInput): string | Promise<string>;
}
export interface HostDocumentPreview {
  identity: HostDocumentIdentity;
  html: string;
  targets: readonly HostDocumentTarget[];
}
