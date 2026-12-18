export const SITE_FILES_ENDPOINT: string;
export const SITE_FILES_LIMIT: number;
export interface SiteFile { path: string; url: string; mimeType: string; byteLength: number; updatedAt: string }
export function listSiteFiles(options: { publicDir: string | undefined; excludeDirs?: readonly string[]; operations?: { readdir?: typeof import("node:fs/promises").readdir; lstat?: typeof import("node:fs/promises").lstat } }): Promise<{ files: SiteFile[]; truncated: boolean }>;
