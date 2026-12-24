import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, readdir, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { project } from "../../../src/site-project/compiler/__tests__/fixtures";
import { compileSiteProject } from "../../../src/site-project/compiler";
import { serializeSiteProject } from "../../../src/site-project/model/canonical";
import { releaseJson } from "../../../src/site-project/api/review";
import { fixture, stageFor, sha, catalog, review, call, PNG, toolchain } from "./release-fixture";
import { createLocalSiteProjectStore, SITE_PROJECT_LOCAL_ROOT_ENV, SITE_PROJECT_LOCAL_ROOT_NAME } from "../store";
import { APP_ROOT } from "../../../plugins/roots.mjs";
import type { CompletedRelease, SiteProjectActiveSelection } from "../../../src/site-project/api/types";
import { readActivatedSiteRelease } from "../dev-reader";
const applyInput = (value = project()) => ({ project: value, stage: stageFor(value), expectedRevision: null, expectedActive: null, expectedGeneration: 0 });
async function build(value = project()) { const compiled = await compileSiteProject(value, { componentCatalog: catalog }); if (compiled.status !== "ready") throw new Error("Fixture compile failed"); return compiled.build; }
async function release(service: Parameters<typeof call>[0], plan: Awaited<ReturnType<typeof review>>, expectedActive: SiteProjectActiveSelection | null = null) {
  await call(service, "apply", { plan });
  const completed = await call<CompletedRelease>(service, "build", { projectId: plan.candidate.id, buildId: plan.buildId });
  await call(service, "activate", { ...completed.identity, expectedActive });
  return completed;
}
describe("immutable local release storage", () => {
  it("serializes A reconciliation before any B activation and preserves committed active on callback failure", async () => {
    const { store, testRoot } = await fixture(), a = applyInput(), b = applyInput({ ...project(), name: "B" });
    await store.apply(a); await store.apply({ ...b, expectedRevision: a.stage.revision, expectedGeneration: 1 });
    await store.complete({ stage: a.stage, build: await build(a.project) }); await store.complete({ stage: b.stage, build: await build(b.project) });
    const target = (stage: typeof a.stage) => ({ projectId: stage.projectId, revision: stage.revision, buildId: stage.buildId });
    const order: string[] = []; let started!: () => void, finish!: (value: "applied") => void;
    const beginning = new Promise<void>((resolve) => { started = resolve; });
    const first = store.activate({ target: target(a.stage), expectedActive: null, reconcile: async (_, generation) => { expect(generation).toBe(1); order.push("A-start"); started(); await new Promise<"applied">((resolve) => { finish = resolve; }); order.push("A-end"); return "applied"; } });
    await beginning; const other = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack });
    const second = other.activate({ target: target(b.stage), expectedActive: target(a.stage), reconcile: async (_, generation) => { expect(generation).toBe(2); order.push("B"); return "changed"; } });
    await new Promise((resolve) => setTimeout(resolve, 25)); expect(order).toEqual(["A-start"]); finish("applied");
    expect(await first).toMatchObject({ status: "ok", value: { reconciliation: "applied", activationGeneration: 1 } }); expect(await second).toMatchObject({ status: "ok", value: { reconciliation: "changed", activationGeneration: 2 } }); expect(order).toEqual(["A-start", "A-end", "B"]);
    expect(await store.activate({ target: target(a.stage), expectedActive: target(b.stage), reconcile: async () => { throw new Error("Browser unavailable"); } })).toMatchObject({ status: "ok", value: { active: target(a.stage), activationGeneration: 3, reconciliation: "unavailable" } });
  });
  it("requires the original active precondition and current CAS for discard receipt retries", async () => {
    const { store } = await fixture(); const a = applyInput(), b = applyInput({ ...project(), name: "Discard me" });
    await store.apply(a); await store.apply({ ...b, expectedRevision: a.stage.revision, expectedGeneration: 1 });
    const request = { projectId: b.stage.projectId, buildId: b.stage.buildId, expectedStageGeneration: 2, expectedActive: null };
    expect(await store.discard(request)).toEqual({ status: "ok", value: { active: null } });
    expect(await store.discard(request)).toEqual({ status: "ok", value: { active: null } });
    const active = { projectId: a.stage.projectId, revision: a.stage.revision, buildId: a.stage.buildId };
    expect(await store.discard({ ...request, expectedActive: active })).toEqual({ status: "conflict" });
    await store.complete({ stage: a.stage, build: await build() });
    expect(await store.activate({ target: active, expectedActive: null })).toMatchObject({ status: "ok" });
    expect(await store.discard(request)).toEqual({ status: "conflict" });
    expect(await store.discard({ ...request, expectedActive: active })).toEqual({ status: "conflict" });
  });
  it("binds discard retries to the original stage incarnation across restage ABA", async () => {
    const { store } = await fixture(); const input = applyInput();
    const first = await store.apply(input); expect(first).toMatchObject({ status: "ok", value: { stageGeneration: 1 } });
    const original = { projectId: input.stage.projectId, buildId: input.stage.buildId, expectedStageGeneration: 1, expectedActive: null };
    expect(await store.discard(original)).toMatchObject({ status: "ok" }); expect(await store.discard(original)).toMatchObject({ status: "ok" });
    expect(await store.apply({ ...input, expectedGeneration: 2 })).toMatchObject({ status: "ok", value: { stageGeneration: 3 } });
    expect(await store.list()).toMatchObject({ status: "ok", value: { stageGenerations: { [input.stage.buildId]: 3 } } });
    expect(await store.getStage({ projectId: input.stage.projectId, buildId: input.stage.buildId, approvalDigest: input.stage.planDigest })).toMatchObject({ status: "ok", stageGeneration: 3 });
    expect(await store.discard(original)).toEqual({ status: "conflict" });
    expect(await store.getStage({ projectId: input.stage.projectId, buildId: input.stage.buildId })).toMatchObject({ status: "ok" });
    const current = { ...original, expectedStageGeneration: 3 };
    expect(await store.discard(current)).toMatchObject({ status: "ok" }); expect(await store.discard(original)).toEqual({ status: "conflict" }); expect(await store.discard(current)).toMatchObject({ status: "ok" });
  });
  it.each(["visible-discarded", "head", "order", "duplicate", "approval", "incarnation"])("rejects canonical contradictory heads %s before idempotent success", async (kind) => {
    const { store, testRoot } = await fixture(); const a = applyInput(), b = applyInput({ ...project(), name: "B" });
    await store.apply(a); await store.apply({ ...b, expectedRevision: a.stage.revision, expectedGeneration: 1 });
    const path = join(testRoot, "heads.json"), heads = JSON.parse(await readFile(path, "utf8"));
    if (kind === "visible-discarded") heads.discarded[a.stage.buildId] = { identity: { projectId: a.stage.projectId, revision: a.stage.revision, buildId: a.stage.buildId }, stageGeneration: 1, expectedActive: null };
    if (kind === "head") heads.projects[a.stage.projectId] = { revision: a.stage.revision, buildId: a.stage.buildId };
    if (kind === "order") heads.stageOrder.reverse();
    if (kind === "duplicate") heads.stageOrder.push(a.stage.buildId);
    if (kind === "approval") heads.approvals = {};
    if (kind === "incarnation") delete heads.stageGenerations[a.stage.buildId];
    const corrupt = releaseJson(heads); await writeFile(path, corrupt);
    expect(await store.apply(a)).toMatchObject({ status: "unavailable" });
    expect(await store.discard({ projectId: a.stage.projectId, buildId: a.stage.buildId, expectedStageGeneration: 1, expectedActive: null })).toMatchObject({ status: "unavailable" });
    expect(await readFile(path, "utf8")).toBe(corrupt);
  });
  it("restores the immediately preceding project head, not the greatest hash", async () => {
    const { store } = await fixture();
    const candidates = Array.from({ length: 8 }, (_, index) => applyInput({ ...project(), name: `Candidate ${index}` })).sort((a, b) => a.stage.buildId < b.stage.buildId ? -1 : 1);
    const a = candidates[7]!, b = candidates[0]!, c = candidates[4]!;
    await store.apply(a); await store.apply({ ...b, expectedRevision: a.stage.revision, expectedGeneration: 1 }); await store.apply({ ...c, expectedRevision: b.stage.revision, expectedGeneration: 2 });
    expect(await store.discard({ projectId: c.stage.projectId, buildId: c.stage.buildId, expectedStageGeneration: 3, expectedActive: null })).toMatchObject({ status: "ok" });
    expect(await store.list()).toMatchObject({ status: "ok", value: { projects: [expect.objectContaining({ head: b.stage.revision })] } });
  });
  it("resumes a durable pinned Assets copy without consulting unavailable source bytes", async () => {
    const context = await fixture({ assets: true }); const asset = await context.assets!.upload({ fileName: "image.png", declaredMimeType: "image/png", bytes: PNG });
    const value = project(); value.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = `/uploaded-assets/asset-${asset.id}`;
    const plan = await review(context.service, value); await call(context.service, "apply", { plan });
    const staged = await context.store.getStage({ projectId: value.id, buildId: plan.buildId }); if (staged.status !== "ok") throw new Error("Stage missing");
    const compiled = await compileSiteProject(plan.candidate, { componentCatalog: catalog, assetLock: plan.assetLock! }); if (compiled.status !== "ready") throw new Error("Compile blocked");
    let once = true;
    const faulty = createLocalSiteProjectStore({ testRoot: context.testRoot, componentPack: catalog.pack, readAsset: async () => (async function* () { yield PNG; })(), fault(point) { if (once && point === "after-rename") { once = false; throw new Error("Copy acknowledged late"); } } });
    expect(await faulty.complete({ stage: staged.value, build: compiled.build })).toMatchObject({ status: "unavailable" });
    let reads = 0; const retry = createLocalSiteProjectStore({ testRoot: context.testRoot, componentPack: catalog.pack, readAsset: async () => { reads++; throw new Error("Source offline"); } });
    expect(await retry.complete({ stage: staged.value, build: compiled.build })).toMatchObject({ status: "ok" }); expect(reads).toBe(0);
    await writeFile(join(context.testRoot, "builds", plan.buildId, `asset-${asset.document.versions[0]!.url.split("/").at(-1)}`), "corrupt");
    expect(await retry.getCompleted({ projectId: value.id, buildId: plan.buildId })).toMatchObject({ status: "unavailable" });
  });
  it("reads only verified active release bytes and switches the exact pinned Assets namespace atomically", async () => {
    const context = await fixture({ assets: true });
    expect(await context.store.readActiveRelease()).toEqual({ status: "ok", value: null });
    const firstAsset = await context.assets!.upload({ fileName: "first.png", declaredMimeType: "image/png", bytes: PNG });
    const firstProject = project(); firstProject.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = `/uploaded-assets/asset-${firstAsset.id}`;
    const firstPlan = await review(context.service, firstProject), first = await release(context.service, firstPlan);
    const firstPin = first.stage.assetLock!.pins[0]!;
    expect(await context.store.readActiveRelease()).toMatchObject({ status: "ok", value: { project: { id: first.identity.projectId }, release: { identity: first.identity, completionDigest: first.completionDigest } } });
    expect(await context.store.readActiveAsset(firstPin.url)).toMatchObject({ status: "ok", value: { bytes: PNG, mimeType: "image/png", identity: first.identity } });
    expect(await context.store.readActiveAsset(`/uploaded-assets/../${firstPin.url.split("/").at(-1)}`)).toEqual({ status: "not-found" });
    expect(await context.store.readActiveAsset(`/uploaded-assets/sha256-${"f".repeat(64)}.png`)).toEqual({ status: "not-found" });

    const liveVersion = join(context.assetRoot, "versions", firstAsset.document.versions[0]!.url.split("/").at(-1)!);
    await writeFile(liveVersion, new Uint8Array([...PNG, 9]));
    expect(await context.store.readActiveAsset(firstPin.url)).toMatchObject({ status: "ok", value: { bytes: PNG } });

    const copied = join(context.testRoot, "builds", first.identity.buildId, `asset-${firstPin.url.split("/").at(-1)}`);
    await writeFile(copied, "digest mismatch");
    expect(await context.store.readActiveAsset(firstPin.url)).toMatchObject({ status: "unavailable", message: expect.stringContaining("integrity") });
    await writeFile(copied, PNG);

    const secondAsset = await context.assets!.upload({ fileName: "second.png", declaredMimeType: "image/png", bytes: new Uint8Array([...PNG, 7]) });
    const secondProject = structuredClone(firstProject); secondProject.providers.compositions[0]!.records[0]!.document.root[0]!.props.href = `/uploaded-assets/asset-${secondAsset.id}`;
    const secondPlan = await review(context.service, secondProject, { expectedRevision: first.identity.revision, expectedActive: first.identity });
    const second = await release(context.service, secondPlan, first.identity), secondPin = second.stage.assetLock!.pins[0]!;
    expect(secondPin.url).not.toBe(firstPin.url);
    expect(await context.store.readActiveAsset(firstPin.url)).toEqual({ status: "not-found" });
    expect(await context.store.readActiveAsset(secondPin.url)).toMatchObject({ status: "ok", value: { bytes: new Uint8Array([...PNG, 7]), identity: second.identity } });
  });
  it("fails the development delivery seam closed when installed bytes differ from an active stage attestation", async () => {
    const context = await fixture(), plan = await review(context.service, project());
    await release(context.service, plan);
    await expect(readActivatedSiteRelease({ testRoot: context.testRoot, toolchain })).resolves.toMatchObject({ release: { stage: { toolchain } } });
    await expect(readActivatedSiteRelease({ testRoot: context.testRoot, toolchain: { ...toolchain, installedPackDigest: "f".repeat(64) } })).rejects.toThrow(/current installed runtime/);
  });
  it.each(["apply", "build", "activate", "discard"].flatMap((operation) => ["unlink", "rmdir", "sync"].map((step) => ({ operation, step }))))("reports committed $operation cleanup $step as uncertain and retries idempotently", async ({ operation, step }) => {
    const { store, testRoot } = await fixture(); const input = applyInput(), output = await build();
    const identity = { projectId: input.stage.projectId, revision: input.stage.revision, buildId: input.stage.buildId };
    if (operation !== "apply") await store.apply(input);
    if (operation === "activate") await store.complete({ stage: input.stage, build: output });
    let once = true; const faulty = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack, fault(point) { if (once && point === `lock-cleanup-${step}`) { once = false; throw new Error("Cleanup failed"); } } });
    const run = (target: typeof store) => operation === "apply" ? target.apply(input) : operation === "build" ? target.complete({ stage: input.stage, build: output }) : operation === "activate" ? target.activate({ target: identity, expectedActive: null }) : target.discard({ projectId: identity.projectId, buildId: identity.buildId, expectedStageGeneration: 1, expectedActive: null });
    expect(await run(faulty)).toMatchObject({ status: "uncertain", identity, message: expect.stringContaining(identity.buildId) });
    expect(await run(store)).toMatchObject({ status: "ok" });
  });
  it("keeps precommit cleanup failure distinct from a committed mutation", async () => {
    const { testRoot } = await fixture(); let once = true;
    const faulty = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack, fault(point) { if (point === "after-write") throw new Error("Write failed before commit"); if (once && point === "lock-cleanup-unlink") { once = false; throw new Error("Cleanup also failed"); } } });
    expect(await faulty.apply(applyInput())).toMatchObject({ status: "unavailable" });
  });
  it("hides abandoned files and can restage equivalent inputs with a new idempotent approval receipt", async () => {
    const { store } = await fixture(); const first = applyInput();
    expect(await store.apply({ ...first, verifyApproval: async () => false })).toEqual({ status: "conflict" });
    expect(await store.get(first.stage)).toEqual({ status: "not-found" }); expect(await store.list()).toMatchObject({ status: "ok", value: { projects: [] } });
    const next = { ...first, stage: { ...first.stage, planDigest: "e".repeat(64) } };
    expect(await store.apply(next)).toMatchObject({ status: "ok" }); expect(await store.apply(next)).toMatchObject({ status: "ok" });
    expect(await store.getStage({ projectId: next.stage.projectId, buildId: next.stage.buildId, approvalDigest: next.stage.planDigest })).toMatchObject({ status: "ok" });
    expect(await store.getStage({ projectId: next.stage.projectId, buildId: next.stage.buildId, approvalDigest: first.stage.planDigest })).toEqual({ status: "not-found" });
    await store.discard({ projectId: next.stage.projectId, buildId: next.stage.buildId, expectedStageGeneration: 1, expectedActive: null });
    expect(await store.apply({ ...next, expectedGeneration: 2, stage: { ...next.stage, planDigest: "f".repeat(64) } })).toMatchObject({ status: "ok" });
  });
  it("lists immutable stages for multiple provider-neutral project identities", async () => {
    const { store } = await fixture(); await store.apply(applyInput());
    await store.apply({ ...applyInput({ ...project(), id: "another-site" }), expectedGeneration: 1 });
    expect(await store.list()).toMatchObject({ status: "ok", value: { projects: [expect.objectContaining({ projectId: "another-site" }), expect.objectContaining({ projectId: "compiler-site" })] } });
  });
  it("stages exact canonical revisions without changing the active release, and retains completed dependencies", async () => {
    const { store } = await fixture(); const first = applyInput();
    expect(first.stage.revision).toBe(sha(serializeSiteProject(first.project)));
    expect(await store.apply(first)).toMatchObject({ status: "ok", value: { active: null } });
    expect(await store.activate({ target: { projectId: first.stage.projectId, revision: first.stage.revision, buildId: first.stage.buildId }, expectedActive: null })).toEqual({ status: "not-found" });
    expect(await store.complete({ stage: first.stage, build: await build() })).toMatchObject({ status: "ok" });
    const active = { projectId: first.stage.projectId, revision: first.stage.revision, buildId: first.stage.buildId };
    expect(await store.activate({ target: active, expectedActive: null })).toMatchObject({ status: "ok" });
    const changed = applyInput({ ...project(), name: "New" });
    expect(await store.apply(changed)).toEqual({ status: "conflict" });
    expect(await store.apply({ ...changed, expectedRevision: active.revision, expectedActive: active, expectedGeneration: 1 })).toMatchObject({ status: "ok", value: { active } });
    expect(await store.get(active)).toMatchObject({ status: "ok", value: { project: { name: first.project.name } } });
    expect(await store.discard({ projectId: active.projectId, buildId: active.buildId, expectedStageGeneration: 1, expectedActive: active })).toEqual({ status: "conflict" });
    expect(await store.discard({ projectId: changed.stage.projectId, buildId: changed.stage.buildId, expectedStageGeneration: 2, expectedActive: active })).toMatchObject({ status: "ok" });
    expect(await store.discard({ projectId: changed.stage.projectId, buildId: changed.stage.buildId, expectedStageGeneration: 2, expectedActive: active })).toEqual({ status: "ok", value: { active } });
    expect(await store.discard({ projectId: changed.stage.projectId, buildId: changed.stage.buildId, expectedStageGeneration: 2, expectedActive: null })).toEqual({ status: "conflict" });
    expect(await store.readActiveProject()).toMatchObject({ status: "ok", value: { buildId: active.buildId } });
  });
  it.each([1, 2, 3, 4])("supports idempotent stages and concurrent distinct writers with generation/project CAS %#", async () => {
    const { store, testRoot } = await fixture(); const a = applyInput(), b = applyInput({ ...project(), name: "Other" });
    const other = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack });
    const results = await Promise.all([store.apply(a), other.apply(b)]);
    expect(results.map(({ status }) => status).sort(), JSON.stringify(results)).toEqual(["conflict", "ok"]);
    const winner = results[0]!.status === "ok" ? a : b;
    expect(await other.apply(winner)).toMatchObject({ status: "ok" });
  });
  it("enforces cross-process CAS", async () => {
    const { testRoot, store } = await fixture(); await store.list();
    // Keep the stale lock: this spec covers both concurrent stale-lock recovery and the CAS race.
    await mkdir(join(testRoot, ".transaction-lock")); await writeFile(join(testRoot, ".transaction-lock", "owner.json"), JSON.stringify({ pid: 2147483647, nonce: "a".repeat(24) }));
    // Above the store's 10s production default so a starved runner has more room for one child to
    // win; still well under the server project's testTimeout: 60_000 (vitest.config.ts) so genuine
    // exhaustion is a nameable lock timeout, not an opaque vitest kill. Child boot and ensureRoot()
    // are outside this budget because the deadline starts after them.
    const lockTimeoutMs = 12_000;
    const run = (name: string) => new Promise<{ name: string; status: string; message?: string }>((done, fail) => { const child = spawn(process.execPath, ["--import", "tsx", join(process.cwd(), "server/site-project-local/__tests__/store-worker.ts"), testRoot, name, String(lockTimeoutMs)], { stdio: ["ignore", "pipe", "pipe"] }); let stdout = "", stderr = ""; child.stdout.on("data", (value) => { stdout += String(value); }); child.stderr.on("data", (value) => { stderr += String(value); }); child.on("error", fail); child.on("close", (code) => code === 0 ? done({ name, ...JSON.parse(stdout) as { status: string; message?: string } }) : fail(new Error(stderr))); });
    const results = await Promise.all([run("A"), run("B")]);
    expect(results.map(({ status }) => status).sort(), JSON.stringify(results)).toEqual(["conflict", "ok"]);
  });
  it("never exposes a partly written lock owner to a concurrent writer's stale-lock recovery", async () => {
    let paused!: () => void; const reached = new Promise<void>((resolveReached) => { paused = resolveReached; });
    let resume!: () => void; const gate = new Promise<void>((resolveGate) => { resume = resolveGate; });
    let armed = false; const { store, testRoot } = await fixture({ async fault(point) { if (armed && point === "lock-owner-pending") { armed = false; paused(); await gate; } } });
    await store.list(); armed = true; const first = store.apply(applyInput()); await reached;
    const lock = join(testRoot, ".transaction-lock");
    expect((await readdir(lock)).filter((name) => name === "owner.json")).toEqual([]);
    const second = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack, lockTimeoutMs: 200 });
    expect(await second.apply(applyInput({ ...project(), name: "B" }))).toMatchObject({ status: "unavailable", message: expect.stringContaining("writer lock unavailable") });
    resume(); expect(await first).toMatchObject({ status: "ok" });
  });
  it.each(["after-write", "after-file-sync", "after-close", "before-rename", "after-rename", "after-directory-sync", "stage-files-durable"])("recovers staging interruption at %s without an active change", async (point) => {
    let failed = false; const { store, testRoot } = await fixture({ fault(current) { if (!failed && current === point) { failed = true; throw new Error("interrupted"); } } });
    expect(await store.apply(applyInput())).toMatchObject({ status: "unavailable" });
    const retry = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack });
    expect(await retry.apply(applyInput())).toMatchObject({ status: "ok", value: { active: null } });
  });
  it("keeps active through partial build failure and verifies all completion digests before activation", async () => {
    const { store, testRoot } = await fixture(); const first = applyInput(); await store.apply(first); const output = await build(); await store.complete({ stage: first.stage, build: output });
    const active = { projectId: first.stage.projectId, revision: first.stage.revision, buildId: first.stage.buildId }; await store.activate({ target: active, expectedActive: null });
    const second = applyInput({ ...project(), name: "Changed" }); await store.apply({ ...second, expectedRevision: active.revision, expectedActive: active, expectedGeneration: 1 });
    let failed = false; const faulty = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack, fault(point) { if (!failed && point === "build-files-durable") { failed = true; throw new Error("crash"); } } });
    expect(await faulty.complete({ stage: second.stage, build: await build(second.project) })).toMatchObject({ status: "unavailable" });
    expect(await store.activate({ target: { projectId: second.stage.projectId, revision: second.stage.revision, buildId: second.stage.buildId }, expectedActive: active })).toEqual({ status: "not-found" });
    expect(await store.readActiveProject()).toMatchObject({ status: "ok", value: { buildId: active.buildId } });
    expect(await store.complete({ stage: second.stage, build: await build(second.project) })).toMatchObject({ status: "ok" });
    await writeFile(join(testRoot, "builds", second.stage.buildId, "build.json"), "corrupt");
    expect(await store.activate({ target: { projectId: second.stage.projectId, revision: second.stage.revision, buildId: second.stage.buildId }, expectedActive: active })).toMatchObject({ status: "unavailable" });
    expect(await store.readActiveProject()).toMatchObject({ status: "ok", value: { buildId: active.buildId } });
  });
  it("reports post-rename activation uncertainty and recovers by exact idempotent retry", async () => {
    const { store, testRoot } = await fixture(); const input = applyInput(); await store.apply(input); await store.complete({ stage: input.stage, build: await build() });
    const target = { projectId: input.stage.projectId, revision: input.stage.revision, buildId: input.stage.buildId };
    let renames = 0; const faulty = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack, fault(point) { if (point === "after-rename" && ++renames === 2) throw new Error("Lost acknowledgement"); } });
    expect(await faulty.activate({ target, expectedActive: null })).toMatchObject({ status: "uncertain", message: expect.stringContaining("Inspect exact") });
    expect(await store.readActiveProject()).toMatchObject({ status: "ok", value: { buildId: target.buildId } });
    expect(await store.activate({ target, expectedActive: null })).toEqual({ status: "ok", value: { active: target, activationGeneration: 1, reconciliation: "unavailable" } });
  });
  it("refuses symlinks, unknown schema files, and preserves their targets", async () => {
    const { testRoot, parent, store } = await fixture(); await store.list(); const outside = join(parent, "outside"); await mkdir(outside); await writeFile(join(outside, "keep"), "keep");
    await symlink(outside, join(parent, "linked")); expect(await createLocalSiteProjectStore({ testRoot: join(parent, "linked") }).list()).toMatchObject({ status: "unavailable" });
    await symlink(join(outside, "keep"), join(testRoot, "stages", `${"a".repeat(64)}.json`)); expect(await store.list()).toMatchObject({ status: "unavailable" });
    expect(await readFile(join(outside, "keep"), "utf8")).toBe("keep");
    await rm(join(testRoot, "stages", `${"a".repeat(64)}.json`)); await writeFile(join(testRoot, "active-build.json"), "old"); expect(await store.list()).toMatchObject({ status: "unavailable" });
  });
  it("does not steal a live writer lock and recovers a provably dead writer", async () => {
    const { store, testRoot } = await fixture(); await store.list(); const lock = join(testRoot, ".transaction-lock"); await mkdir(lock); await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, nonce: "a".repeat(24) }));
    expect(await createLocalSiteProjectStore({ testRoot, lockTimeoutMs: 15 }).list()).toMatchObject({ status: "unavailable", message: expect.stringContaining("Release writer lock unavailable") });
    await writeFile(join(lock, "owner.json"), JSON.stringify({ pid: 2147483647, nonce: "a".repeat(24) })); expect(await store.list()).toMatchObject({ status: "ok" });
  });
  it("supports a symlinked ancestor but rejects root replacement during writes", async () => {
    const { parent } = await fixture(); const real = join(parent, "real"); await mkdir(real); await symlink(real, join(parent, "alias"));
    const testRoot = join(parent, "alias", "root"), store = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack }); expect(await store.apply(applyInput())).toMatchObject({ status: "ok" });
    const otherRoot = join(parent, "other"); await mkdir(otherRoot);
    let swapped = false; const faulty = createLocalSiteProjectStore({ testRoot, componentPack: catalog.pack, fault: async (point) => { if (!swapped && point === "after-close") { swapped = true; await rename(join(parent, "alias"), join(parent, "old-alias")); await symlink(otherRoot, join(parent, "alias")); } } });
    expect(await faulty.apply({ ...applyInput({ ...project(), name: "Changed" }), expectedRevision: applyInput().stage.revision, expectedGeneration: 1 })).toMatchObject({ status: "unavailable" });
  });
  it("uses the explicit disposable environment root", async () => {
    const { testRoot } = await fixture(); const prior = process.env[SITE_PROJECT_LOCAL_ROOT_ENV]; process.env[SITE_PROJECT_LOCAL_ROOT_ENV] = testRoot;
    try { expect(createLocalSiteProjectStore().root).toBe(testRoot); } finally { if (prior === undefined) delete process.env[SITE_PROJECT_LOCAL_ROOT_ENV]; else process.env[SITE_PROJECT_LOCAL_ROOT_ENV] = prior; }
  });
  it("roots disposable release state under the host project, never the package directory", async () => {
    const { parent } = await fixture();
    async function snapshot(path: string): Promise<unknown> {
      const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (!stat) return null;
      // Ignore access time: reading the snapshot itself may update it. Keep
      // write metadata as well as bytes so even same-content writes are caught.
      const metadata = { mode: stat.mode, ino: stat.ino, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
      if (stat.isSymbolicLink()) return { ...metadata, target: await readlink(path) };
      if (stat.isDirectory()) {
        // Existing releases can contain many files; avoid opening them all at once.
        const entries: [string, unknown][] = [];
        for (const name of (await readdir(path)).sort()) entries.push([name, await snapshot(join(path, name))]);
        return { ...metadata, entries };
      }
      if (stat.isFile()) return { ...metadata, digest: sha((await readFile(path)).toString("base64")) };
      return metadata;
    }
    const foreignRoots = [...new Set([APP_ROOT, process.cwd()])].map((root) => join(root, SITE_PROJECT_LOCAL_ROOT_NAME));
    const before = await Promise.all(foreignRoots.map(snapshot));
    const prior = process.env[SITE_PROJECT_LOCAL_ROOT_ENV]; delete process.env[SITE_PROJECT_LOCAL_ROOT_ENV];
    try {
      const store = createLocalSiteProjectStore({ workspaceRoot: parent, componentPack: catalog.pack });
      expect(store.root).toBe(join(parent, SITE_PROJECT_LOCAL_ROOT_NAME));
      expect(await store.apply(applyInput())).toMatchObject({ status: "ok" });
      expect(await readdir(join(parent, SITE_PROJECT_LOCAL_ROOT_NAME))).toContain("heads.json");
      // The installed package directory and the working directory are not the
      // host: existing release state must remain untouched, and absent state
      // must stay absent. Never remove a user's state to prepare this assertion.
      expect(await Promise.all(foreignRoots.map(snapshot))).toEqual(before);
    } finally { if (prior === undefined) delete process.env[SITE_PROJECT_LOCAL_ROOT_ENV]; else process.env[SITE_PROJECT_LOCAL_ROOT_ENV] = prior; }
  });
});
