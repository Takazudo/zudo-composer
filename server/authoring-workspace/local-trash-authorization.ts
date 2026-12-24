import { lstat, opendir, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { createFilesystemAssetStore } from "../../src/assets/storage/filesystem/store";
import { workspaceDirectoryName } from "../../src/shared/workspace-scope";
import type { ResolvedComposerConfig } from "../config/config";
import type { SourceTrashHost } from "./source-trash";

const BINARY = /\.(?:png|jpe?g|gif|webp|avif|ico|pdf|zip|gz|woff2?|ttf|otf|mp4|webm|wasm)$/i;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", ".zudo-composer", "dist", "dist-site", "dist-editor", "test-results"]);
const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;

/**
 * The single local author's trash authority for `zudo-composer dev`. The
 * server has already proven the saved project does not use the asset; this
 * covers what that scan cannot see. Anything it cannot read in full blocks.
 */
export function localTrashAuthorizer(config: Pick<ResolvedComposerConfig, "workspaceRoot" | "paths">): SourceTrashHost["authorizeTrash"] {
  return async ({ workspaceId, assetId }) => {
    try {
      if (!await onlyWorkspace(config, workspaceId)) return "blocked";
      const loaded = await (await createFilesystemAssetStore({ assetsStoreRoot: config.paths.assets })).get(assetId);
      if (loaded.status !== "loaded") return "blocked";
      const tokens = new Set([assetId]);
      for (const version of loaded.record.document.versions) {
        const file = version.url.slice(version.url.lastIndexOf("/") + 1);
        tokens.add(file.slice(0, file.includes(".") ? file.lastIndexOf(".") : undefined));
      }
      return await hostSourceNames(config, [...tokens]) === false ? "complete-unused" : "blocked";
    } catch { return "blocked"; }
  };
}

/** Other workspaces could hold their own uses, so their presence alone blocks. */
async function onlyWorkspace(config: Pick<ResolvedComposerConfig, "paths">, workspaceId: string): Promise<boolean> {
  const expected = workspaceDirectoryName(workspaceId);
  for (const root of [config.paths.compositions, config.paths.content, config.paths.mappings, config.paths.sitemaps]) {
    const directory = await opendir(root);
    for await (const entry of directory) if (entry.name !== expected) return false;
  }
  return true;
}

/** True when a host file names a token, null when the tree is too large to read in full. */
async function hostSourceNames(config: Pick<ResolvedComposerConfig, "workspaceRoot" | "paths">, tokens: readonly string[]): Promise<boolean | null> {
  const owned = [config.paths.data, config.paths.assets, config.paths.compositions, config.paths.content, config.paths.mappings, config.paths.sitemaps].map(path => resolve(path));
  const inside = (path: string) => owned.some(root => path === root || path.startsWith(root + sep));
  let files = 0;
  const pending = [resolve(config.workspaceRoot)];
  while (pending.length) {
    const directory = pending.pop()!;
    for await (const entry of await opendir(directory)) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink() || inside(path)) continue;
      if (entry.isDirectory()) { if (!SKIPPED_DIRECTORIES.has(entry.name)) pending.push(path); continue; }
      if (!entry.isFile() || BINARY.test(entry.name)) continue;
      if (++files > MAX_FILES) return null;
      if ((await lstat(path)).size > MAX_FILE_BYTES) return null;
      const text = await readFile(path, "latin1");
      if (tokens.some(token => text.includes(token))) return true;
    }
  }
  return false;
}
