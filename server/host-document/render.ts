import { validateAssetPinManifest, type AssetVersionPin } from "../../src/assets/model";
import type { SiteCompiledRoute } from "../../src/site-project/compiler/types";
import type { SiteProject } from "../../src/site-project/model/types";
import { renderedRoute } from "../../src/site-project/rendered/targets";
import type { HostDocumentIdentity, HostDocumentPreview, HostDocumentRenderer, HostDocumentTarget } from "./types";

/** The route and its targets for a host's own code, which gets copies: the compiled route is kept for the next request. */
export function hostRoute(route: SiteCompiledRoute): { route: SiteCompiledRoute; targets: HostDocumentTarget[] } {
  return renderedRoute(structuredClone(route));
}
export function hostDocumentTargets(route: SiteCompiledRoute): HostDocumentTarget[] {
  return hostRoute(route).targets;
}

/** Project the capture lock without provider metadata, names or mutable head pointers. */
export function rendererAssetPins(source: readonly AssetVersionPin[]) {
  const pins = source.map(({ providerId, assetId, versionId, checksum, byteLength, mimeType, url }) =>
    ({ providerId, assetId, versionId, checksum, byteLength, mimeType, url }));
  if (!validateAssetPinManifest({ schemaVersion: 1, pins })) throw new Error("Invalid renderer asset pins.");
  return pins;
}

/** One page as the host's own renderer draws it, with every component's elements marked for the editor. */
export async function renderHostDocument(renderer: HostDocumentRenderer, route: SiteCompiledRoute, identity: HostDocumentIdentity, project?: SiteProject, assetPins: readonly AssetVersionPin[] = []): Promise<HostDocumentPreview> {
  if (identity.pathname !== route.pathname) throw new Error("Document route identity differs from the compiled route.");
  const { route: rendered, targets } = hostRoute(route);
  const html = await renderer.renderDocument({ purpose: "preview", assetPins: rendererAssetPins(assetPins), route: rendered, identity, targets, ...(project ? { project: structuredClone(project) } : {}) });
  if (typeof html !== "string" || !/<\/body\s*>/i.test(html)) throw new Error("Host renderer must return a complete HTML document with a body.");
  return { identity, targets, html };
}
