import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  allocatePortablePaths, canonicalJson, checkPortablePath, DEFAULT_ASSET_MANIFEST_PATH, encodeAssetManifest, materializeTree,
  normalizeAssetManifest, snapshotManifestDigest,
  type AssetEntry, type CommittedPathAssignment, type JsonValue, type MaterializedTree, type PathAssignments, type SnapshotFile, type SnapshotManifestV1,
} from "@takazudo/zudo-artifacts-store";
import { ArtifactsSyncError, assertSyncable, classifyDataPath, inventoryDataRoot, type DataDomainLayout } from "./inventory";

/** The Composer-owned descriptor committed beside the data. */
export const SYNC_DESCRIPTOR_PATH = ".zudo-composer/sync.json";
export const DATA_PREFIX = "data";
export const SYNC_FORMAT = "zudo-composer/artifacts-sync";

export interface SyncDescriptorV1 {
  schema: typeof SYNC_FORMAT;
  version: 1;
  /** Domain directories relative to the data root, as captured. */
  layout: DataDomainLayout;
  /** Committed tree path -> logical data path, only where they differ. Sorted by tree path. */
  paths: [string, string][];
  /** Logical directories without any synced file beneath them. Sorted. */
  directories: string[];
}

/** One captured checkpoint, fully in memory. */
export interface CapturedData {
  manifest: SnapshotManifestV1;
  digest: string;
  files: Map<string, Uint8Array>;
  /** Asset id -> absolute path of the local immutable bytes. */
  assetSources: Map<string, string>;
  /** Sticky portable path assignments for the next capture (logical key -> committed path). */
  assignments: Map<string, CommittedPathAssignment>;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const encoder = new TextEncoder();
const MEDIA_TYPES: Record<string, string> = {
  avif: "image/avif", gif: "image/gif", jpeg: "image/jpeg", jpg: "image/jpeg", pdf: "application/pdf",
  png: "image/png", svg: "image/svg+xml", webp: "image/webp",
};

async function readNoFollow(path: string): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!after.isFile() || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new ArtifactsSyncError("integrity", `A data file changed while it was read: ${path}.`);
    return bytes;
  } finally { await handle.close(); }
}

/** Media types from the Assets catalog, keyed by version checksum. */
async function catalogMediaTypes(dataRoot: string, layout: DataDomainLayout): Promise<Map<string, string>> {
  const types = new Map<string, string>();
  let catalog: unknown;
  try { catalog = JSON.parse(await readFile(join(dataRoot, ...layout.assets.split("/"), "catalog.json"), "utf8")); } catch { return types; }
  const records = (catalog as { records?: unknown }).records;
  if (!Array.isArray(records)) return types;
  for (const record of records) {
    const versions = (record as { document?: { versions?: unknown } })?.document?.versions;
    if (!Array.isArray(versions)) continue;
    for (const version of versions as { checksum?: unknown; mimeType?: unknown }[]) {
      if (typeof version.checksum === "string" && typeof version.mimeType === "string" && version.mimeType) types.set(version.checksum, version.mimeType);
    }
  }
  return types;
}

function requireLogicalPath(path: string): void {
  if (path.normalize("NFC") !== path || (path as string & { isWellFormed(): boolean }).isWellFormed() === false) {
    throw new ArtifactsSyncError("unsupported-layout", `Artifacts sync needs NFC file names; rename ${JSON.stringify(path)} or save it again from the editor.`);
  }
}

/** Allocates portable tree paths, keeping earlier assignments for unchanged names. */
export function allocateTreePaths(logicalFiles: readonly string[], previous: PathAssignments): Map<string, CommittedPathAssignment> {
  const children = new Map<string, Set<string>>();
  for (const file of logicalFiles) {
    const segments = file.split("/");
    for (let depth = 0; depth < segments.length; depth += 1) {
      const parent = segments.slice(0, depth).join("/");
      let set = children.get(parent);
      if (!set) children.set(parent, set = new Set());
      set.add(segments.slice(0, depth + 1).join("/"));
    }
  }
  const committedDirectory = new Map<string, string>([["", DATA_PREFIX]]);
  const assignments = new Map<string, CommittedPathAssignment>();
  const parents = [...children.keys()].sort((a, b) => {
    const depth = (a ? a.split("/").length : 0) - (b ? b.split("/").length : 0);
    return depth || (a < b ? -1 : a > b ? 1 : 0);
  });
  for (const parent of parents) {
    const entries = [...children.get(parent)!].sort().map(key => ({ key, logicalPath: `${DATA_PREFIX}/${key}` }));
    const allocated = allocatePortablePaths({ parentPath: committedDirectory.get(parent)!, entries }, previous);
    for (const [key, assignment] of allocated) {
      assignments.set(key, assignment);
      if (children.has(key)) committedDirectory.set(key, assignment.path);
    }
  }
  return assignments;
}

