import { describe, expect, it, vi } from "vitest";
import { summarizeAsset } from "../../../assets";
import type { AssetFileProviderStore } from "../../../assets/storage/file-provider";
import { StrangeAnswerError } from "../../../shared/server-answer";
import { assetMarkdown, createAssetLibrary, type LibraryChange } from "../library";
import { PDF, PNG, projectUsage, providerFixture } from "./versioned-fixture";

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3]);
const png = (name: string) => new File([PNG], name, { type: "image/png" });
const coded = (code: string, cause?: unknown) => Object.assign(new Error("Words of the store", { cause }), { code });

async function openLibrary(usage = projectUsage()) {
  const { provider, filesystem } = await providerFixture();
  const add = (fileName: string, extra: { note?: string } = {}) => filesystem.upload({ fileName, declaredMimeType: "image/png", bytes: PNG, ...extra });
  const library = createAssetLibrary(provider, usage);
  const start = async () => { await library.open(); return library; };
  return { provider, filesystem, add, library, start, records: () => library.state.value.records, folders: () => library.state.value.snapshot!.folders };
}

describe("the project's file library", () => {
  it("keeps the id and the older versions of a file it moves, replaces, throws away and takes back", async () => {
    const { filesystem, provider, add, library, start, records } = await openLibrary();
    const original = await add("hero.png");
    await start();
    const folder = await library.createFolder("Pictures", null);
    await library.move(records(), folder.id);
    await library.replace(records()[0]!, new File([PDF], "new.pdf", { type: "application/pdf" }));
    expect(records()[0]).toMatchObject({ id: original.id, folderId: folder.id, mimeType: "application/pdf" });
    expect(library.state.value.snapshot!.records[0]!.document.versions).toHaveLength(2);
    await library.trash(records());
    expect(records()[0]!.state).toBe("trash");
    await library.restore(records());
    expect(records()[0]!.state).toBe("active");
    expect(assetMarkdown(records()[0]!, provider.descriptor.id)).toContain(`/uploaded-assets/asset-${original.id}`);
    expect(await filesystem.resolveVersion({ providerId: provider.descriptor.id, assetId: original.id, versionId: original.document.currentVersionId })).toBeDefined();
  });

  it("takes changes one after another", async () => {
    const { library, start, records } = await openLibrary();
    await start();
    const added = await Promise.all(["one.png", "two.png", "three.png"].map((name) => library.upload(png(name), null)));
    expect(added.map(({ document }) => document.fileName)).toEqual(["one.png", "two.png", "three.png"]);
    expect(records()).toHaveLength(3);
    expect(library.state.value.busy).toBe(false);
  });

  it("refuses a file it could not keep before sending it", async () => {
    const { library, start, provider } = await openLibrary();
    await start();
    const upload = vi.spyOn(provider.store as AssetFileProviderStore, "upload");
    await expect(library.upload(new File([], "empty.png", { type: "image/png" }), null)).rejects.toThrow("Use a nonempty file up to 25 MB.");
    await expect(library.upload(png("a/b.png"), null)).rejects.toThrow("This file name cannot be used.");
    expect(upload).not.toHaveBeenCalled();
    await expect(library.upload(new File(["MZ"], "tool.exe"), null)).rejects.toThrow("Unsupported file. Use PNG, JPEG, GIF, WebP, PDF, ZIP, TXT, CSV or JSON.");
  });

  it("says what stands in the way in words, never in the store's own", async () => {
    const { filesystem, add, library, start, records } = await openLibrary();
    await add("hero.png");
    await start();
    for (const [code, words] of [["conflict", "changed elsewhere"], ["unavailable", "server does not answer"], ["write-failed", "could not be written"], ["odd", "It did not work"]] as const) {
      vi.spyOn(filesystem, "updateMetadata").mockRejectedValueOnce(coded(code));
      await expect(library.updateDetails(records()[0]!, { note: "x" })).rejects.toMatchObject({ code, message: expect.stringContaining(words) });
    }
    await expect(library.updateDetails(records()[0]!, { fileName: "a/b" })).rejects.toThrow("Enter a file name without slashes.");
    await library.createFolder("Pictures", null);
    await expect(library.createFolder("pictures", null)).rejects.toThrow("Enter a unique folder name without slashes.");
  });

  it("does not move a file someone else changed, and shows how far it got", async () => {
    const { filesystem, add, library, start, records } = await openLibrary();
    const one = await add("one.png"), two = await add("two.png");
    await start();
    const folder = await library.createFolder("Destination", null);
    await filesystem.updateMetadata(two.id, { note: "Other tab" }, { expectedRevision: 1 });
    await expect(library.move([summarizeAsset(one), summarizeAsset(two)], folder.id)).rejects.toMatchObject({ code: "conflict" });
    const at = (id: string) => records().find((record) => record.id === id);
    expect(at(one.id)!.folderId).toBe(folder.id);
    expect(at(two.id)).toMatchObject({ folderId: null, note: "Other tab" });
  });
});

