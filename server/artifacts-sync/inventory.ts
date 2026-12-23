import { lstat, readdir } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import type { ComposerPaths } from "../config/config";

/** What a file under a host data root is, for Artifacts sync. */
export type DataFileKind =
  /** Durable saved state: committed to the checkpoint tree. */
  | "state"
  /** Immutable managed asset bytes: listed in the asset manifest, bytes kept outside Git. */
  | "asset-bytes"
  /** Locks, temporary and staging files: never synced. */
  | "transient"
  /** This machine's review, agent and capability stores: never synced, kept across pulls. */
  | "local"
  /** A prepared reviewed-edit journal: a write is still being recovered. Sync refuses. */
  | "recovery-pending"
  /** Anything else. Sync refuses until the inventory classifies it. */
  | "unclassified";

export interface DataDomainLayout {
  compositions: string;
  content: string;
  mappings: string;
  sitemaps: string;
  workspaces: string;
  assets: string;
}

export interface DataFile { path: string; kind: DataFileKind; size: number }
export interface DataInventory { files: DataFile[]; directories: string[] }

export class ArtifactsSyncError extends Error {
  constructor(readonly code: ArtifactsSyncErrorCode, message: string, readonly detail?: unknown) {
    super(message);
    this.name = "ArtifactsSyncError";
  }
}
export type ArtifactsSyncErrorCode =
  | "authoring-busy" | "sync-busy" | "unsupported-layout" | "unclassified-data" | "recovery-pending"
  | "not-configured" | "dirty" | "diverged" | "conflict" | "pending-delivery" | "missing-assets"
  | "integrity" | "invalid-remote" | "invalid-request" | "target-exists" | "credential" | "delivery-failed"
  | "swap-recovery";

/** Top-level data-root directories that belong to this machine only. */
export const LOCAL_DIRECTORIES = Object.freeze(["assistant", "assistant-host-reviews", "content-ai", "edit-plans", "host-owner-capabilities"]);
const TRANSIENT_NAMES = new Set([".mutation.lock", ".transaction-lock", ".recovery-lock", ".zudo-authoring.lock"]);
const ASSET_VERSION = /^sha256-[a-f0-9]{64}\.[a-z0-9]+$/;
const RECEIPT = /^\.reviewed-edit-[^/]+\.receipt\.json$/;

/** Where each domain sits beneath the data root. Every domain must live inside it. */
export function dataDomainLayout(paths: Pick<ComposerPaths, "data" | "compositions" | "content" | "mappings" | "sitemaps" | "assets">): DataDomainLayout {
  const inside = (name: string, path: string) => {
    const value = relative(paths.data, path);
    if (!value || value.startsWith("..") || isAbsolute(value)) {
      throw new ArtifactsSyncError("unsupported-layout", `Artifacts sync needs every data domain inside dataDir; ${name} is outside it (${path}).`);
    }
    return value.split(sep).join("/");
  };
  return {
    compositions: inside("compositionsDir", paths.compositions),
    content: inside("contentDir", paths.content),
    mappings: inside("mappingsDir", paths.mappings),
    sitemaps: inside("sitemapsDir", paths.sitemaps),
    workspaces: "workspaces",
    assets: inside("assetsDir", paths.assets),
  };
}

const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/** Classifies one data-root-relative path ("/"-separated). */
export function classifyDataPath(path: string, layout: DataDomainLayout): DataFileKind {
  const top = path.slice(0, path.includes("/") ? path.indexOf("/") : path.length);
  if (LOCAL_DIRECTORIES.includes(top) && !Object.values(layout).some(root => under(path, root))) return "local";
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (TRANSIENT_NAMES.has(name)) return "transient";
  if (name.startsWith(".") && (name.endsWith(".tmp") || /^\.upload-[a-f0-9]+\.stage$/.test(name) || name.startsWith(".release-tmp-"))) return "transient";
  if (name === ".reviewed-edit-journal.json") return "recovery-pending";
  const domains = Object.values(layout);
  if (!domains.some(root => under(path, root))) return "unclassified";
  // Hosts that commit their data keep empty directories with a placeholder.
  if (name === ".gitkeep") return "state";
  if (path === `${layout.assets}/versions/${name}`) return ASSET_VERSION.test(name) ? "asset-bytes" : "unclassified";
  if (RECEIPT.test(name) && under(path, layout.compositions)) return "state";
  if (name.startsWith(".")) return "unclassified";
  return "state";
}

/** Walks a data root. Links and special files are refused. Every directory is
 * reported too: stores require some empty ones (such as `assets/versions`). */
export async function inventoryDataRoot(dataRoot: string, layout: DataDomainLayout): Promise<DataInventory> {
  const files: DataFile[] = [];
  const directories: string[] = [];
  const visit = async (relativePath: string) => {
    const absolute = relativePath ? join(dataRoot, ...relativePath.split("/")) : dataRoot;
    const entries = await readdir(absolute, { withFileTypes: true });
    if (relativePath) directories.push(relativePath);
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const path = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new ArtifactsSyncError("unsupported-layout", `Artifacts sync refuses links in the data root: ${path}.`);
      if (entry.isDirectory()) { await visit(path); continue; }
      if (!entry.isFile()) throw new ArtifactsSyncError("unsupported-layout", `Artifacts sync refuses special files in the data root: ${path}.`);
      const stat = await lstat(join(absolute, entry.name));
      files.push({ path, kind: classifyDataPath(path, layout), size: stat.size });
    }
  };
  await visit("");
  return { files, directories };
}

/** Throws when the inventory holds anything sync must not guess about. */
export function assertSyncable(files: readonly DataFile[]): void {
  const pending = files.filter(file => file.kind === "recovery-pending");
  if (pending.length) throw new ArtifactsSyncError("recovery-pending", `A reviewed edit is still being recovered (${pending.map(file => file.path).join(", ")}). Open the editor once so it finishes, then sync again.`);
  const unknown = files.filter(file => file.kind === "unclassified");
  if (unknown.length) throw new ArtifactsSyncError("unclassified-data", `Artifacts sync does not know these files in the data root: ${unknown.map(file => file.path).join(", ")}.`, unknown.map(file => file.path));
}
