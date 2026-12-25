// @vitest-environment node
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileDigest, filesState, fileValue, filesValue, FileChangedError, retainFileValues } from "../file-values";

vi.mock("node:fs/promises", { spy: true });

let root: string;
const at = (name: string) => join(root, name);
/** Long after every write of this test, so that nothing counts as just changed. */
const later = () => { const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 60_000); };
const text = vi.fn((bytes: Buffer) => bytes.toString("utf8"));
const read = (name: string) => fileValue(at(name), "text", text);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "file-values-"));
  await writeFile(at("a"), "one");
  await writeFile(at("b"), "two");
  text.mockClear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("values derived from files", () => {
  it("derives a value once while its file stays the same, separately for each kind", async () => {
    later();
    expect(await read("a")).toBe("one");
    expect(await read("a")).toBe("one");
    expect(text).toHaveBeenCalledTimes(1);
    expect(await fileValue(at("a"), "size", (bytes) => bytes.byteLength)).toBe(3);
    expect(await fileDigest(at("a"))).toBe("7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed");
    expect(await read("b")).toBe("two");
    expect(await filesValue([at("b"), at("a")], "text", (contents) => contents.map(String).join())).toBe("two,one");
  });

  it("reads a file again every time while its last change is recent", async () => {
    await read("a");
    await read("a");
    expect(text).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["rewritten with the same size and time", async () => { const { atime, mtime } = await stat(at("a")); await writeFile(at("a"), "ONE"); await utimes(at("a"), atime, mtime); }],
    ["replaced by another file", async () => { const { atime, mtime } = await stat(at("a")); await writeFile(at("next"), "ONE"); await utimes(at("next"), atime, mtime); await rename(at("next"), at("a")); }],
    ["given another mode", async () => { await chmod(at("a"), 0o755); }],
  ])("reads a file again after it was %s", async (_label, change) => {
    later();
    await read("a");
    // The kernel's clock for file times moves in steps of a few milliseconds.
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await change();
    expect(await read("a")).toBe(await readFile(at("a"), "utf8"));
    expect(text).toHaveBeenCalledTimes(2);
  });

  it("refuses a file that changes while it is read, and remembers nothing from it", async () => {
    later();
    vi.mocked(readFile).mockImplementationOnce(async (path) => { await writeFile(path as string, "torn"); return Buffer.from("one"); });
    await expect(read("a")).rejects.toBeInstanceOf(FileChangedError);
    expect(text).not.toHaveBeenCalled();
    expect(await read("a")).toBe("torn");
  });

  it("refuses links, directories and missing files, and does not remember a failure", async () => {
    later();
    await symlink(at("a"), at("link"));
    await mkdir(at("folder"));
    await expect(read("link")).rejects.toBeInstanceOf(FileChangedError);
    await expect(read("folder")).rejects.toBeInstanceOf(FileChangedError);
    await expect(read("gone")).rejects.toMatchObject({ code: "ENOENT" });
    text.mockImplementationOnce(() => { throw new Error("not text"); });
    await expect(read("a")).rejects.toThrow("not text");
    expect(await read("a")).toBe("one");
  });

  it("forgets the values of one kind for all files but the given ones", async () => {
    later();
    const size = vi.fn((bytes: Buffer) => bytes.byteLength);
    const readAll = async () => { await read("a"); await read("b"); await fileValue(at("b"), "text-size", size); };
    await readAll();
    retainFileValues("text", new Set([at("a")]));
    text.mockClear();
    size.mockClear();
    await readAll();
    expect(text.mock.calls.map(String)).toEqual(["two"]);
    expect(size).not.toHaveBeenCalled();
  });

  it("describes several files at once, and only when none of them changed shortly before", async () => {
    const paths = [at("a"), at("b")];
    expect(filesState(paths, Date.now())).toBeUndefined();
    later();
    const before = filesState(paths, Date.now());
    expect(before).toBeTypeOf("string");
    expect(filesState(paths, Date.now())).toBe(before);
    await writeFile(at("b"), "2");
    expect(filesState(paths, Date.now())).not.toBe(before);
    expect(() => filesState([at("gone")], Date.now())).toThrow(/ENOENT/);
  });
});