describe("while the library cannot be read", () => {
  const changes: readonly LibraryChange[] = ["metadata", "trash", "restore", "folders", "replace"];

  it("keeps the last list on screen and takes no change", async () => {
    const { filesystem, add, library, records } = await openLibrary();
    await add("hero.png");
    expect(library.can("trash")).toBe(false);
    await library.open();
    const snapshot = vi.spyOn(filesystem, "snapshot").mockRejectedValue(new Error("Offline"));
    await library.refresh();
    expect(library.state.value).toMatchObject({ phase: "ready", problem: "It did not work. Try again." });
    expect(records()).toHaveLength(1);
    for (const change of changes) expect(library.can(change)).toBe(false);
    await expect(library.restore([])).rejects.toMatchObject({ code: "unavailable" });
    snapshot.mockRestore();
    await library.refresh();
    expect(library.state.value.problem).toBeNull();
    for (const change of changes) expect(library.can(change)).toBe(true);
  });

  it("says that the sign-in ended", async () => {
    const { filesystem, start } = await openLibrary();
    const library = await start();
    vi.spyOn(filesystem, "snapshot").mockRejectedValueOnce(coded("unavailable", new StrangeAnswerError(401)));
    await library.refresh();
    expect(library.state.value.problem).toMatch(/^You are signed out/);
  });

  it("ends a read that was overtaken only with what the newest one found", async () => {
    const { filesystem, add, start, records } = await openLibrary();
    const library = await start();
    await add("added elsewhere.png");
    const real = filesystem.snapshot.bind(filesystem);
    let arrive!: () => void;
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    vi.spyOn(filesystem, "snapshot").mockImplementationOnce(async () => ({ ...await real(), records: [] })).mockImplementationOnce(async () => { await late; return real(); });
    let ended = false;
    const first = library.refresh().then(() => { ended = true; });
    const second = library.refresh();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect([ended, records().length]).toEqual([false, 0]);
    arrive();
    await Promise.all([first, second]);
    expect(records().map(({ fileName }) => fileName)).toEqual(["added elsewhere.png"]);
  });

  it("lets a change asked for meanwhile wait for the first answer", async () => {
    const { library, records } = await openLibrary();
    const opening = library.open();
    const added = library.upload(png("early.png"), null);
    await opening;
    await expect(added).resolves.toMatchObject({ document: { fileName: "early.png" } });
    expect(records()).toHaveLength(1);
  });

  it("says so when the first read fails, and reads again when asked", async () => {
    const { provider, library } = await openLibrary();
    const initialize = vi.spyOn(provider.initialization, "initialize").mockResolvedValueOnce({ status: "error", error: coded("unavailable") as never });
    await library.open();
    expect(library.state.value).toMatchObject({ phase: "failed", problem: expect.stringContaining("server does not answer") });
    await library.open();
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(library.state.value).toMatchObject({ phase: "ready", problem: null });
  });

  it("leaves a library that needs a repair alone", async () => {
    const { provider, library } = await openLibrary();
    vi.spyOn(provider.initialization, "initialize").mockResolvedValueOnce({ status: "recovery-required", summaries: [], recovery: { kind: "quarantined", reason: "invalid", sourcePreserved: true, affectedRecordIds: [], message: "Look at catalog.json." } });
    await library.open();
    expect(library.state.value).toMatchObject({ phase: "recovery", problem: "Look at catalog.json." });
    expect(library.can("metadata")).toBe(false);
  });

  it("changes nothing where the provider can only be read, whatever its methods are called", async () => {
    const { provider } = await openLibrary();
    const { list, get, put, delete: remove, clear } = provider.store;
    const upload = vi.fn();
    const library = createAssetLibrary({ ...provider, store: { provider: provider.descriptor, list, get, put, delete: remove, clear, upload } as never });
    await library.open();
    expect(library.canUpload()).toBe(false);
    await expect(library.upload(png("x.png"), null)).rejects.toThrow("Files can only be looked at here.");
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("after a change with an unknown end", () => {
  it("never offers to repeat an upload that was saved but not read back", async () => {
    const { filesystem, library, start, records } = await openLibrary();
    await start();
    const snapshot = vi.spyOn(filesystem, "snapshot").mockRejectedValue(new Error("Read failed"));
    await expect(library.upload(png("committed.png"), null)).rejects.toMatchObject({ code: "committed-stale" });
    expect(library.state.value.uncertain).toBe(true);
    await expect(library.check()).rejects.toThrow();
    expect(library.state.value.uncertain).toBe(true);
    snapshot.mockRestore();
    await library.check();
    expect(records()).toHaveLength(1);
    expect(library.state.value.uncertain).toBe(false);
    expect(library.can("replace")).toBe(true);
  });

  it("waits for someone to look before it takes another change", async () => {
    const { filesystem, library, start } = await openLibrary();
    await start();
    vi.spyOn(filesystem, "upload").mockRejectedValueOnce(coded("commit-uncertain"));
    await expect(library.upload(png("uncertain.png"), null)).rejects.toMatchObject({ code: "commit-uncertain" });
    await library.refresh();
    expect(library.state.value.uncertain).toBe(true);
    await expect(library.upload(png("again.png"), null)).rejects.toThrow("Check first whether the last change was saved.");
    await library.check();
    await expect(library.upload(png("again.png"), null)).resolves.toBeDefined();
  });
});

describe("the Trash", () => {
  const reference = (assetId: string, versionId?: string) => ({ ref: { providerId: "asset-files", assetId, ...(versionId === undefined ? {} : { versionId }) }, location: { domain: "content" as const, providerId: "content", recordId: "about", valuePath: ["image"] } });

  it.each([
    ["the uses are unknown", projectUsage({ read: async () => { throw new Error("Offline"); } }), "It could not be checked"],
    ["not every use could be read", projectUsage({ read: async () => ({ index: { complete: false, references: [], advisory: [] }, revision: "one" }) }), "It could not be checked"],
    ["something was saved during the check", projectUsage({ isCurrent: async () => false }), "Content was saved during the check."],
  ])("does not take a file while %s", async (_, usage, words) => {
    const { filesystem, add, library, start, records } = await openLibrary(usage);
    await add("hero.png");
    await start();
    await expect(library.trash(records())).rejects.toThrow(words);
    expect((await filesystem.list())[0]!.state).toBe("active");
  });

  it("looks again when content was saved during the check", async () => {
    const answers = [true, false];
    const usage = projectUsage({ isCurrent: async () => answers.shift() ?? true });
    const read = vi.spyOn(usage, "read");
    const { add, library, start, records } = await openLibrary(usage);
    await add("one.png");
    await add("two.png");
    await start();
    await library.trash(records());
    expect(records().map(({ state }) => state)).toEqual(["trash", "trash"]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("does not take a file the project names, whatever version of it", async () => {
    const references: ReturnType<typeof reference>[] = [];
    const { provider, add, library, start, records } = await openLibrary(projectUsage({ read: async () => ({ index: { complete: true, references, advisory: [] }, revision: "one" }) }));
    expect(provider.descriptor.id).toBe("asset-files");
    const hero = await add("hero.png"), other = await add("other.png");
    await start();
    const [heroRow, otherRow] = [hero, other].map(({ id }) => records().filter((record) => record.id === id));
    for (const named of [reference(hero.id), reference(hero.id, "f".repeat(64))]) {
      references.splice(0, 1, named);
      await expect(library.trash(records())).rejects.toThrow("Saved content still uses this file.");
      await expect(library.trash(heroRow!)).rejects.toThrow("Saved content still uses this file.");
    }
    expect(records().every(({ state }) => state === "active")).toBe(true);
    await library.trash(otherRow!);
    expect(records().find(({ id }) => id === other.id)!.state).toBe("trash");
  });

  it("does not take a file without anything that knows its uses", async () => {
    const { provider, add } = await openLibrary();
    await add("hero.png");
    const library = createAssetLibrary(provider);
    await library.open();
    await expect(library.trash(library.state.value.records)).rejects.toThrow("It could not be checked");
  });

  it("can be asked again after the project refused", async () => {
    const { filesystem, add, library, start, records } = await openLibrary();
    await add("hero.png");
    await start();
    const trash = vi.spyOn(filesystem, "trash").mockRejectedValueOnce(coded("blocked"));
    await expect(library.trash(records())).rejects.toThrow("The site still uses this file");
    await library.trash(records());
    expect(trash).toHaveBeenCalledTimes(2);
    expect(records()[0]!.state).toBe("trash");
  });

  it("gives a file back together with the folders it was in", async () => {
    const { add, library, start, records, folders } = await openLibrary();
    await add("hero.png");
    await start();
    const outer = await library.createFolder("Outer", null);
    const inner = await library.createFolder("Inner", outer.id);
    await library.move(records(), inner.id);
    await library.trash(records());
    await expect(library.trashFolder(outer)).rejects.toThrow("Move everything out of this folder first.");
    await library.trashFolder(folders().find(({ id }) => id === inner.id)!);
    await library.trashFolder(folders().find(({ id }) => id === outer.id)!);
    await library.restore(records());
    expect(records()[0]).toMatchObject({ state: "active", folderId: inner.id });
    expect(folders().map(({ name, state }) => [name, state])).toEqual([["Outer", "active"], ["Inner", "active"]]);
  });

  it("names the folder that is in the way", async () => {
    const { add, library, start, records, folders } = await openLibrary();
    await add("hero.png");
    await start();
    const folder = await library.createFolder("Pictures", null);
    await library.move(records(), folder.id);
    await library.trash(records());
    await library.trashFolder(folders()[0]!);
    await library.createFolder("Pictures", null);
    await expect(library.restore(records())).rejects.toThrow("Another folder is called “Pictures” now.");
  });
});

describe("folders", () => {
  it("are placed among the folders beside them", async () => {
    const { library, start, folders } = await openLibrary();
    await start();
    for (const name of ["A", "B", "C"]) await library.createFolder(name, null);
    await library.updateFolder(folders()[2]!, { index: 0 });
    expect(folders().map(({ name }) => name)).toEqual(["C", "A", "B"]);
    await library.updateFolder(folders()[1]!, { name: "D", parentId: folders()[0]!.id });
    expect(folders().find(({ name }) => name === "D")).toMatchObject({ parentId: folders().find(({ name }) => name === "C")!.id });
  });

  it("are made and placed although somebody else saves in the same moment", async () => {
    const { filesystem, add, library, start, folders } = await openLibrary();
    await start();
    const token = filesystem.mutationToken.bind(filesystem);
    const elsewhere = vi.spyOn(filesystem, "mutationToken");
    const once = () => { elsewhere.mockImplementationOnce(async () => { const read = await token(); await add("theirs.png"); return read; }); };
    once();
    await library.createFolder("A", null);
    await library.createFolder("B", null);
    once();
    await library.updateFolder(folders()[1]!, { index: 0 });
    expect(folders().map(({ name }) => name)).toEqual(["B", "A"]);
    expect((await filesystem.list())).toHaveLength(2);
  });

  it("do not take a file any more once somebody else put them in the Trash", async () => {
    const { filesystem, add, library, start, folders } = await openLibrary();
    await add("one.png");
    await start();
    await library.createFolder("A", null);
    const folder = folders()[0]!, [record] = library.state.value.records;
    await filesystem.trashFolder(folder.id, { expectedRevision: folder.revision });
    const gone = "This folder is in the Trash now. Choose another one.";
    await expect(library.updateDetails(record!, { folderId: folder.id, fileName: "two.png" })).rejects.toThrow(gone);
    await expect(library.move([record!], folder.id)).rejects.toThrow(gone);
    await expect(library.createFolder("Inside", folder.id)).rejects.toThrow(gone);
    const uploaded = await library.upload(new File([PNG], "three.png", { type: "image/png" }), folder.id);
    expect(uploaded.document.folderId).toBeNull();
    expect((await filesystem.list()).map(({ fileName }) => fileName).sort()).toEqual(["one.png", "three.png"]);
  });

  it("do not hide why else an upload failed", async () => {
    const { filesystem, library, start, folders } = await openLibrary();
    await start();
    await library.createFolder("A", null);
    const upload = vi.spyOn(filesystem, "upload").mockRejectedValue(coded("commit-uncertain"));
    vi.spyOn(filesystem, "snapshot").mockRejectedValue(coded("read-failed"));
    await expect(library.upload(png("one.png"), folders()[0]!.id)).rejects.toMatchObject({ code: "commit-uncertain" });
    expect(upload).toHaveBeenCalledOnce();
    expect(library.state.value.uncertain).toBe(true);
  });
});

describe("what the image editor made", () => {
  async function withPicture() {
    const { provider, filesystem } = await providerFixture();
    const original = await filesystem.upload({ fileName: "hero.jpeg", declaredMimeType: "image/jpeg", bytes: JPEG, note: "Keep this note" });
    const folder = await filesystem.createFolder({ name: "Pictures", parentId: null }, await filesystem.mutationToken());
    await filesystem.updateMetadata(original.id, { folderId: folder.id }, { expectedRevision: original.revision });
    const library = createAssetLibrary(provider, projectUsage());
    await library.open();
    return { provider, filesystem, library, folder, record: library.state.value.records[0]! };
  }
  const edited = () => new Blob([JPEG], { type: "image/jpeg" });

  it("takes the place of the picture it was made from", async () => {
    const { provider, library, record } = await withPicture();
    const replace = vi.spyOn(provider.store as AssetFileProviderStore, "replace");
    const saved = await library.saveEdited(record, edited(), "replace");
    expect(saved.id).toBe(record.id);
    expect(replace).toHaveBeenCalledExactlyOnceWith(record.id, expect.anything(), { expectedRevision: record.revision });
    expect(library.state.value.records[0]).toMatchObject({ fileName: "hero.jpeg", mimeType: "image/jpeg", revision: record.revision + 1 });
  });

  it("or goes beside it, in the same folder and with the same note", async () => {
    const { library, folder, record } = await withPicture();
    const saved = await library.saveEdited(record, edited(), "copy");
    expect(library.state.value.records.find(({ id }) => id === saved.id)).toMatchObject({ fileName: "hero (edited).jpg", folderId: folder.id, note: "Keep this note" });
    expect(library.state.value.records).toHaveLength(2);
  });

  it("does not overwrite a picture that changed while it was edited", async () => {
    const { filesystem, library, record } = await withPicture();
    await filesystem.updateMetadata(record.id, { note: "Other tab" }, { expectedRevision: record.revision });
    await expect(library.saveEdited(record, edited(), "replace")).rejects.toMatchObject({ code: "conflict" });
    expect(library.state.value.uncertain).toBe(false);
  });

  it("may come back as another type, from a browser that cannot write its own", async () => {
    const { library, record } = await withPicture();
    const copy = await library.saveEdited(record, new Blob([PNG], { type: "image/png" }), "copy");
    expect(copy.document).toMatchObject({ fileName: "hero (edited).png" });
    const saved = await library.saveEdited(record, new Blob([PNG], { type: "image/png" }), "replace");
    expect(saved.id).toBe(record.id);
    expect(library.state.value.records.find(({ id }) => id === record.id)).toMatchObject({ fileName: "hero.jpeg", mimeType: "image/png" });
  });

  it("stays a picture that can be edited", async () => {
    const { library, record } = await withPicture();
    await expect(library.saveEdited(record, new Blob(["GIF89a"], { type: "image/gif" }), "replace")).rejects.toThrow("Only PNG, JPEG and WebP images can be edited.");
  });
});
