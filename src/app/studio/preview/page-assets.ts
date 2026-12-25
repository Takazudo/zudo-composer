import type { LiveAssetReferenceResolver } from "../../../assets/references";
import type { ComponentCatalog, CompositionDocument } from "../../../composer/model/types";
import { resolveCompositionAsset } from "../../../site-project/assets/impact";
import type { SiteCompiledRouteComposition } from "../../../site-project/compiler";

/** The page with the files a release would lock now. While one of them is missing, every file keeps its authoring address. */
export async function pinPageAssets(composition: SiteCompiledRouteComposition, catalog: ComponentCatalog, resolver: LiveAssetReferenceResolver): Promise<SiteCompiledRouteComposition> {
  const { document, linkedSource } = composition;
  const identity = { providerId: resolver.store?.provider.id, preservePinnedUrls: true };
  const refs = [document, ...(linkedSource ? [linkedSource.document] : [])].flatMap((source) => resolveCompositionAsset(source, catalog, identity).index.references.map(({ ref }) => ref));
  if (!refs.length) return composition;
  const result = await resolver.resolve(refs);
  if (result.status === "blocked") return composition;
  const pin = (source: CompositionDocument) => resolveCompositionAsset(source, catalog, { lock: result.lock }).document;
  return { ...composition, document: pin(document), ...(linkedSource ? { linkedSource: { ...linkedSource, document: pin(linkedSource.document) } } : {}) };
}
