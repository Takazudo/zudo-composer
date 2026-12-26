import { createUuidIdFactory } from "../../shared/id-factory";
import type { IdFactory } from "../../shared/id-factory";
import {
  ASSET_SCHEMA_VERSION,
  validateAssetRecord,
  assetVersionUrl,
  assetAuthoringUrl,
} from "../model";
import type { AssetRecord, AssetType, AssetVersion, AssetFolder } from "../model";
import type { AssetSummary } from "./types";

const defaultAssetIdFactory = createUuidIdFactory();

export interface CreateAssetRecordInput {
  fileName: string;
  mimeType: AssetType;
  byteLength: number;
  checksum: string;
  folderId?: string | null;
  note?: string;
}

export interface CreateAssetRecordOptions {
  id?: string;
  timestamp?: string;
  idFactory?: IdFactory;
  now?: () => string;
}

/** Build a detached canonical metadata record from upload metadata. */
export function createAssetRecord(
  input: CreateAssetRecordInput,
  options: CreateAssetRecordOptions = {},
): AssetRecord {
  const id = options.id ?? (options.idFactory ?? defaultAssetIdFactory)("assets");
  const timestamp = options.timestamp ?? options.now?.() ?? new Date().toISOString();
  const version: AssetVersion = { id: input.checksum, checksum: input.checksum, mimeType: input.mimeType,
    byteLength: input.byteLength, url: assetVersionUrl(input.checksum, input.mimeType), createdAt: timestamp };
  const document: AssetRecord["document"] = {
    schemaVersion: ASSET_SCHEMA_VERSION,
    id,
    fileName: input.fileName,
    folderId: input.folderId ?? null,
    note: input.note ?? "",
    state: "active",
    currentVersionId: version.id,
    versions: [version],
  };
  const record = { id, revision: 1, createdAt: timestamp, updatedAt: timestamp, document };
  const validation = validateAssetRecord(record);
  if (!validation.ok) throw new TypeError(validation.issue.message);
  return validation.value;
}

export function summarizeAsset(record: AssetRecord): AssetSummary {
  const version = currentAssetVersion(record);
  return {
    id: record.id,
    fileName: record.document.fileName,
    mimeType: version.mimeType,
    byteLength: version.byteLength,
    checksum: version.checksum,
    versionId: version.id,
    url: version.url,
    authoringUrl: assetAuthoringUrl(record.id),
    folderId: record.document.folderId,
    note: record.document.note,
    state: record.document.state,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function currentAssetVersion(record: AssetRecord): AssetVersion {
  const version = record.document.versions.find(({ id }) => id === record.document.currentVersionId);
  if (!version) throw new TypeError("Assets current version is missing.");
  return version;
}

/**
 * The folders with `folder` moved to position `index` among the active folders
 * of its parent. Null when that position does not exist.
 */
export function placeAssetFolder(folders: readonly AssetFolder[], folder: AssetFolder, index: number): AssetFolder[] | null {
  const placed = folders.filter(({ id }) => id !== folder.id);
  const siblings = placed.filter((item) => item.parentId === folder.parentId && item.state === "active");
  if (!Number.isSafeInteger(index) || index < 0 || index > siblings.length) return null;
  const before = siblings[index];
  placed.splice(before ? placed.indexOf(before) : placed.length, 0, folder);
  return placed;
}

/** Display segments only; providers never accept or use this as a disk path. */
export function assetFolderPath(folders: readonly AssetFolder[], folderId: string | null): readonly string[] {
  const result: string[] = [];
  const visited = new Set<string>();
  while (folderId !== null) {
    const folder = folders.find(({ id }) => id === folderId);
    if (!folder || visited.has(folderId)) throw new TypeError("Assets folder path is missing or cyclic.");
    visited.add(folderId); result.unshift(folder.name); folderId = folder.parentId;
  }
  return result;
}

/** Newest updated Assets first; equal timestamps use ascending id order. */
export function compareAssetSummariesNewestFirst(
  a: Pick<AssetSummary, "id" | "updatedAt">,
  b: Pick<AssetSummary, "id" | "updatedAt">,
): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
