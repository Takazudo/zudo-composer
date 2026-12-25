// The files of a project: what its library holds, which the editor can change,
// and what the site serves from its own source code, which is only shown.

import { formatIntent } from "../../app/route-intents";
import { assetFolderPath, assetKindForMime, type AssetDocument, type AssetFolder, type AssetProvider, type AssetSummary, type SiteFile } from "../../assets";
import { ASSET_KIND_LABELS } from "../../assets/model/presentation";
import { fileTypeLabel, isAssetImage } from "./assets-format";

interface FileFacts {
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  readonly byteLength: number;
  /** Where this browser reads it; empty when it cannot. */
  readonly url: string;
  readonly updatedAt: string;
}

export interface LibraryFile extends FileFacts {
  readonly kind: "library";
  readonly record: AssetSummary;
}

export interface SourceFile extends FileFacts {
  readonly kind: "site";
  /** Below the host's public directory. */
  readonly path: string;
}

export type ProjectFile = LibraryFile | SourceFile;

export type FileScope = "all" | "used" | "unused" | "trash" | "site" | "unfiled" | `folder:${string}`;
export type FileKind = "all" | "images" | "files";
export type FileOrder = "library" | "name" | "size" | "uses" | "updated";

export const SCOPE_NAMES: Readonly<Record<string, string>> = { all: "All assets", used: "In use", unused: "Unused", trash: "Trash", site: "Site files", unfiled: "Unfiled" };
export const FILE_ORDERS: Readonly<Record<FileOrder, string>> = { library: "Library order", name: "Name", size: "File size", uses: "Most used", updated: "Newest" };

export const libraryKey = (assetId: string) => `asset:${assetId}`;
export const siteKey = (path: string) => `site:${path}`;

/** The address of one file, or of Assets itself. */
export function fileHref(providerId: string, key?: string | null): string {
  if (!key) return "/assets";
  return formatIntent(key.startsWith("site:") ? { route: "assets", file: key.slice(5) } : { route: "assets", providerId, assetId: key.slice(6) });
}

/** Newest first, then the site's own files, as the library lists them. */
export function projectFiles(records: readonly AssetSummary[], site: readonly SiteFile[], readable: (url: string) => string): readonly ProjectFile[] {
  return [
    ...[...records].sort((left, right) => (left.createdAt === right.createdAt ? 0 : left.createdAt < right.createdAt ? 1 : -1)).map((record): LibraryFile => ({
      kind: "library", key: libraryKey(record.id), name: record.fileName, mimeType: record.mimeType, byteLength: record.byteLength, url: readable(record.url), updatedAt: record.updatedAt, record,
    })),
    ...site.map((file): SourceFile => ({
      kind: "site", key: siteKey(file.path), name: file.path.slice(file.path.lastIndexOf("/") + 1), mimeType: file.mimeType, byteLength: file.byteLength, url: file.url, updatedAt: file.updatedAt, path: file.path,
    })),
  ];
}

export const isTrashed = (file: ProjectFile): boolean => file.kind === "library" && file.record.state === "trash";

/** Where this browser reads a version of a file, or nothing when its bytes are not at hand. */
export function readableAddress(provider: Pick<AssetProvider, "previewUrl">, url: string): string {
  try { return provider.previewUrl?.(url) ?? url; } catch { return ""; }
}

export interface FileVersion {
  readonly id: string;
  readonly mimeType: string;
  readonly byteLength: number;
  readonly createdAt: string;
  /** Where this browser reads it; empty when it cannot. */
  readonly url: string;
  readonly checksum?: string;
  readonly current: boolean;
  /** Counted from the first one. */
  readonly number: number;
}

/** The current version, then the earlier ones from new to old. Without the library's record of them only the current one is known. */
export function fileVersions(file: ProjectFile, stored: AssetDocument | undefined, readable: (url: string) => string): readonly FileVersion[] {
  if (file.kind === "site") return [{ id: file.key, mimeType: file.mimeType, byteLength: file.byteLength, createdAt: file.updatedAt, url: file.url, current: true, number: 1 }];
  const versions = stored?.versions ?? [{ id: file.record.versionId, mimeType: file.record.mimeType, byteLength: file.byteLength, checksum: file.record.checksum, createdAt: file.record.createdAt, url: file.record.url }];
  const rows = [...versions].sort((left, right) => (left.createdAt === right.createdAt ? 0 : left.createdAt < right.createdAt ? -1 : 1))
    .map((version, at): FileVersion => ({ ...version, url: readable(version.url), current: version.id === file.record.versionId, number: at + 1 })).reverse();
  return [...rows.filter(({ current }) => current), ...rows.filter(({ current }) => !current)];
}

