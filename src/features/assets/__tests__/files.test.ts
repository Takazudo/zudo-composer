import { describe, expect, it } from "vitest";
import { parseIntent } from "../../../app/route-intents";
import { createAssetRecord, summarizeAsset, type AssetFolder, type AssetSummary, type SiteFile } from "../../../assets";
import { fileHref, fileVersions, folderRows, homeScope, inScope, listFiles, placeName, projectFiles, readableAddress, type FileFilter, type ProjectFile } from "../files";

const folder = (id: string, parentId: string | null = null, state: AssetFolder["state"] = "active"): AssetFolder =>
  ({ id, parentId, name: id[0]!.toUpperCase() + id.slice(1), state, revision: 1, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
const stored = (id: string, day: number, more: Partial<AssetSummary> = {}): AssetSummary => {
  const at = `2026-01-${String(day).padStart(2, "0")}T00:00:00.000Z`;
  return { ...summarizeAsset(createAssetRecord({ fileName: `${id}.png`, mimeType: "image/png", byteLength: 100 * day, checksum: String(day % 10).repeat(64) }, { id, timestamp: at })), ...more };
};
const own = (path: string): SiteFile => ({ path, url: `/${path}`, mimeType: "image/jpeg", byteLength: 5, updatedAt: "2025-12-01T00:00:00.000Z" });

const folders = [folder("photos"), folder("plans"), folder("closeups", "photos"), folder("old", null, "trash")];
const records = [
  stored("mug", 1, { folderId: "photos", note: "Winter front page" }),
  stored("prices", 4, { fileName: "prices 10.csv", mimeType: "text/csv", folderId: "plans" }),
  stored("lamp", 2, { folderId: "closeups" }),
  stored("gone", 3, { state: "trash" }),
  stored("pen", 5, { fileName: "prices 9.png", updatedAt: "2026-02-01T00:00:00.000Z" }),
];
const files = projectFiles(records, [own("images/team/anna.jpg")], (url) => url);
const names = (list: readonly ProjectFile[]) => list.map(({ name }) => name);
const uses = (file: ProjectFile) => ({ "mug.png": 2, "lamp.png": 5, "prices 9.png": 0 } as Record<string, number>)[file.name];
const list = (filter: Partial<FileFilter>) => names(listFiles(files, folders, { scope: "all", query: "", kind: "all", order: "library", ...filter }, uses));

describe("the files of a project", () => {
  it("come newest first, with the site's own files after them", () => {
    expect(names(files)).toEqual(["prices 9.png", "prices 10.csv", "gone.png", "lamp.png", "mug.png", "anna.jpg"]);
  });
  it("belong to one folder each, and to the Trash alone once they are in it", () => {
    expect(list({ scope: "all" })).toEqual(["prices 9.png", "prices 10.csv", "lamp.png", "mug.png", "anna.jpg"]);
    expect(list({ scope: "trash" })).toEqual(["gone.png"]);
    expect(list({ scope: "folder:photos" })).toEqual(["mug.png"]);
    expect(list({ scope: "unfiled" })).toEqual(["prices 9.png"]);
    expect(list({ scope: "site" })).toEqual(["anna.jpg"]);
    for (const file of files) expect(inScope(file, homeScope(file), uses), file.name).toBe(true);
  });
  it("count as neither used nor unused while nobody knows", () => {
    expect(list({ scope: "used" })).toEqual(["lamp.png", "mug.png"]);
    expect(list({ scope: "unused" })).toEqual(["prices 9.png"]);
  });
  it("are found by name, note, folder and type", () => {
    expect(list({ query: " WINTER " })).toEqual(["mug.png"]);
    expect(list({ query: "photos / closeups" })).toEqual(["lamp.png"]);
    expect(list({ query: "csv" })).toEqual(["prices 10.csv"]);
    expect(list({ query: "team/" })).toEqual(["anna.jpg"]);
    expect(list({ query: "prices", kind: "images" })).toEqual(["prices 9.png"]);
    expect(list({ kind: "files" })).toEqual(["prices 10.csv"]);
  });
  it("can be put in another order", () => {
    expect(list({ order: "name" })).toEqual(["anna.jpg", "lamp.png", "mug.png", "prices 9.png", "prices 10.csv"]);
    expect(list({ order: "size" })).toEqual(["prices 9.png", "prices 10.csv", "lamp.png", "mug.png", "anna.jpg"]);
    expect(list({ order: "uses" }).slice(0, 2)).toEqual(["lamp.png", "mug.png"]);
    expect(list({ order: "updated" })[0]).toBe("prices 9.png");
  });
  it("say where they are kept", () => {
    const place = (name: string) => placeName(files.find((file) => file.name === name)!, folders);
    expect([place("lamp.png"), place("prices 9.png"), place("anna.jpg")]).toEqual(["Photos / Closeups", "Unfiled", "Site files"]);
  });
  it("have addresses the editor can follow", () => {
    expect(files.map(({ key }) => parseIntent(`http://editor.test${fileHref("asset-files", key)}`))).toEqual(files.map((file) => expect.objectContaining({
      status: "matched", intent: file.kind === "site" ? { route: "assets", file: file.path } : { route: "assets", providerId: "asset-files", assetId: file.record.id },
    })));
    expect(fileHref("asset-files")).toBe("/assets");
  });
});

it("lists folders as a tree without the ones in the Trash", () => {
  expect(folderRows(folders).map(({ folder: { name }, depth }) => [name, depth])).toEqual([["Photos", 0], ["Closeups", 1], ["Plans", 0]]);
});

describe("the versions of a file", () => {
  const version = (digit: string, day: number) => ({ id: digit.repeat(64), checksum: digit.repeat(64), mimeType: "image/png" as const, byteLength: day, url: `/uploaded-assets/sha256-${digit.repeat(64)}.png`, createdAt: `2026-01-0${day}T00:00:00.000Z` });
  const [mug] = projectFiles([stored("mug", 1, { versionId: "2".repeat(64) })], [], (url) => url);
  const document = { ...createAssetRecord({ fileName: "mug.png", mimeType: "image/png", byteLength: 1, checksum: "1".repeat(64) }, { id: "mug" }).document, currentVersionId: "2".repeat(64), versions: [version("1", 1), version("2", 2), version("3", 3)] };

  it("start with the current one, then go from new to old", () => {
    expect(fileVersions(mug!, document, (url) => `blob:${url}`).map(({ number, current, url }) => [number, current, url])).toEqual([
      [2, true, `blob:${document.versions[1]!.url}`], [3, false, `blob:${document.versions[2]!.url}`], [1, false, `blob:${document.versions[0]!.url}`],
    ]);
  });
  it("are only the current one where nothing else is known", () => {
    expect(fileVersions(mug!, undefined, (url) => url)).toMatchObject([{ current: true, number: 1 }]);
    expect(fileVersions(files.at(-1)!, undefined, (url) => url)).toMatchObject([{ current: true, number: 1, url: "/images/team/anna.jpg" }]);
  });
  it("are shown without a picture when the browser cannot read them", () => {
    expect(readableAddress({ previewUrl: () => { throw new Error("missing"); } }, "/uploaded-assets/a.png")).toBe("");
    expect(readableAddress({}, "/uploaded-assets/a.png")).toBe("/uploaded-assets/a.png");
  });
});
