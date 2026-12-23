import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture, call, pack, toolchain, PNG, review } from "./release-fixture";
import { createLocalSiteProjectApiService } from "../service";
import { readActivatedSiteRelease } from "../dev-reader";
import { project } from "../../../src/site-project/compiler/__tests__/fixtures";

describe("local release service", () => {
  it("production review and pinned build read bytes from the explicit isolated Assets root", async () => {
    const context = await fixture({ assets: true });
    const asset = await context.assets!.upload({ fileName: "isolated.png", declaredMimeType: "image/png", bytes: PNG });
    const value = project();
    value.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = `/uploaded-assets/asset-${asset.id}`;
    const service = createLocalSiteProjectApiService({ pack, testRoot: context.testRoot, assetsStoreRoot: context.assetRoot,
      toolchain: { ...toolchain, componentPack: value.componentPack } });
    const plan = await review(service, value, { selection: value.providers.content.flatMap((provider) => provider.entries.map((entry) => ({
      ref: { providerId: provider.id, modelId: entry.modelId, recordId: entry.id }, action: "publish",
    }))) });
    expect(plan.assetLock!.pins[0]!.checksum).toBe(asset.document.versions[0]!.checksum);
    const applied = await call<{ buildId: string }>(service, "apply", { plan });
    await call(service, "build", { projectId: value.id, buildId: applied.buildId });
    expect(await readFile(join(context.testRoot, "builds", applied.buildId, `asset-${plan.assetLock!.pins[0]!.url.split("/").at(-1)}`))).toEqual(Buffer.from(PNG));
  });
  it("refuses an activated release whose toolchain is not the installed one", async () => {
    const context = await fixture(), value = project();
    const service = createLocalSiteProjectApiService({ pack, testRoot: context.testRoot, assetsStoreRoot: context.assetRoot,
      toolchain: { ...toolchain, componentPack: value.componentPack } });
    const plan = await review(service, value);
    const applied = await call<{ buildId: string }>(service, "apply", { plan });
    const completed = await call<{ identity: { projectId: string; revision: string; buildId: string } }>(service, "build", { projectId: value.id, buildId: applied.buildId });
    await call(service, "activate", { ...completed.identity, expectedActive: null });
    const stamped = { ...toolchain, componentPack: value.componentPack };
    await expect(readActivatedSiteRelease({ testRoot: context.testRoot, toolchain: stamped })).resolves.toMatchObject({ release: { identity: completed.identity } });
    // A pack swap leaves the activated release unavailable rather than served
    // against components it was never built with.
    await expect(readActivatedSiteRelease({ testRoot: context.testRoot, toolchain: { ...stamped, installedPackDigest: "f".repeat(64) } }))
      .rejects.toThrow("Activated release toolchain does not match the current installed runtime.");
  });
});
