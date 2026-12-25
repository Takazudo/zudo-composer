// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createContentEntryRecord, createContentModelRecord } from "../library";
import { createFilesystemContentStore } from "../storage/filesystem/store";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const timestamp = "2026-01-01T00:00:00.000Z";
const model = createContentModelRecord({ name: "Notes", kind: "collection", fields: [{ id: "title", key: "title", label: "Title", kind: "text", required: false }] }, { id: "notes", timestamp });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "content-edit-conflict-")); roots.push(root);
  const store = await createFilesystemContentStore({ contentRoot: root });
  await store.seed({ models: [model], entries: ["one", "two"].map(id => createContentEntryRecord("notes", { title: id }, { id, timestamp })) });
  const edit = (recordId: string, title: string, expectedMutationToken: number, key: string) => store.editEntry({
    entry: { providerId: store.provider.id, modelId: "notes", recordId }, expectedMutationToken, operation: { kind: "set-fields", key },
    provenance: { actor: { id: "editor" }, source: "test" }, fingerprint: key, values: () => ({ title }),
  });
  return { store, edit, before: await store.readAll() };
}
const title = async (store: Awaited<ReturnType<typeof fixture>>["store"], id: string) => (await store.readAll()).entries.find(entry => entry.id === id)!.values.title;

it("saves an Entry prepared before another Entry changed", async () => {
  const { store, edit, before } = await fixture();
  await edit("one", "one by A", before.mutationToken, "a");
  await edit("two", "two by B", before.mutationToken, "b");
  expect([await title(store, "one"), await title(store, "two")]).toEqual(["one by A", "two by B"]);
});

it("refuses an edit prepared before the same Entry changed, writing nothing", async () => {
  const { store, edit, before } = await fixture();
  await edit("one", "one by A", before.mutationToken, "a");
  const after = await store.readAll();
  await expect(edit("one", "one by B", before.mutationToken, "b")).rejects.toMatchObject({ code: "conflict" });
  expect(await store.readAll()).toEqual(after);
});

it("refuses a token from the future", async () => {
  const { edit, before } = await fixture();
  await expect(edit("one", "x", before.mutationToken + 1, "future")).rejects.toMatchObject({ code: "conflict" });
});
