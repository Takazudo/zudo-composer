import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAssetRecord, summarizeAsset } from "../../../assets";
import { adoptSiteFile, checksumOf, downloadFile, type FileHome } from "../transfer";

const picture = { path: "images/team/anna.png", url: "/images/team/anna.png", mimeType: "image/png" };
const bytes = new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" });
const record = (id: string, checksum: string) => createAssetRecord({ fileName: `${id}.png`, mimeType: "image/png", byteLength: 4, checksum }, { id });
const home = (...known: ReturnType<typeof summarizeAsset>[]) => ({ list: vi.fn(async () => known), upload: vi.fn<FileHome["upload"]>(async (file, folderId) => ({ ...record("copy", "c".repeat(64)), document: { ...record("copy", "c".repeat(64)).document, fileName: file.name, folderId } })) });

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => bytes })));
});
afterEach(() => vi.unstubAllGlobals());

it("puts one copy of a site file into the library, however often it is chosen", async () => {
  const checksum = (await checksumOf(bytes))!;
  const empty = home();
  await expect(adoptSiteFile(empty, picture)).resolves.toMatchObject({ id: "copy", fileName: "anna.png", folderId: null });
  const filled = home(summarizeAsset(record("other", "a".repeat(64))), summarizeAsset(record("same", checksum)));
  await expect(adoptSiteFile(filled, picture)).resolves.toMatchObject({ id: "same" });
  expect(filled.upload).not.toHaveBeenCalled();
});

it("copies again when the earlier copy is in the Trash or the browser cannot compare", async () => {
  const checksum = (await checksumOf(bytes))!;
  const trashed = home({ ...summarizeAsset(record("same", checksum)), state: "trash" });
  await expect(adoptSiteFile(trashed, picture)).resolves.toMatchObject({ id: "copy" });
  vi.stubGlobal("crypto", {});
  await expect(adoptSiteFile(home(summarizeAsset(record("same", checksum))), picture)).resolves.toMatchObject({ id: "copy" });
});

it("says so when a file cannot be read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
  await expect(adoptSiteFile(home(), picture)).rejects.toThrow("This file could not be read. Try again.");
});

it("saves a file under its display name with the ending its bytes have", async () => {
  const names: string[] = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:one", revokeObjectURL: () => undefined }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(`${this.download} ${this.href}`); });
  await downloadFile("/uploaded-assets/a.webp", "Front page.png", "image/webp");
  expect(names).toEqual(["Front page.webp blob:one"]);
  click.mockRestore();
});
