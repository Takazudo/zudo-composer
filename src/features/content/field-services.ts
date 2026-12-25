import { assetAuthoringUrl, type AssetProvider, type AssetSummary } from "../../assets";
import type { ContentEntryRef, ContentRecordRef } from "../../content/model";

type ContentAssetSummary = Partial<Pick<AssetSummary, "versionId">> & Pick<AssetSummary, "id" | "fileName" | "mimeType" | "byteLength" | "url" | "authoringUrl" | "createdAt" | "state">;
export type ContentAssetCatalogItem = Omit<ContentAssetSummary, "id"> & { providerId: string; assetId: string; label: string };
export interface ContentAssetCatalogSource { descriptor: { id: string; label: string }; store: { list(): Promise<readonly ContentAssetSummary[]>; get?: AssetProvider["store"]["get"] } }

export interface ReferenceEntry {
  readonly ref: ContentEntryRef;
  readonly label: string;
  /** Visitors do not see it yet. */
  readonly draft: boolean;
}

/** What a field control needs to know beyond its own value. */
export interface FieldControlServices {
  /** The Entries a reference may name, in list order. Read in a computed, it follows the project. */
  references(target: ContentRecordRef): readonly ReferenceEntry[];
  /** The files a field may show, with `selected` at the version it was chosen at. */
  assetAssets(selected?: { providerId: string; assetId: string; versionId?: string }): Promise<ContentAssetCatalogItem[]>;
}

export async function readAssetCatalog(provider: ContentAssetCatalogSource | undefined, selected?: { providerId: string; assetId: string; versionId?: string }): Promise<ContentAssetCatalogItem[]> {
  if (!provider) throw new Error("Files are unavailable here.");
  const { store, descriptor } = provider;
  const assets = [...await store.list()];
  if (selected?.versionId && descriptor.id === selected.providerId && store.get) {
    const index = assets.findIndex(item => item.id === selected.assetId);
    const listed = assets[index];
    if (listed && listed.versionId !== selected.versionId) {
      const result = await store.get(selected.assetId);
      if (result.status === "loaded" && result.record.id === selected.assetId) {
        const version = result.record.document.versions.find(item => item.id === selected.versionId);
        if (version) assets[index] = { ...listed, versionId: version.id, byteLength: version.byteLength,
          mimeType: version.mimeType, url: version.url, authoringUrl: assetAuthoringUrl(listed.id, version.id) };
      }
    }
  }
  return assets.map((asset) => ({
    providerId: descriptor.id, assetId: asset.id, label: asset.fileName, ...(asset.versionId && /^[a-f0-9]{64}$/.test(asset.versionId) ? { versionId: asset.versionId } : {}),
    fileName: asset.fileName, mimeType: asset.mimeType, byteLength: asset.byteLength,
    url: asset.url, authoringUrl: asset.authoringUrl, createdAt: asset.createdAt, state: asset.state,
  }));
}
