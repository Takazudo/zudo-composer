import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { ProductionProviderIntegration } from "../../../app/provider-integration";
import { componentCatalog, entry, project } from "../../../site-project/compiler/__tests__/fixtures";
import { serializeSiteProject } from "../../../site-project/model/canonical";
import { releaseJson } from "../../../site-project/api/review";
import type { SiteProjectApiRequest, SiteProjectApiResponse, StagedRelease } from "../../../site-project/api/types";
import { createReleaseController } from "../controller";

afterEach(() => vi.unstubAllGlobals());

function retainedStage() {
  vi.stubGlobal("crypto", webcrypto);
  const captured = project({ entries: [entry("item", "Saved A")] });
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const revision = hash(serializeSiteProject(captured));
  const toolchain = {
    compiler: "test", componentPack: captured.componentPack, packSpecifier: "@fixture/pack/composer-pack",
    packSource: "workspace:*", installedPackDigest: "c".repeat(64), contractDigest: "d".repeat(64),
  };
  const buildId = hash(releaseJson({ projectRevision: revision, assetLock: null, toolchain }));
  const stage: StagedRelease = {
    schemaVersion: 2, projectId: captured.id, revision, buildId, assetLock: null, toolchain, planDigest: "a".repeat(64), publication: [],
  };
  const target = { projectId: stage.projectId, buildId, stageGeneration: 4 };
  const integration = { componentProvider: { manifest: componentCatalog.pack, catalog: componentCatalog }, subscribeChanges: () => () => {}, captureWorkspace: vi.fn() } as unknown as ProductionProviderIntegration;
  const stored = { project: captured, revision };
  const retained = { stage, stageGeneration: target.stageGeneration };
  const request = vi.fn(async (query: SiteProjectApiRequest): Promise<SiteProjectApiResponse> => {
    let result: unknown;
    switch (query.operation) {
      case "describe": result = { protocolVersion: 2, capabilities: { immutableStage: true }, toolchain }; break;
      case "list": result = { projects: [{ projectId: captured.id, head: revision, stages: [buildId] }], active: null, generation: 5, stageGenerations: { [buildId]: 4 } }; break;
      case "stage": result = structuredClone(retained); break;
      case "completed": return { ok: false, error: { code: "not-found", message: "Unbuilt" } };
      case "get": result = structuredClone(stored); break;
      default: throw new Error("Only read operations allowed.");
    }
    return { ok: true, result } as SiteProjectApiResponse;
  });
  const controller = createReleaseController(integration, { available: true, request, subscribe: () => () => {}, dispose: () => {} });
  return { controller, target, stored, retained, request, integration };
}

it("inspects an exact reopened stage without a plan, a working capture or a build", async () => {
  const { controller, target, stored, request, integration } = retainedStage();
  await controller.selectStage(target);
  await controller.inspectStagedProject();
  expect(controller.getSnapshot()).toMatchObject({ phase: "staged", error: null, working: null, plan: null, stagedProject: stored.project });
  expect(request.mock.calls.map(([request]) => request.operation)).toEqual(["list", "stage", "completed", "get", "stage"]);
  expect(request.mock.calls[3]?.[0]).toEqual({ protocolVersion: 2, operation: "get", projectId: target.projectId, revision: stored.revision });
  expect(integration.captureWorkspace).not.toHaveBeenCalled();
  controller.newReview();
  expect(controller.getSnapshot().stagedProject).toBeNull();
  controller.dispose();
});

it.each(["wrong revision", "different project bytes", "changed incarnation", "different toolchain"] as const)("refuses staged data with %s", async mismatch => {
  const { controller, target, stored, retained } = retainedStage();
  if (mismatch === "different toolchain") retained.stage.toolchain.compiler = "other";
  await controller.selectStage(target);
  if (mismatch === "wrong revision") stored.revision = "b".repeat(64);
  if (mismatch === "different project bytes") stored.project.name = "Newer B";
  if (mismatch === "changed incarnation") retained.stageGeneration++;
  await controller.inspectStagedProject();
  expect(controller.getSnapshot().stagedProject).toBeNull();
  expect(controller.getSnapshot().error).toMatch(/do not match|incarnation changed/);
  controller.dispose();
});

it("previews only a retained A without requesting a working capture, build or activation", async () => {
  const { controller, target, request, integration } = retainedStage();
  await controller.selectStage(target);
  await controller.inspectStagedProject(true);
  expect(controller.getSnapshot().error).toBeNull();
  expect(controller.getSnapshot().stagedPreview?.routes.length).toBeGreaterThan(0);
  expect(request.mock.calls.map(([query]) => query.operation)).toEqual(["list", "stage", "completed", "get", "describe", "stage"]);
  expect(integration.captureWorkspace).not.toHaveBeenCalled();
  controller.closePreview();
  expect(controller.getSnapshot().stagedPreview).toBeNull();
  controller.dispose();
});

it.each(["missing", "denied", "replaced"] as const)("removes a previous preview when the stage is %s", async reason => {
  const { controller, target, retained, request } = retainedStage();
  await controller.selectStage(target);
  await controller.inspectStagedProject(true);
  expect(controller.getSnapshot().stagedPreview).toBeTruthy();
  if (reason === "replaced") retained.stageGeneration++;
  else request.mockRejectedValueOnce(new Error(reason));
  await controller.inspectStagedProject(true);
  expect(controller.getSnapshot().stagedPreview).toBeNull();
  expect(controller.getSnapshot().error).toContain(reason === "replaced" ? "incarnation" : reason);
  controller.dispose();
});