export interface FolderRow {
  readonly folder: AssetFolder;
  readonly depth: number;
}

/** The folders in use as a tree, in the order the library keeps them. */
export function folderRows(folders: readonly AssetFolder[]): readonly FolderRow[] {
  const rows: FolderRow[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const folder of subfolders(folders, parentId)) { rows.push({ folder, depth }); visit(folder.id, depth + 1); }
  };
  visit(null, 0);
  return rows;
}

export function subfolders(folders: readonly AssetFolder[], parentId: string | null): readonly AssetFolder[] {
  return folders.filter((folder) => folder.state === "active" && folder.parentId === parentId);
}

export function folderOf(file: ProjectFile, folders: readonly AssetFolder[]): AssetFolder | undefined {
  return file.kind === "library" ? folders.find(({ id }) => id === file.record.folderId) : undefined;
}

/** Where the file is kept, in words. */
export function placeName(file: ProjectFile, folders: readonly AssetFolder[]): string {
  if (file.kind === "site") return SCOPE_NAMES.site!;
  return folderOf(file, folders) ? assetFolderPath(folders, file.record.folderId).join(" / ") : SCOPE_NAMES.unfiled!;
}

/** The list the file is found in without any filter. */
export function homeScope(file: ProjectFile): FileScope {
  if (file.kind === "site") return "site";
  return isTrashed(file) ? "trash" : file.record.folderId === null ? "unfiled" : `folder:${file.record.folderId}`;
}

/** `uses` answers undefined while nobody knows yet; such a file is neither in use nor unused. */
export function inScope(file: ProjectFile, scope: FileScope, uses: (file: ProjectFile) => number | undefined): boolean {
  if (scope === "trash" || isTrashed(file)) return scope === "trash" && isTrashed(file);
  switch (scope) {
    case "all": return true;
    case "used": return (uses(file) ?? 0) > 0;
    case "unused": return uses(file) === 0;
    case "site": return file.kind === "site";
    case "unfiled": return file.kind === "library" && file.record.folderId === null;
    default: return file.kind === "library" && file.record.folderId === scope.slice(7);
  }
}

export interface FileFilter {
  readonly scope: FileScope;
  readonly query: string;
  readonly kind: FileKind;
  readonly order: FileOrder;
}

const byName = new Intl.Collator(undefined, { numeric: true });
const ORDERS: Readonly<Record<FileOrder, ((left: ProjectFile, right: ProjectFile, uses: (file: ProjectFile) => number) => number) | null>> = {
  library: null,
  name: (left, right) => byName.compare(left.name, right.name),
  size: (left, right) => right.byteLength - left.byteLength,
  uses: (left, right, uses) => uses(right) - uses(left),
  updated: (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
};

/** The files left by the open folder, the search and the kind, in the chosen order. */
export function listFiles(files: readonly ProjectFile[], folders: readonly AssetFolder[], { scope, query, kind, order }: FileFilter, uses: (file: ProjectFile) => number | undefined): readonly ProjectFile[] {
  const text = query.trim().toLocaleLowerCase();
  const words = (file: ProjectFile) => [
    file.kind === "site" ? file.path : `${file.name} ${file.record.note}`, folderOf(file, folders) ? placeName(file, folders) : "",
    fileTypeLabel(file.mimeType, file.name), ASSET_KIND_LABELS[assetKindForMime(file.mimeType)?.kind ?? (isAssetImage(file) ? "image" : "document")],
  ].join(" ").toLocaleLowerCase();
  const rows = files.filter((file) => inScope(file, scope, uses) && (kind === "all" || isAssetImage(file) === (kind === "images")) && (text === "" || words(file).includes(text)));
  const compare = ORDERS[order];
  return compare ? rows.sort((left, right) => compare(left, right, (file) => uses(file) ?? 0)) : rows;
}
