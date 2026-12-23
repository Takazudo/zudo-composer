import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deliveryStoreConformance } from "@takazudo/zudo-artifacts-store/testing";
import { createFilesystemContentStore } from "../../../src/content/storage/filesystem/store";
import { acquireAuthoringLease } from "../../edit/authoring-lease.mjs";
import type { ResolvedComposerConfig } from "../../config/config";
import { captureData } from "../codec";
import { dataDomainLayout } from "../inventory";
import { parseCommit, gitObjectId } from "../remote";
import { FileSyncStore } from "../store";
import { parseRemoteUrl, recoverSwap, setSyncRemote, syncClone, syncDirectoryFor, syncPull, syncPush, syncStatus, type ArtifactsSyncOptions } from "../sync";
import { copyDemoHost, demoPack, hostConfig, memoryWorld, type MemoryWorld } from "./support";

async function contentStore(config: ResolvedComposerConfig) {
  const [directory] = (await readdir(config.paths.content)).filter(name => name.startsWith("workspace-"));
  return createFilesystemContentStore({ contentRoot: join(config.paths.content, directory!) });
}
/** A real, valid edit through Composer's Content store. */
async function deleteEntry(config: ResolvedComposerConfig, id: string) {
  const store = await contentStore(config);
  expect(await store.deleteEntry(id)).toBe(true);
}
async function entryIds(config: ResolvedComposerConfig): Promise<string[]> {
  return (await (await contentStore(config)).readAll()).entries.map(entry => entry.id).sort();
}
async function checkout(world: MemoryWorld, config?: ResolvedComposerConfig): Promise<ArtifactsSyncOptions> {
  const options = world.options(config ?? await copyDemoHost("demo-sample"), await demoPack("demo-sample"));
  await setSyncRemote(options, { url: world.repository.remote, namespace: world.repository.namespace, name: world.repository.name });
  return options;
}
async function localDigest(options: ArtifactsSyncOptions) {
  return (await captureData({ dataRoot: options.composerConfig.paths.data, layout: dataDomainLayout(options.composerConfig.paths) })).digest;
}

describe("FileSyncStore", () => {
  for (const testCase of deliveryStoreConformance(async () => {
    const store = new FileSyncStore(await mkdtemp(join(tmpdir(), "zc-sync-store-")));
    return { store, enqueue: (intent) => store.enqueue(intent), state: async (id) => (await store.job(id))?.state, head: (key) => store.head(key) };
  })) it(testCase.name, testCase.run);
});

