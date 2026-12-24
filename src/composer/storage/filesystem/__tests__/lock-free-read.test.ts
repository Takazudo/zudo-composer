import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { createFixtureDocument } from "../../../__tests__/fixtures";
import { createFilesystemCompositionStore } from "../index";
import { isMutationLockHeld, withMutationBarrier } from "../../../../shared/node-fs";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "composition-lock-free-read-")); roots.push(root);
  const store = await createFilesystemCompositionStore({ compositionsRoot: root, provideJsx: () => "jsx" });
  const record = { id: "a", createdAt: "2026-01-02T03:04:05.000Z", updatedAt: "2026-01-02T03:04:05.000Z", document: { ...createFixtureDocument(), id: "a" } };
  await store.put(record, "jsx");
  return { root, store, record };
}

it("reads current Compositions while another writer holds the mutation lock (#1198)", async () => {
  const { root, store, record } = await fixture();
  await withMutationBarrier(root, async () => {
    await expect(store.list()).resolves.toEqual([expect.objectContaining({ id: "a", derivedOutput: { recordId: "a", status: "current" } })]);
    await expect(store.get("a")).resolves.toMatchObject({ status: "loaded", record, derivedOutput: { recordId: "a", status: "current" } });
    await expect(store.snapshot()).resolves.toMatchObject({ records: [record] });
  });
  await expect(readFile(join(root, ".mutation.lock"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("still repairs stale derived output only under the lock", async () => {
  const { root, store } = await fixture();
  await writeFile(join(root, "composition-a.tsx"), "stale");
  await withMutationBarrier(root, async () => {
    const refusal = await store.list().catch((error: unknown) => error);
    expect(refusal).toMatchObject({ code: "conflict" });
    expect(isMutationLockHeld(refusal)).toBe(true);
  });
  expect(await readFile(join(root, "composition-a.tsx"), "utf8")).toBe("stale");
  await expect(store.list()).resolves.toEqual([expect.objectContaining({ derivedOutput: { recordId: "a", status: "repaired" } })]);
  expect(await readFile(join(root, "composition-a.tsx"), "utf8")).toBe("jsx");
});

it("takes the lock to roll a pending reviewed-edit journal forward before reading", async () => {
  const { root, store } = await fixture();
  await writeFile(join(root, ".reviewed-edit-journal.json"), "{}\n");
  await withMutationBarrier(root, async () => {
    await expect(store.snapshot()).rejects.toMatchObject({ code: "conflict" });
    await expect(store.get("a")).rejects.toMatchObject({ code: "conflict" });
  });
});