/**
 * Reads the saved data root into an immutable checkpoint. Call it while
 * holding the authoring lease so no editor writes during the walk.
 */
export async function captureData(options: { dataRoot: string; layout: DataDomainLayout; previous?: PathAssignments }): Promise<CapturedData> {
  const { dataRoot, layout } = options;
  const inventory = await inventoryDataRoot(dataRoot, layout);
  assertSyncable(inventory.files);
  const stateFiles = inventory.files.filter(file => file.kind === "state").map(file => file.path);
  stateFiles.forEach(requireLogicalPath);
  inventory.directories.forEach(requireLogicalPath);
  const assignments = allocateTreePaths(stateFiles, options.previous ?? new Map());
  const files = new Map<string, Uint8Array>();
  const snapshotFiles: SnapshotFile[] = [];
  const paths: [string, string][] = [];
  for (const logical of stateFiles) {
    const committed = assignments.get(logical)!.path;
    const bytes = await readNoFollow(join(dataRoot, ...logical.split("/")));
    files.set(committed, bytes);
    snapshotFiles.push({ path: committed, mode: "100644", byteLength: bytes.byteLength, sha256: sha256(bytes) });
    if (committed !== `${DATA_PREFIX}/${logical}`) paths.push([committed, logical]);
  }
  const kept = inventory.files.filter(file => file.kind === "state" || file.kind === "asset-bytes").map(file => file.path);
  const directories = inventory.directories.filter(directory => classifyDataPath(`${directory}/.`, layout) !== "local" && !kept.some(file => file.startsWith(`${directory}/`)));
  const mediaTypes = await catalogMediaTypes(dataRoot, layout);
  const assets: AssetEntry[] = [];
  const assetSources = new Map<string, string>();
  for (const file of inventory.files.filter(entry => entry.kind === "asset-bytes")) {
    const id = file.path.slice(file.path.lastIndexOf("/") + 1);
    const absolute = join(dataRoot, ...file.path.split("/"));
    const bytes = await readNoFollow(absolute);
    const digest = sha256(bytes);
    if (id !== `sha256-${digest}${id.slice(id.indexOf("."))}`) throw new ArtifactsSyncError("integrity", `Asset bytes do not match their content name: ${file.path}.`);
    const extension = id.slice(id.indexOf(".") + 1);
    assets.push({ id, path: `${DATA_PREFIX}/${file.path}`, byteLength: bytes.byteLength, sha256: digest, mediaType: mediaTypes.get(digest) ?? MEDIA_TYPES[extension] ?? "application/octet-stream" });
    assetSources.set(id, absolute);
  }
  const descriptor: SyncDescriptorV1 = { schema: SYNC_FORMAT, version: 1, layout, paths: paths.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), directories: directories.sort() };
  const descriptorBytes = encoder.encode(`${canonicalJson(descriptor as unknown as JsonValue)}\n`);
  files.set(SYNC_DESCRIPTOR_PATH, descriptorBytes);
  snapshotFiles.push({ path: SYNC_DESCRIPTOR_PATH, mode: "100644", byteLength: descriptorBytes.byteLength, sha256: sha256(descriptorBytes) });
  snapshotFiles.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const manifest: SnapshotManifestV1 = {
    schema: "zudo-artifacts-store/snapshot", version: 1, files: snapshotFiles,
    assets: normalizeAssetManifest({ schema: "zudo-artifacts-store/asset-manifest", version: 1, assets }),
  };
  return { manifest, digest: await snapshotManifestDigest(manifest), files, assetSources, assignments };
}

