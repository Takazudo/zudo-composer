// Read-only listing of the host's committed site files: images and PDFs that
// Vite already serves from the host's public directory. Assets shows them as a
// locked "Site files" folder; they are never catalog records.
import { promises as fsPromises } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ASSET_CONTENT_TYPE_BY_EXTENSION, ASSET_KINDS } from "../src/assets/model/asset-kinds.mjs";

export const SITE_FILES_ENDPOINT = "/__zudo_composer_site_files";
export const SITE_FILES_LIMIT = 500;
const MAX_DEPTH = 8;

/**
 * @param {{ publicDir: string | undefined, excludeDirs?: readonly string[], operations?: { readdir?: typeof fsPromises.readdir, lstat?: typeof fsPromises.lstat } }} options
 * @returns {Promise<{ files: Array<{ path: string, url: string, mimeType: string, byteLength: number, updatedAt: string }>, truncated: boolean }>}
 */
export async function listSiteFiles(options) {
  const readdir = options.operations?.readdir ?? fsPromises.readdir;
  const lstat = options.operations?.lstat ?? fsPromises.lstat;
  if (!options.publicDir) return { files: [], truncated: false };
  const root = resolve(options.publicDir);
  const excluded = (options.excludeDirs ?? []).map((dir) => resolve(dir));
  /** @type {Array<{ path: string, url: string, mimeType: string, byteLength: number, updatedAt: string }>} */
  const files = [];
  let truncated = false;
  /** @param {string} dir @param {number} depth */
  const visit = async (dir, depth) => {
    let names;
    try { names = (await readdir(dir)).sort(); } catch { return; }
    for (const name of names) {
      if (truncated) return;
      if (name.startsWith(".")) continue;
      const path = join(dir, name);
      if (excluded.some((value) => path === value || path.startsWith(`${value}${sep}`))) continue;
      let stat;
      try { stat = await lstat(path); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) { if (depth < MAX_DEPTH) await visit(path, depth + 1); continue; }
      if (!stat.isFile()) continue;
      const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
      const mimeType = ASSET_CONTENT_TYPE_BY_EXTENSION[extension === "jpeg" ? "jpg" : extension];
      const kind = mimeType ? ASSET_KINDS[mimeType]?.kind : undefined;
      if (!mimeType || (kind !== "image" && kind !== "document")) continue;
      if (files.length >= SITE_FILES_LIMIT) { truncated = true; return; }
      const relativePath = relative(root, path).split(sep).join("/");
      files.push({ path: relativePath, url: `/${relativePath.split("/").map(encodeURIComponent).join("/")}`, mimeType, byteLength: stat.size, updatedAt: stat.mtime.toISOString() });
    }
  };
  await visit(root, 0);
  return { files, truncated };
}
