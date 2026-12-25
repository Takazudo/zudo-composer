// @vitest-environment node
import { readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFilesystemCompositionStore } from "../../../src/composer/storage/filesystem";
import { createFilesystemContentStore } from "../../../src/content/storage/filesystem/store";
import { withMutationBarrier } from "../../../src/shared/node-fs";
import { acquireAuthoringLease } from "../../edit/authoring-lease.mjs";
import { authoringWorkspaceRecovery } from "../recovery";
import { saveSourceContent } from "../source-content";
import { createWorkspaceHost } from "./workspace-fixture";

let host: Awaited<ReturnType<typeof createWorkspaceHost>>;
beforeEach(async () => { host = await createWorkspaceHost(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(host.root, { recursive: true, force: true });
});

const recovery = (workspaceId = "main") => authoringWorkspaceRecovery({ composerConfig: host.composerConfig, workspaceId });
const page = (name: string) => join(host.storeRoots.compositions, name);
const exists = async (name: string) => (await readdir(host.storeRoots.compositions)).includes(name);

/** A page edit whose process stopped after it stored the record and before it stored the generated file. */
async function interruptPageEdit() {
  let stopped = false;
  const store = await createFilesystemCompositionStore({
    compositionsRoot: host.storeRoots.compositions, provideJsx: () => "",
    operations: { rename: async (from, to) => {
      if (stopped && to.endsWith(".tsx")) throw new Error("The process stopped.");
      return rename(from, to);
    } },
  });
  const { mutationToken, records } = await store.snapshot();
  const candidate = { ...records.find(({ id }) => id === "about")!, updatedAt: "2026-12-25T00:00:00.000Z" };
  stopped = true;
  await expect(store.commitReviewedEdit({
    operationId: "edit", planDigest: "a".repeat(64), expectedSnapshotToken: mutationToken,
    changes: [{ candidate, jsx: "reviewed output" }], receipt: { operationId: "edit" },
  })).rejects.toMatchObject({ code: "commit-uncertain" });
}

describe("authoringWorkspaceRecovery", () => {
  it("is clear for the selected workspace, also while its pages are being written", async () => {
    expect(await recovery()).toBe("clear");
    expect(await withMutationBarrier(host.storeRoots.compositions, () => recovery())).toBe("clear");
  });

  it("is unknown for another workspace, while another process edits the host, and without one of the stores", async () => {
    expect(await recovery("other")).toBe("unknown");
    const lease = await acquireAuthoringLease(host.root, "another process");
    expect(await recovery()).toBe("unknown");
    await lease.release();
    expect(await recovery()).toBe("clear");
    await rename(host.storeRoots.mappings, `${host.storeRoots.mappings}-moved`);
    expect(await recovery()).toBe("unknown");
  });

  it("completes a page edit that stopped between its two files", async () => {
    await interruptPageEdit();
    // After a crash the lock stays until a person has checked that no writer is left.
    await unlink(page(".mutation.lock"));
    expect(await readFile(page("composition-about.tsx"), "utf8")).not.toBe("reviewed output");
    expect(await recovery()).toBe("clear");
    expect(await readFile(page("composition-about.tsx"), "utf8")).toBe("reviewed output");
    expect(await exists(".reviewed-edit-journal.json")).toBe(false);
  });

  it("is unknown when the stopped edit cannot be completed, and keeps every file", async () => {
    await interruptPageEdit();
    await unlink(page(".mutation.lock"));
    await writeFile(page("composition-about.tsx"), "changed by hand");
    expect(await recovery()).toBe("unknown");
    expect(await readFile(page("composition-about.tsx"), "utf8")).toBe("changed by hand");
    expect(await exists(".reviewed-edit-journal.json")).toBe(true);
  });

  it("waits for a writer in the middle of an edit, and reports it as busy when it does not finish", async () => {
    await interruptPageEdit();
    let finishAfter = Infinity;
    const wait = vi.spyOn(globalThis, "setTimeout").mockImplementation(((resume: () => void) => {
      void (wait.mock.calls.length === finishAfter ? unlink(page(".mutation.lock")) : Promise.resolve()).then(resume);
    }) as never);
    await expect(recovery()).rejects.toMatchObject({ code: "authoring-busy" });
    expect(wait.mock.calls.map(([, milliseconds]) => milliseconds)).toEqual(Array(9).fill(200));
    expect(await exists(".reviewed-edit-journal.json")).toBe(true);
    wait.mockClear();
    finishAfter = 2;
    expect(await recovery()).toBe("clear");
    expect(wait).toHaveBeenCalledTimes(2);
    expect(await exists(".reviewed-edit-journal.json")).toBe(false);
  });

  it("leaves a damaged record to the edit, which refuses it before it writes", async () => {
    const source = await host.open();
    const store = await createFilesystemContentStore({ contentRoot: host.storeRoots.content });
    const { mutationToken: expected } = await store.readAll();
    const { generation } = JSON.parse(await readFile(join(host.storeRoots.mappings, "current.json"), "utf8")) as { generation: number };
    const generationRoot = join(host.storeRoots.mappings, "generations", String(generation));
    const mapping = join(generationRoot, (await readdir(generationRoot)).find((name) => name.includes("cards"))!);
    await writeFile(mapping, "{");
    expect(await recovery()).toBe("clear");
    await expect(saveSourceContent(source, { entry: host.entry, expected: String(expected), operationKey: "save", values: { [host.titleField]: "Changed" }, clear: [] })).rejects.toThrow();
    expect((await store.readAll()).mutationToken).toBe(expected);
  });
});
