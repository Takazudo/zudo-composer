import { expect, it } from "vitest";
import { contentPreviewFixture } from "../../host-document/__tests__/content-preview-fixture";
import { projectRows, type SavedReadPolicy } from "../project";

it("shares occurrence coordinates across a scoped page and entry without exposing other field values", async () => {
  const { snapshot, compiled, manifest } = await contentPreviewFixture(true);
  const scope: SavedReadPolicy = {
    workspaceId: "proof", site: "Studio", principal: "user", grantId: "test", permissionRevision: "1",
    pages: [{ path: "/", label: "Course" }], assets: [],
    models: [{ providerId: "content-filesystem", modelId: "course", recordIds: ["consultation"],
      fieldIds: ["course-price"], labelFieldId: "course-private", detailFieldId: "course-price" }],
  };
  const input = { ...snapshot, assets: { lock: { pins: [] } } } as unknown as typeof snapshot;
  const result = projectRows(compiled, manifest, input, scope);
  expect(result.pages).toHaveLength(1);
  expect(result.pages[0]?.locations.length).toBeGreaterThan(0);
  expect(result.pages[0]?.locations).toEqual(result.entries[0]?.impact.locations);
  expect(result.entries[0]?.record).toMatchObject({ label: "consultation", detail: "100" });
  expect(JSON.stringify(result)).not.toContain("untouched");
  expect(result.models[0]?.count).toBe(1);
  const restricted = projectRows(compiled, manifest, input, { ...scope, models: scope.models.map(model => ({ ...model, fieldIds: [] })) });
  expect(restricted.entries[0]?.values).toEqual({});
  expect(restricted.entries[0]?.record.detail).toBe("");
  expect(restricted.pages[0]?.locations).toEqual([]);
  const narrowed = projectRows(compiled, manifest, input, { ...scope, models: [] });
  expect(narrowed.entries).toEqual([]);
  expect(narrowed.pages[0]?.locations).toEqual([]);
  expect(narrowed.pages[0]?.groups).toEqual([]);
  expect(() => projectRows(compiled, manifest, input, { ...scope, models: [...scope.models, ...scope.models] })).toThrow(/Ambiguous/);
});
