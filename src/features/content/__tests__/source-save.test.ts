// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { ContentEntryRecord, ContentSnapshot } from "../../../content";
import { EditorialError, type ContentEditorialBoundary } from "../../../content/editorial";
import { sourceFieldWriter } from "../source-save";

function fixture() {
  const initial: ContentEntryRecord = { schemaVersion: 1, id: "row", modelId: "copy", generation: 3, lifecycle: "draft",
    createdAt: "2026-01-01", updatedAt: "2026-01-01", values: { title: "A", keep: 1, old: true } };
  const snapshot = { entries: [structuredClone(initial)], mutationToken: 7, providerId: "local", models: [] } as unknown as ContentSnapshot;
  let number = 0;
  const saveFields = vi.fn<ContentEditorialBoundary["saveFields"]>(async ({ entry, operationKey, expected }) =>
    ({ entry, operationKey, revisionId: null, expected: String(Number(expected) + 1) }));
  const save = sourceFieldWriter(initial, "local", async () => snapshot, { saveFields } as unknown as ContentEditorialBoundary, () => String(++number));
  return { save, saveFields, snapshot, draft: { ...initial, values: { title: "B", keep: 1 } } };
}

it("retries an uncertain delta before sending a new one with the acknowledged precondition", async () => {
  const { save, saveFields, draft } = fixture();
  saveFields.mockRejectedValueOnce(new Error("lost response"));
  await expect(save(draft)).rejects.toThrow("lost response");
  await save({ ...draft, values: { ...draft.values, title: "C" } });
  const requests = saveFields.mock.calls.map(([request]) => request);
  expect(requests).toHaveLength(3);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0]).toMatchObject({ expected: "7", operationKey: "1", values: { title: "B" }, clear: ["old"] });
  expect(requests[2]).toMatchObject({ expected: "8", operationKey: "2", values: { title: "C" }, clear: [] });
});
it("rejects a recycled entry and lifecycle changes before saving", async () => {
  const { save, saveFields, snapshot, draft } = fixture();
  snapshot.entries[0]!.generation++;
  await expect(save(draft)).rejects.toThrow("changed");
  await expect(save({ ...draft, lifecycle: "published" })).rejects.toThrow("fields");
  expect(saveFields).not.toHaveBeenCalled();
});
it("accepts corrections after a definite validation rejection", async () => {
  const { save, saveFields, draft } = fixture();
  saveFields.mockRejectedValueOnce(new EditorialError("invalid-value", "invalid"));
  await expect(save(draft)).rejects.toThrow("invalid");
  await save({ ...draft, values: { title: "OK" } });
  expect(saveFields).toHaveBeenCalledTimes(2);
  expect(saveFields.mock.calls[1]![0].operationKey).toBe("2");
});
