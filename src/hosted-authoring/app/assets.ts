// The hosted editor's Assets library: the app's own file-provider asset store, pointed at the authoring server's
// `<base>/providers/assets`, with the site's own public files (listed when the editor was built) beside the uploads.
import { fileProviderAssetProvider, type AssetFileProvider } from "../../assets";
import type { AssetFileProviderConfig } from "../../assets/storage/file-provider/types";
import type { SiteFileList } from "../../assets/library";
import { ASSET_MAX_BYTE_LENGTH } from "../../assets/model/types";
import { authoringFetch } from "../../shared/authoring-fetch";
import { HOSTED_ASSET_HEADERS } from "../asset-protocol";

export function hostedAssetConfig(authoringBase: string): AssetFileProviderConfig {
  return {
    assetEndpoint: `${authoringBase.replace(/\/+$/, "")}/providers/assets`,
    // The session cookie is the hosted credential; the dev server's capability header is sent but not needed.
    capability: "hosted",
    capabilityHeader: HOSTED_ASSET_HEADERS.capability,
    assetMaxBodyBytes: ASSET_MAX_BYTE_LENGTH,
    assetOperationHeader: HOSTED_ASSET_HEADERS.operation,
    assetFileNameHeader: HOSTED_ASSET_HEADERS.fileName,
    assetRecordIdHeader: HOSTED_ASSET_HEADERS.recordId,
    assetMetadataHeader: HOSTED_ASSET_HEADERS.metadata,
  };
}

/** Whether the server keeps uploads: one that does not answers the library's first request with a 404. Undefined when it cannot be asked right now. */
export async function keepsUploads(authoringBase: string, fetchImpl: typeof fetch = authoringFetch): Promise<boolean | undefined> {
  const { assetEndpoint, assetOperationHeader } = hostedAssetConfig(authoringBase);
  const response = await fetchImpl(assetEndpoint, { method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "content-type": "application/json", [assetOperationHeader]: "initialize" }, body: "{}" }).catch(() => null);
  void response?.body?.cancel();
  return response?.ok ? true : response?.status === 404 ? false : undefined;
}

export function hostedAssets(authoringBase: string, siteFiles: SiteFileList, fetchImpl: typeof fetch = authoringFetch): AssetFileProvider | null {
  return fileProviderAssetProvider(hostedAssetConfig(authoringBase), { fetch: fetchImpl, siteFiles: async () => siteFiles }) ?? null;
}