/** Builds the deterministic Git tree of a captured checkpoint. */
export async function captureTree(captured: Pick<CapturedData, "manifest" | "files">): Promise<MaterializedTree> {
  return materializeTree(captured.manifest, { read: async (file) => {
    const bytes = captured.files.get(file.path);
    if (!bytes) throw new ArtifactsSyncError("integrity", `Snapshot file is missing: ${file.path}.`);
    return bytes;
  } });
}

/** Every file of the committed tree, including the asset manifest the package adds. */
export function treeFilesOf(captured: Pick<CapturedData, "manifest" | "files">): Map<string, Uint8Array> {
  const files = new Map(captured.files);
  files.set(captured.manifest.assetManifestPath ?? DEFAULT_ASSET_MANIFEST_PATH, encodeAssetManifest(captured.manifest.assets));
  return files;
}

/** A checkpoint decoded from a remote tree, before it touches the data root. */
export interface DecodedTree {
  descriptor: SyncDescriptorV1;
  /** Logical data path -> bytes. */
  files: Map<string, Uint8Array>;
  assets: AssetEntry[];
  /** Sticky assignments reproduced from the committed paths. */
  assignments: Map<string, CommittedPathAssignment>;
}

const isSafeLogical = (path: string) => !!path && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0") && path.split("/").every(part => !!part && part !== "." && part !== "..");

/** Decodes verified tree files (tree path -> bytes) back into logical data. */
export function decodeTree(treeFiles: ReadonlyMap<string, Uint8Array>): DecodedTree {
  const descriptorBytes = treeFiles.get(SYNC_DESCRIPTOR_PATH);
  if (!descriptorBytes) throw new ArtifactsSyncError("invalid-remote", "The remote checkpoint is not a Composer Artifacts sync tree (no .zudo-composer/sync.json).");
  let descriptor: SyncDescriptorV1;
  try { descriptor = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(descriptorBytes)); } catch { throw new ArtifactsSyncError("invalid-remote", "The remote sync descriptor is not JSON."); }
  if (descriptor?.schema !== SYNC_FORMAT || descriptor.version !== 1 || !descriptor.layout || !Array.isArray(descriptor.paths) || !Array.isArray(descriptor.directories)) {
    throw new ArtifactsSyncError("invalid-remote", "The remote sync descriptor has an unsupported format.");
  }
  const manifestBytes = treeFiles.get(DEFAULT_ASSET_MANIFEST_PATH);
  if (!manifestBytes) throw new ArtifactsSyncError("invalid-remote", "The remote checkpoint has no asset manifest.");
  const assetManifest = normalizeAssetManifest(JSON.parse(new TextDecoder().decode(manifestBytes)));
  if (sha256(encodeAssetManifest(assetManifest)) !== sha256(manifestBytes)) throw new ArtifactsSyncError("invalid-remote", "The remote asset manifest is not canonical.");
  const map = new Map(descriptor.paths);
  const files = new Map<string, Uint8Array>();
  const assignments = new Map<string, CommittedPathAssignment>();
  for (const [path, bytes] of treeFiles) {
    if (path === SYNC_DESCRIPTOR_PATH || path === DEFAULT_ASSET_MANIFEST_PATH) continue;
    if (!path.startsWith(`${DATA_PREFIX}/`)) throw new ArtifactsSyncError("invalid-remote", `Unexpected path in the remote checkpoint: ${path}.`);
    const logical = map.get(path) ?? path.slice(DATA_PREFIX.length + 1);
    if (!isSafeLogical(logical) || classifyDataPath(logical, descriptor.layout) !== "state") throw new ArtifactsSyncError("invalid-remote", `The remote checkpoint holds a file sync would never write: ${logical}.`);
    if (files.has(logical)) throw new ArtifactsSyncError("invalid-remote", `Two remote paths decode to ${logical}.`);
    files.set(logical, bytes);
    const committed = path.split("/");
    const segments = logical.split("/");
    if (committed.length !== segments.length + 1) throw new ArtifactsSyncError("invalid-remote", `Remote path depth differs from its data path: ${path}.`);
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const key = segments.slice(0, depth).join("/");
      assignments.set(key, { logicalPath: `${DATA_PREFIX}/${key}`, path: committed.slice(0, depth + 1).join("/") });
    }
  }
  for (const directory of descriptor.directories) if (!isSafeLogical(directory)) throw new ArtifactsSyncError("invalid-remote", `Unsafe remote directory: ${directory}.`);
  for (const asset of assetManifest.assets) {
    const logical = asset.path.slice(DATA_PREFIX.length + 1);
    if (!asset.path.startsWith(`${DATA_PREFIX}/`) || !isSafeLogical(logical) || classifyDataPath(logical, descriptor.layout) !== "asset-bytes"
      || asset.id !== logical.slice(logical.lastIndexOf("/") + 1) || !asset.id.startsWith(`sha256-${asset.sha256}.`)) {
      throw new ArtifactsSyncError("invalid-remote", `The remote asset manifest has an entry sync would never write: ${asset.path}.`);
    }
  }
  return { descriptor, files, assets: assetManifest.assets, assignments };
}

