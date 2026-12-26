// @vitest-environment node
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFilesystemContentStore } from "../../../src/content/storage/filesystem/store";
import { captureAuthoringWorkspace, compileAuthoringWorkspaceSnapshot, isAuthoringWorkspaceSnapshotCurrent, type AuthoringWorkspaceSnapshot } from "../capture";
import { saveSourceContent } from "../source-content";
import { createWorkspaceHost } from "./workspace-fixture";

vi.mock("node:fs", { spy: true });
vi.mock("node:fs/promises", { spy: true });

let host: Awaited<ReturnType<typeof createWorkspaceHost>>;
beforeEach(async () => {
  host = await createWorkspaceHost();
  // Nothing in the host counts as just changed, as in an editor that has been open for a while.
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fsp.rm(host.root, { recursive: true, force: true });
});

const openers = () => [fs.openSync, fs.readFileSync, fsp.open, fsp.readFile].map((opener) => vi.mocked(opener as typeof fs.openSync));
const isRecord = (path: string) => path.endsWith(".json") && basename(path) !== "current.json" && !basename(path).startsWith(".");

/**
 * How often each store opens the record file that it reads most, 0 left out.
 * A record store's `current.json` holds its token and no record. The workspace
 * registry is left out: its three records are small on a site of any size.
 */
async function storeReads(action: () => Promise<unknown>): Promise<Record<string, number>> {
  for (const opener of openers()) opener.mockClear();
  await action();
  const opened = new Map<string, number>();
  for (const [path, flags] of openers().flatMap((opener) => opener.mock.calls)) {
    const writes = typeof flags === "number" && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0;
    if (typeof path === "string" && isRecord(path) && !writes) opened.set(path, (opened.get(path) ?? 0) + 1);
  }
  const counts = Object.entries(host.storeRoots).map(([store, root]) =>
    [store, Math.max(0, ...[...opened].filter(([path]) => !relative(root, path).startsWith("..")).map(([, count]) => count))] as const);
  return Object.fromEntries(counts.filter(([, count]) => count > 0));
}

const graphMemory = Symbol.for("zudo-composer.pack-source-graphs.v1");
/** Each walk makes a new graph, and every graph of a settled host is remembered. */
function rememberedGraphs(): object[] {
  const memory = (globalThis as typeof globalThis & { [graphMemory]?: Map<string, { graph: object }> })[graphMemory];
  return [...memory?.values() ?? []].map(({ graph }) => graph);
}
async function graphWalks(action: () => Promise<unknown>): Promise<number> {
  const before = new Set(rememberedGraphs());
  await action();
  return rememberedGraphs().filter((graph) => !before.has(graph)).length;
}

describe("the cost of editing a saved workspace", () => {
  let step = 0;
  async function save(expected: string): Promise<string> {
    step += 1;
    const receipt = await saveSourceContent(await host.open(), { entry: host.entry, expected, operationKey: `save-${step}`, values: { [host.titleField]: `Title ${step}` }, clear: [] });
    return receipt.expected;
  }

  it("captures the workspace once for one save", async () => {
    const source = await host.open();
    let snapshot!: AuthoringWorkspaceSnapshot;
    // Compositions have no generations, so a stable read of them is two equal reads between three token checks.
    const capture = { compositions: 5, content: 2, mappings: 2, sitemaps: 2, assets: 5 };
    expect(await storeReads(async () => { snapshot = await captureAuthoringWorkspace(source); })).toEqual(capture);
    // The rest of the Content reads belong to the store that writes the change.
    expect(await storeReads(() => save(String(snapshot.tokens.content)))).toEqual({ ...capture, content: 5 });
    expect((await captureAuthoringWorkspace(source)).project.providers.content[0]!.entries.find(({ id }) => id === "first")!.values[host.titleField]).toBe(`Title ${step}`);
  });

  it("previews an unchanged workspace from its last snapshot, by comparing tokens alone", async () => {
    const source = await host.open();
    const snapshot = await captureAuthoringWorkspace(source);
    let current: boolean | undefined;
    const check = async () => { current = await isAuthoringWorkspaceSnapshotCurrent(source, snapshot); };
    // Compositions and Assets keep their token in the records themselves.
    expect(await storeReads(check)).toEqual({ compositions: 1, assets: 1 });
    expect(current).toBe(true);
    expect(await storeReads(() => compileAuthoringWorkspaceSnapshot({ ...source, snapshot }))).toEqual({});
    await save(String(snapshot.tokens.content));
    await check();
    expect(current).toBe(false);
  });

  it("looks for an interrupted edit without reading a record", async () => {
    let recovery: string | undefined;
    expect(await storeReads(async () => { recovery = await host.binding.recovery(); })).toEqual({});
    expect(recovery).toBe("clear");
  });

  it("walks the host's source graph again only after a source file changed", async () => {
    const { mutationToken } = await (await createFilesystemContentStore({ contentRoot: host.storeRoots.content })).readAll();
    let expected = String(mutationToken);
    expect(await graphWalks(async () => { expected = await save(expected); })).toBeGreaterThan(0);
    expect(await graphWalks(async () => { expected = await save(await save(expected)); })).toBe(0);

    await fsp.writeFile(join(host.root, "renderer.mjs"), "export const renderDocument = () => '<body>Changed</body>';\n");
    // The reviewed structure names the renderer, so a save with another one is refused.
    expect(await graphWalks(() => expect(save(expected)).rejects.toThrow(/Source structure/))).toBe(1);
    expect(await graphWalks(() => expect(save(expected)).rejects.toThrow(/Source structure/))).toBe(0);
  });
});