describe("Artifacts sync push", () => {
  it("pushes once, skips an unchanged push and batches later checkpoints in order", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    const first = await syncPush(a);
    expect(first.action).toBe("delivered");
    expect(world.remote.head(world.repository.name)).toBe(first.commit);
    expect(world.remote.pushCount(world.repository.name)).toBe(1);
    expect((await syncPush(a)).action).toBe("unchanged");
    expect(world.remote.pushCount(world.repository.name)).toBe(1);
    const commit = world.remote.object(world.repository.name, first.commit!)!;
    expect(gitObjectId(commit.type, commit.content)).toBe(first.commit);
    expect(new TextDecoder().decode(commit.content)).toContain(`Composer-Snapshot: ${first.digest}`);

    // Two checkpoints queued while the remote is unreachable are delivered as one push.
    const credentials = a.credentials!;
    a.credentials = { issue: async () => { throw new Error("offline"); } };
    await deleteEntry(a.composerConfig, "article-small-loops");
    expect((await syncPush(a)).action).toBe("pending");
    await deleteEntry(a.composerConfig, "article-moving-parts");
    expect((await syncPush(a)).action).toBe("pending");
    expect((await syncStatus(a)).jobs.map(job => job.state)).toEqual(["retry-wait", "retry-wait"]);
    a.credentials = credentials;
    const batched = await syncPush(a);
    expect(batched.action).toBe("delivered");
    expect(world.remote.pushCount(world.repository.name)).toBe(2);
    const head = world.remote.object(world.repository.name, batched.commit!)!;
    const middle = parseCommit(head.content).parents[0]!;
    expect(parseCommit(world.remote.object(world.repository.name, middle)!.content).parents).toEqual([first.commit]);
    expect((await syncStatus(a)).local).toBe("clean");
  });

  it("reconciles a dropped response without pushing again", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    world.remote.inject({ kind: "drop-response" });
    const result = await syncPush(a);
    expect(world.remote.pushCount(world.repository.name)).toBe(1);
    expect(result.action).toBe("delivered");
    expect(result.reports.flatMap(report => report.entries.map(entry => entry.action))).toEqual(expect.arrayContaining(["unknown", "reconciled-present"]));
    expect(world.remote.head(world.repository.name)).toBe(result.commit);
  });

  it("refuses while an editor holds the authoring lease", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    const lease = await acquireAuthoringLease(a.composerConfig.workspaceRoot, "editor");
    try {
      await expect(syncPush(a)).rejects.toMatchObject({ code: "authoring-busy" });
      await expect(syncPull(a)).rejects.toMatchObject({ code: "authoring-busy" });
      expect((await syncStatus(a)).local).toBe("busy");
    } finally { await lease.release(); }
  });

  it("records a conflict when the remote moved and resolves it with --on-top as a linear commit", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    await syncPush(a);
    const b = await checkout(world, hostConfig(await mkdtemp(join(tmpdir(), "zc-sync-b-"))));
    await syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) });
    await deleteEntry(b.composerConfig, "article-first-question");
    const theirs = await syncPush(b);
    await deleteEntry(a.composerConfig, "article-small-loops");
    const conflict = await syncPush(a);
    expect(conflict.action).toBe("conflict");
    expect((await syncStatus(a)).jobs.map(job => job.state)).toEqual(["conflict"]);
    const kept = await syncPush({ ...a, onTop: true });
    expect(kept.action).toBe("delivered");
    const head = world.remote.object(world.repository.name, kept.commit!)!;
    expect(parseCommit(head.content).parents).toEqual([theirs.commit]);
    expect((await syncStatus(a)).jobs).toEqual([]);
    // B is now behind with clean data: a plain pull fast-forwards to A's tree.
    expect((await syncPull(b)).action).toBe("pulled");
    expect(await entryIds(b.composerConfig)).toEqual(await entryIds(a.composerConfig));
  });
});

