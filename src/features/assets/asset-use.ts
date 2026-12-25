import type { AssetSummary } from "../../assets";
import type { ContentAssetUse } from "../../content";

/** A fresh use of the file, before the place that shows it says anything about it. */
export function freshUse(kind: ContentAssetUse["kind"], providerId: string, file: Pick<AssetSummary, "id" | "versionId" | "fileName">): ContentAssetUse {
  const asset = { providerId, assetId: file.id, versionId: file.versionId };
  switch (kind) {
    case "image": return { kind, asset, alt: "", decorative: false, caption: "" };
    case "link": return { kind, asset, label: file.fileName };
    case "download": return { kind, asset, label: file.fileName, showSize: true, showType: true };
    case "card": return { kind, asset, title: file.fileName, description: "" };
  }
}
