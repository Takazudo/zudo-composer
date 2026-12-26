import { spawnSync } from "node:child_process";
import { mkdtemp, lstat, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { acquireAuthoringLease } from "../authoring-lease.mjs";
it("excludes another process owner and joins concurrent shutdown before unlocking", async () => {
  const root = await mkdtemp(join(tmpdir(), "authoring-lease-"));
  try {
    const lease = await acquireAuthoringLease(root, "server");
    await expect(acquireAuthoringLease(root, "cli")).rejects.toMatchObject({ code: "authoring-busy" });
    const first = lease.release(), second = lease.release();
    expect(first).toBe(second);
    await second;
    await expect(lstat(join(root, ".zudo-authoring.lock"))).rejects.toMatchObject({ code: "ENOENT" });
    const reopened = await acquireAuthoringLease(root, "cli");
    await reopened.release();
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("says who holds the project, and that a process which ended without releasing it left only the file", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "authoring-lease-left-")));
  const path = join(root, ".zudo-authoring.lock");
  try {
    const lease = await acquireAuthoringLease(root, "dev-server");
    await expect(acquireAuthoringLease(root, "cli")).rejects.toThrow(`another process has this project open (dev-server, process ${process.pid}, since `);
    await lease.release();
    const { pid } = spawnSync(process.execPath, ["--version"]);
    const left = JSON.stringify({ pid, owner: "dev-server", createdAt: "2026-01-01T00:00:00.000Z" });
    await writeFile(path, left);
    await expect(acquireAuthoringLease(root, "cli")).rejects.toMatchObject({
      code: "authoring-busy",
      message: `Authoring is busy: the process that had this project open ended without releasing it (dev-server, process ${pid}, since 2026-01-01T00:00:00.000Z). Check that no other authoring process has the project open, then remove ${path}.`,
    });
    expect(await readFile(path, "utf8")).toBe(left);
    await writeFile(path, "");
    await expect(acquireAuthoringLease(root, "cli")).rejects.toThrow("After a crash, verify no authoring process remains");
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("executes service work only inside the live owner's scope and drains it before release", async () => {
  const { executeAuthoringOperation } = await import("../authoring-lease.mjs");
  const root = await mkdtemp(join(tmpdir(), "authoring-owned-operation-"));
  try {
    const lease = await acquireAuthoringLease(root, "dev-server");
    await expect(executeAuthoringOperation(root, async () => "external")).rejects.toMatchObject({ code: "authoring-busy" });
    let finish!: () => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const work = lease.execute(() => executeAuthoringOperation(root, async () => { entered(); await new Promise<void>(resolve => { finish = resolve; }); return "owned"; }));
    await started;
    const release = lease.release();
    await expect(lstat(join(root, ".zudo-authoring.lock"))).resolves.toBeDefined();
    finish(); expect(await work).toBe("owned"); await release;
    await expect(lease.execute(async () => "closed")).rejects.toThrow("closing");
    const next = await acquireAuthoringLease(root, "cli"); await next.release();
  } finally { await rm(root, { recursive: true, force: true }); }
});
