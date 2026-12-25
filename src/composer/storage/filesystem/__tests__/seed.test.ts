import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPONENT_IDS, createFixtureDocument, fixtureManifest, node } from "../../../__tests__/fixtures";
import type { CompositionRecord } from "../../../library";
import { planLinkedJsxModules } from "../../../source/plan-linked-jsx";
import { createFilesystemCompositionStore, createLinkedJsxProvider } from "../index";

vi.mock("../../../source/plan-linked-jsx", { spy: true });

const TIMESTAMP = "2026-01-02T03:04:05.000Z";
let sandbox: string;

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), "zudo-composer-seed-")));
  vi.mocked(planLinkedJsxModules).mockClear();
});
afterEach(async () => { await rm(sandbox, { recursive: true, force: true }); });

function record(id: string, document: Partial<CompositionRecord["document"]> = {}): CompositionRecord {
  return { id, createdAt: TIMESTAMP, updatedAt: TIMESTAMP, document: { ...createFixtureDocument(), id, ...document } };
}
const template = (id: string) => record(id, {
  root: [node(COMPONENT_IDS.splitLayout, { ratio: "50-50", gap: "md" }, { left: [], right: [] }, "split-1")],
  publication: { kind: "global-template", outlet: { id: "outlet-main", label: "Main", target: { parentId: "split-1", slotId: "right" } } },
});
const consumer = (id: string, sourceRecordId: string) => record(id, { root: [], binding: { sourceRecordId, outletId: "outlet-main" } });
/** Consumers stand before the templates they are bound to. */
const site = () => [consumer("about", "shell"), consumer("home", "shell"), record("plain"), template("shell"), template("wide"), consumer("news", "wide")];

const open = (name: string) => createFilesystemCompositionStore({ compositionsRoot: join(sandbox, name), provideJsx: createLinkedJsxProvider(fixtureManifest) });
async function files(name: string): Promise<Record<string, string>> {
  const root = join(sandbox, name);
  return Object.fromEntries(await Promise.all((await readdir(root)).sort().map(async (file) => [file, await readFile(join(root, file), "utf8")])));
}

describe("seeding a new Composition workspace", () => {
  it("writes the files that one put for each record writes, and plans the output once", async () => {
    const records = site();
    const separate = await open("separate");
    const templatesFirst = [...records].sort((a, b) => Number(b.document.publication !== undefined) - Number(a.document.publication !== undefined));
    for (const value of templatesFirst) expect((await separate.put(value)).derived.status).not.toBe("blocked");
    expect(vi.mocked(planLinkedJsxModules).mock.calls.length).toBeGreaterThanOrEqual(records.length);
    vi.mocked(planLinkedJsxModules).mockClear();

    const seeded = await open("seeded");
    const derived = await seeded.seed(records);
    expect(derived.status).toBe("repaired");
    expect(derived.records.map(({ recordId }) => recordId).sort()).toEqual(records.map(({ id }) => id).sort());
    expect(planLinkedJsxModules).toHaveBeenCalledTimes(1);
    expect(await files("seeded")).toEqual(await files("separate"));
    expect(Object.keys(await files("seeded"))).toHaveLength(records.length * 2);
  });

  it("completes an interrupted seed", async () => {
    const records = site();
    await (await open("seeded")).seed(records);
    const complete = await files("seeded");
    for (const file of ["composition-shell.tsx", "composition-home.tsx", "composition-home.composition.json", "composition-wide.composition.json"]) await rm(join(sandbox, "seeded", file));
    await writeFile(join(sandbox, "seeded/composition-plain.composition.json"), "{}");
    expect(await (await open("seeded")).seed(records)).toMatchObject({ status: "repaired" });
    expect(await files("seeded")).toEqual(complete);
  });

  it("refuses a repeated id, an invalid record and an unknown template before it writes anything", async () => {
    const store = await open("seeded");
    await expect(store.seed([record("home"), record("about"), record("home")])).rejects.toMatchObject({ operation: "put", code: "validation" });
    await expect(store.seed([record("home"), { ...record("about"), id: "../about" }])).rejects.toMatchObject({ operation: "put", code: "validation" });
    await expect(store.seed([record("home"), consumer("about", "gone")])).rejects.toMatchObject({
      operation: "put", code: "write-failed", cause: { message: expect.stringMatching(/^Composition about has blocked JSX: .*gone/) },
    });
    expect(await files("seeded")).toEqual({});
  });
});
