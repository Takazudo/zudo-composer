// @vitest-environment node
import { mkdir, mkdtemp, open, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SafeRootFilesystem, type SafeRootErrorPolicy, type SafeRootFilesystemOperations } from "../safe-root";

type TestOperation = "initialize" | "work";

const errors: SafeRootErrorPolicy<TestOperation> = {
  isError: (value) => value instanceof Error,
  create: (_operation, _code, message, cause) => new Error(message, { cause }),
  rethrow: (_operation, _code, message, cause): never => {
    throw new Error(message, { cause });
  },
};

const sandboxes: string[] = [];

afterEach(async () => {
  await Promise.all(sandboxes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function createSandbox(): Promise<string> {
  const sandbox = await mkdtemp(join(tmpdir(), "safe-root-test-"));
  sandboxes.push(sandbox);
  return sandbox;
}

async function create(root: string, operations?: Partial<SafeRootFilesystemOperations>) {
  return SafeRootFilesystem.create({
    root,
    errors,
    rootLabel: "Test root",
    ownerLabel: "Test",
    recordLabel: "record",
    initializeOperation: "initialize",
    ...(operations === undefined ? {} : { operations }),
  });
}

describe("SafeRootFilesystem root serialization", () => {
  it("shares a queue by verified realpath while keeping separate roots independent", async () => {
    const sandbox = await createSandbox();
    const sharedRoot = join(sandbox, "shared");
    const otherRoot = join(sandbox, "other");
    const first = await create(sharedRoot);
    const sameRoot = await create(sharedRoot);
    const separateRoot = await create(otherRoot);

    let releaseFirst!: () => void;
    const firstMayFinish = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    let sameRootStarted = false;

    const held = first.run("work", async () => {
      markFirstStarted();
      await firstMayFinish;
    });
    await firstStarted;
    const queued = sameRoot.run("work", async () => {
      sameRootStarted = true;
    });

    await expect(separateRoot.run("work", async () => "independent")).resolves.toBe("independent");
    expect(sameRootStarted).toBe(false);

    releaseFirst();
    await Promise.all([held, queued]);
    expect(sameRootStarted).toBe(true);
  });
});

// Replacing an operation is what moves a read from the synchronous calls to the operations.
describe.each([
  ["its own calls", undefined],
  ["replaced operations", { open: (path: string, flags: number, mode?: number) => open(path, flags, mode) }],
])("SafeRootFilesystem reads with %s", (_label, operations) => {
  it("returns the files in the order asked for, and nothing for a missing one", async () => {
    const root = join(await createSandbox(), "root");
    const filesystem = await create(root, operations);
    await writeFile(join(root, "a.json"), "first");
    await writeFile(join(root, "b.json"), "二番目");
    const files = await filesystem.readFilesNoFollow("work", ["b.json", "gone.json", "a.json", "b.json"].map((name) => join(root, name)));
    expect(files.map((file) => file?.text)).toEqual(["二番目", undefined, "first", "二番目"]);
    expect(files[0]!.stats.size).toBe(Buffer.byteLength("二番目"));
    expect(await filesystem.readFilesNoFollow("work", [])).toEqual([]);
    expect(await filesystem.readFileNoFollow("work", join(root, "gone.json"))).toBeUndefined();
  });

  it("refuses links, directories and a root that was replaced", async () => {
    const sandbox = await createSandbox();
    const root = join(sandbox, "root");
    const filesystem = await create(root, operations);
    await writeFile(join(sandbox, "outside.json"), "outside");
    await writeFile(join(root, "a.json"), "first");
    await symlink(join(sandbox, "outside.json"), join(root, "link.json"));
    await mkdir(join(root, "folder.json"));
    for (const name of ["link.json", "folder.json"]) {
      const refused = await filesystem.readFilesNoFollow("work", [join(root, "a.json"), join(root, name)]).then(() => undefined, (error: Error) => error);
      expect(refused, name).toMatchObject({ cause: { message: expect.stringContaining("non-regular") } });
    }
    await rename(root, join(sandbox, "moved"));
    await mkdir(root);
    await writeFile(join(root, "a.json"), "impostor");
    await expect(filesystem.readFilesNoFollow("work", [join(root, "a.json")])).rejects.toThrow(/root/i);
  });
});