/** Byte storage for immutable asset versions; the bytes never enter Git. */
export interface AssetByteStore {
  /** Null when the store does not hold the object. */
  read(asset: AssetEntry): Promise<Uint8Array | null>;
  write(asset: AssetEntry, bytes: Uint8Array): Promise<void>;
}

/** An asset byte store in one local (or shared) directory, keyed by SHA-256. */
export function createDirectoryAssetByteStore(directory: string): AssetByteStore {
  const path = (asset: AssetEntry) => {
    if (!/^[a-f0-9]{64}$/.test(asset.sha256)) throw new ArtifactsSyncError("integrity", "Asset digest is not lowercase hex SHA-256.");
    return join(directory, asset.sha256.slice(0, 2), asset.sha256);
  };
  return {
    async read(asset) {
      try { return await readNoFollow(path(asset)); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async write(asset, bytes) {
      if (bytes.byteLength !== asset.byteLength || sha256(bytes) !== asset.sha256) throw new ArtifactsSyncError("integrity", `Asset bytes differ from the manifest: ${asset.id}.`);
      const target = path(asset);
      const existing = await this.read(asset);
      if (existing && sha256(existing) === asset.sha256) return;
      await mkdir(dirname(target), { recursive: true });
      const temporary = `${target}.${randomBytes(8).toString("hex")}.tmp`;
      await writeFile(temporary, bytes, { flag: "wx" });
      await rename(temporary, target);
    },
  };
}

export interface AssetProblem { id: string; problem: "missing" | "mismatch" }

/** Reads and verifies every asset; reports all problems, never substitutes bytes. */
export async function readVerifiedAssets(assets: readonly AssetEntry[], store: AssetByteStore): Promise<{ bytes: Map<string, Uint8Array>; problems: AssetProblem[] }> {
  const bytes = new Map<string, Uint8Array>();
  const problems: AssetProblem[] = [];
  for (const asset of assets) {
    const value = await store.read(asset);
    if (!value) problems.push({ id: asset.id, problem: "missing" });
    else if (value.byteLength !== asset.byteLength || sha256(value) !== asset.sha256) problems.push({ id: asset.id, problem: "mismatch" });
    else bytes.set(asset.id, value);
  }
  return { bytes, problems };
}

/** Writes decoded data into a fresh, absent directory. */
export async function writeDecodedData(target: string, decoded: DecodedTree, assetBytes: ReadonlyMap<string, Uint8Array>): Promise<void> {
  await mkdir(target, { recursive: false });
  for (const directory of decoded.descriptor.directories) await mkdir(join(target, ...directory.split("/")), { recursive: true });
  const write = async (logical: string, bytes: Uint8Array) => {
    const path = join(target, ...logical.split("/"));
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o644);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  };
  for (const [logical, bytes] of decoded.files) await write(logical, bytes);
  for (const asset of decoded.assets) {
    const bytes = assetBytes.get(asset.id);
    if (!bytes) throw new ArtifactsSyncError("missing-assets", `Asset bytes are missing: ${asset.id}.`);
    await write(asset.path.slice(DATA_PREFIX.length + 1), bytes);
  }
}

export async function removeTree(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export { checkPortablePath };
