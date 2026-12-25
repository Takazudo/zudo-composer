import { expect, it } from "vitest";
import { createComponentCatalog } from "../../../src/composer/model/types";
import { compileSiteProject } from "../../../src/site-project/compiler";
import { coursePack, courseSite } from "../../host-document/__tests__/course-site";
import { projectRows, type SavedReadPolicy } from "../project";

it("shares occurrence coordinates across a scoped page and entry without exposing other field values", async () => {
  const project = courseSite();
  project.providers.content[0]!.entries.find(({ id }) => id === "drawing")!.values["course-photo"] = "/untouched.png";
  const result = await compileSiteProject(project, { componentCatalog: createComponentCatalog(coursePack.manifest), policy: "release" });
  if (result.status !== "ready") throw new Error(JSON.stringify(result.diagnostics));
  const compiled = { project, build: result.build, projectSourceRevision: "a".repeat(64), assetFiles: [], assetPins: [] };
  const snapshot = { digest: "a".repeat(64), project, assets: { lock: { pins: [] } } } as unknown as Parameters<typeof projectRows>[2];
  const read = (policy: SavedReadPolicy) => projectRows(compiled, coursePack.manifest, snapshot, policy);

  const scope: SavedReadPolicy = {
    workspaceId: "proof", site: "Studio", principal: "user", grantId: "test", permissionRevision: "1",
    pages: [{ path: "/", label: "Courses" }], assets: [],
    models: [{ providerId: "content-filesystem", modelId: "course", recordIds: ["drawing"],
      fieldIds: ["course-name"], labelFieldId: "course-photo", detailFieldId: "course-name" }],
  };
  const rows = read(scope);
  expect(rows.pages).toHaveLength(1);
  expect(rows.pages[0]?.locations.length).toBeGreaterThan(0);
  expect(rows.pages[0]?.locations).toEqual(rows.entries[0]?.impact.locations);
  expect(rows.entries[0]?.record).toMatchObject({ label: "drawing", detail: "Drawing" });
  expect(JSON.stringify(rows)).not.toContain("untouched");
  expect(JSON.stringify(rows)).not.toContain("Painting");
  expect(rows.models[0]?.count).toBe(1);

  const restricted = read({ ...scope, models: scope.models.map((model) => ({ ...model, fieldIds: [] })) });
  expect(restricted.entries[0]?.values).toEqual({});
  expect(restricted.entries[0]?.record.detail).toBe("");
  expect(restricted.pages[0]?.locations).toEqual([]);

  const narrowed = read({ ...scope, models: [] });
  expect(narrowed.entries).toEqual([]);
  expect(narrowed.pages[0]?.locations).toEqual([]);
  expect(narrowed.pages[0]?.groups).toEqual([]);
  expect(() => read({ ...scope, models: [...scope.models, ...scope.models] })).toThrow(/Ambiguous/);
});
