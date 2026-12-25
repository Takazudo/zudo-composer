// A file's bytes between the library, the site's own files and the author's
// computer.

import { assetDownloadFileName, summarizeAsset, type AssetRecord, type AssetSummary, type SiteFile } from "../../assets";
import type { AssetFile } from "./library";

async function readBytes(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("This file could not be read. Try again.");
  return response.blob();
}

/** The SHA-256 of some bytes as the library writes it, or nothing where the browser does not compute one. */
export async function checksumOf(bytes: Blob): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const digest = await crypto.subtle.digest("SHA-256", await bytes.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const checksumAt = async (url: string) => checksumOf(await readBytes(url));

/** Saves a file on the author's computer. Its own response could name it otherwise, so the bytes come first. */
export async function downloadFile(url: string, fileName: string, mimeType: string): Promise<void> {
  const address = URL.createObjectURL(await readBytes(url));
  const link = document.createElement("a");
  link.href = address;
  link.download = assetDownloadFileName(fileName, mimeType);
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

export interface FileHome {
  list(): Promise<readonly AssetSummary[]>;
  upload(file: AssetFile, folderId: string | null): Promise<AssetRecord>;
}

/** A site file as Content can name it: the library's file with the same bytes, else a copy put there now. */
export async function adoptSiteFile(home: FileHome, file: Pick<SiteFile, "path" | "url" | "mimeType">): Promise<AssetSummary> {
  const bytes = await readBytes(file.url);
  const checksum = await checksumOf(bytes);
  const known = checksum && (await home.list()).find((record) => record.state === "active" && record.checksum === checksum);
  if (known) return known;
  return summarizeAsset(await home.upload(new File([bytes], file.path.slice(file.path.lastIndexOf("/") + 1), { type: file.mimeType }), null));
}
