import { ASSET_KINDS, ASSET_MAX_BYTE_LENGTH, assetKindForMime, type AssetExtension, type AssetKind } from "../../assets/model";

export function isAssetImage(record: { readonly mimeType: string }): boolean {
  return record.mimeType.startsWith("image/");
}

/** A size as the editor says it. Pages written for visitors use `assetByteLabel`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export interface AssetPixelSize {
  readonly width: number;
  readonly height: number;
}

export function formatPixelSize({ width, height }: AssetPixelSize): string {
  return `${width} × ${height}`;
}

/** The type as people know it: the extension, in capitals. */
export function fileTypeLabel(mimeType: string, name = ""): string {
  return (assetKindForMime(mimeType)?.extension ?? /\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? mimeType.slice(mimeType.indexOf("/") + 1)).toUpperCase();
}

export const FILE_LIMIT = `${ASSET_MAX_BYTE_LENGTH / 1024 ** 2} MB`;

const SPELLED: Readonly<Partial<Record<AssetExtension, string>>> = { jpg: "JPEG", webp: "WebP" };
function typeNames(only?: AssetKind): string {
  const names = Object.values(ASSET_KINDS).filter(({ kind }) => only === undefined || kind === only).map(({ extension }) => SPELLED[extension] ?? extension.toUpperCase());
  return `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** The types the library takes, for a sentence. */
export const FILE_TYPES = typeNames();
export const IMAGE_TYPES = typeNames("image");