describe("Artifacts sync pull, clone and status", () => {
  it("clones into an absent root only, and a clean checkout fast-forwards", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    const pushed = await syncPush(a);
    const root = await mkdtemp(join(tmpdir(), "zc-sync-b-"));
    const b = world.options(hostConfig(root), await demoPack("demo-sample"));
    const cloned = await syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) });
    expect(cloned).toMatchObject({ action: "cloned", commit: pushed.commit, digest: pushed.digest });
    expect(await localDigest(b)).toBe(pushed.digest);
    await expect(syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) })).rejects.toMatchObject({ code: "target-exists" });

    expect((await syncPull(b)).action).toBe("up-to-date");
    await deleteEntry(a.composerConfig, "article-small-loops");
    const second = await syncPush(a);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(b.composerConfig.paths.data, "edit-plans"));
    await writeFile(join(b.composerConfig.paths.data, "edit-plans", "plan-1.json"), "{}");
    await mkdir(join(b.composerConfig.paths.data, "host-owner-capabilities"));
    await writeFile(join(b.composerConfig.paths.data, "host-owner-capabilities", "secret.json"), "{}");
    expect(await localDigest(b)).toBe(pushed.digest);
    const pulled = await syncPull(b);
    expect(await readFile(join(b.composerConfig.paths.data, "edit-plans", "plan-1.json"), "utf8")).toBe("{}");
    expect(await readdir(join(b.composerConfig.paths.data, "host-owner-capabilities"))).toEqual(["secret.json"]);
    expect(pulled).toMatchObject({ action: "pulled", commit: second.commit, digest: second.digest });
    expect(await entryIds(b.composerConfig)).not.toContain("article-small-loops");
    expect((await readdir(pulled.backup!)).sort()).toEqual((await readdir(a.composerConfig.paths.data)).sort());
    const status = await syncStatus({ ...b, remote: true });
    expect(status).toMatchObject({ local: "clean", remoteState: "same", jobs: [], missingAssets: [] });
  });

  it("refuses a dirty pull, and --discard-local keeps a restorable backup", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    await syncPush(a);
    const b = await checkout(world, hostConfig(await mkdtemp(join(tmpdir(), "zc-sync-b-"))));
    await syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) });
    await deleteEntry(a.composerConfig, "article-small-loops");
    await syncPush(a);
    await deleteEntry(b.composerConfig, "article-moving-parts");
    const mine = await localDigest(b);
    expect((await syncStatus(b)).local).toBe("changed");
    await expect(syncPull(b)).rejects.toMatchObject({ code: "dirty" });
    expect(await localDigest(b)).toBe(mine);
    const taken = await syncPull({ ...b, discardLocal: true });
    expect(taken.action).toBe("pulled");
    expect(await entryIds(b.composerConfig)).toEqual(await entryIds(a.composerConfig));
    const backupDigest = (await captureData({ dataRoot: taken.backup!, layout: dataDomainLayout(b.composerConfig.paths) })).digest;
    expect(backupDigest).toBe(mine);
    expect((await syncStatus(b)).backups.at(-1)).toMatchObject({ path: taken.backup, reason: "discard-local", digest: mine });
  });

  it("refuses to pull when asset bytes are missing, and changes nothing", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    await syncPush(a);
    await rm(world.assetDirectory, { recursive: true, force: true });
    const root = await mkdtemp(join(tmpdir(), "zc-sync-b-"));
    const b = world.options(hostConfig(root), await demoPack("demo-sample"));
    await expect(syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) })).rejects.toMatchObject({ code: "missing-assets" });
    expect(await readdir(root)).toEqual([expect.stringMatching(/cms\.zudo-sync/)]);
    expect((await syncStatus(a)).missingAssets.length).toBeGreaterThan(0);
  });

  it("leaves either the old or the new data root after an interrupted swap", async () => {
    for (const step of ["renamed-old", "renamed-new"] as const) {
      const world = await memoryWorld();
      const a = await checkout(world);
      await syncPush(a);
      const b = await checkout(world, hostConfig(await mkdtemp(join(tmpdir(), "zc-sync-b-"))));
      await syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) });
      const before = await localDigest(b);
      await deleteEntry(a.composerConfig, "article-small-loops");
      const pushed = await syncPush(a);
      await expect(syncPull({ ...b, onSwapStep: (current) => { if (current === step) throw new Error("crash"); } })).rejects.toThrow("crash");
      const directory = syncDirectoryFor(b.composerConfig);
      expect(await recoverSwap(directory)).toBe(step === "renamed-old" ? "rolled-forward" : "completed");
      expect(await localDigest(b)).toBe(pushed.digest);
      expect(before).not.toBe(pushed.digest);
      await rm(join(directory, ".sync.lock"), { force: true });
    }
  });

  it("refuses a pull while checkpoints are undelivered", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    await syncPush(a);
    const credentials = a.credentials!;
    a.credentials = { issue: async () => { throw new Error("offline"); } };
    await deleteEntry(a.composerConfig, "article-small-loops");
    expect((await syncPush(a)).action).toBe("pending");
    a.credentials = credentials;
    await expect(syncPull(a)).rejects.toMatchObject({ code: "pending-delivery" });
    const state = JSON.parse(await readFile(join(syncDirectoryFor(a.composerConfig), "state.json"), "utf8"));
    expect(JSON.stringify(state)).not.toContain("mem_");
  });

  it("validates staged data with Composer's readers before swapping", async () => {
    const world = await memoryWorld();
    const a = await checkout(world);
    await syncPush(a);
    const root = await mkdtemp(join(tmpdir(), "zc-sync-b-"));
    const b = { ...world.options(hostConfig(root)), validate: async () => { throw new Error("reader refused"); } };
    await expect(syncClone({ ...b, remote: parseRemoteUrl(world.repository.remote) })).rejects.toThrow("reader refused");
    await writeFile(join(root, "marker"), "");
    expect((await readdir(root)).sort()).toEqual(["cms.zudo-sync", "marker"]);
  });
});
