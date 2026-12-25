import { expect, it, vi } from "vitest";
import { createAssetRecord, type AssetRecord } from "../../../../assets";
import { AssetLibraryError, type AssetFile } from "../../../../features/assets/library";
import { createUploadQueue } from "../upload-queue";

const file = (name: string) => ({ name }) as AssetFile;
const saved = (id: string) => createAssetRecord({ fileName: `${id}.png`, mimeType: "image/png", byteLength: 1, checksum: "a".repeat(64) }, { id, timestamp: "2026-01-01T00:00:00.000Z" });

/** A library that answers when it is told to. */
function queue() {
  const sent: { name: string; folderId: string | null; answer: (value: AssetRecord) => void; refuse: (cause: Error) => void }[] = [];
  const onStart = vi.fn(), onDone = vi.fn();
  const uploads = createUploadQueue({ onStart, onDone, upload: ({ name }, folderId) => new Promise((answer, refuse) => { sent.push({ name, folderId, answer, refuse }); }) });
  const next = async (at: number) => { await vi.waitFor(() => expect(sent).toHaveLength(at)); return sent[at - 1]!; };
  return { uploads, sent, onStart, onDone, next };
}

it("sends one file after another and counts those added meanwhile", async () => {
  const { uploads, sent, onStart, onDone, next } = queue();
  uploads.add([file("a.png"), file("b.png")], "photos");
  expect(uploads.progress.value).toEqual({ at: 1, of: 2 });
  expect(onStart).toHaveBeenCalledTimes(1);
  const first = await next(1);
  expect(first).toMatchObject({ name: "a.png", folderId: "photos" });
  uploads.add([file("c.png")], null);
  expect(uploads.progress.value).toEqual({ at: 1, of: 3 });
  first.answer(saved("a"));
  (await next(2)).answer(saved("b"));
  const last = await next(3);
  expect(uploads.progress.value).toEqual({ at: 3, of: 3 });
  expect(last).toMatchObject({ name: "c.png", folderId: null });
  let settled = false;
  const idle = uploads.idle().then(() => { settled = true; });
  await Promise.resolve();
  expect(settled).toBe(false);
  last.answer(saved("c"));
  await idle;
  expect(uploads.progress.value).toBeNull();
  expect(sent).toHaveLength(3);
  expect(onStart).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledExactlyOnceWith([saved("a"), saved("b"), saved("c")], null);
});

it("goes on after a refusal and tries that file again when asked", async () => {
  const { uploads, onDone, next } = queue();
  uploads.add([file("a.png"), file("b.png")], "photos");
  (await next(1)).refuse(new Error("The library is busy."));
  (await next(2)).answer(saved("b"));
  await uploads.idle();
  expect(uploads.failed.value).toEqual([expect.objectContaining({ name: "a.png", reason: "The library is busy.", again: true })]);
  expect(onDone).toHaveBeenLastCalledWith([saved("b")], "The library is busy.");
  uploads.retry(uploads.failed.value[0]!.id);
  expect(uploads.failed.value).toEqual([]);
  const again = await next(3);
  expect(again).toMatchObject({ name: "a.png", folderId: "photos" });
  again.answer(saved("a"));
  await uploads.idle();
  expect(onDone).toHaveBeenLastCalledWith([saved("a")], null);
});

it("does not offer to repeat a file that was refused for what it is, or that may be saved already", async () => {
  const { uploads, next, sent } = queue();
  uploads.add([file("page.html"), file("lost.png")], null);
  (await next(1)).refuse(new AssetLibraryError("Unsupported file.", "validation"));
  (await next(2)).refuse(new AssetLibraryError("It may have been saved.", "commit-uncertain"));
  await uploads.idle();
  expect(uploads.failed.value.map(({ name, again }) => [name, again])).toEqual([["page.html", false], ["lost.png", false]]);
  uploads.retry(uploads.failed.value[1]!.id);
  uploads.dismiss(uploads.failed.value[0]!.id);
  expect(uploads.failed.value).toEqual([]);
  await uploads.idle();
  expect(sent).toHaveLength(2);
});
