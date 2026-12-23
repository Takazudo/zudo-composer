import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { snapshotManifestDigest } from "@takazudo/zudo-artifacts-store";
import { captureData, captureTree, createDirectoryAssetByteStore, decodeTree, readVerifiedAssets, treeFilesOf, writeDecodedData, SYNC_DESCRIPTOR_PATH } from "../codec";
import { ArtifactsSyncError, classifyDataPath, dataDomainLayout, inventoryDataRoot } from "../inventory";
import { copyDemoHost, DEMO_HOSTS, hostConfig } from "./support";

async function treeOf(path: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (directory: string, prefix: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { files.set(`${relative}/`, ""); await visit(join(directory, entry.name), relative); }
      else files.set(relative, (await readFile(join(directory, entry.name))).toString("base64"));
    }
  };
  await visit(path, "");
  return files;
}

/** Captures, builds the tree, decodes it and writes it back into a fresh directory. */
async function roundTrip(dataRoot: string, layout: ReturnType<typeof dataDomainLayout>) {
  const captured = await captureData({ dataRoot, layout });
  const tree = await captureTree(captured);
  const decoded = decodeTree(treeFilesOf(captured));
  const store = createDirectoryAssetByteStore(await mkdtemp(join(tmpdir(), "zc-sync-bytes-")));
  for (const asset of captured.manifest.assets.assets) await store.write(asset, new Uint8Array(await readFile(captured.assetSources.get(asset.id)!)));
  const verified = await readVerifiedAssets(decoded.assets, store);
  expect(verified.problems).toEqual([]);
  const target = join(await mkdtemp(join(tmpdir(), "zc-sync-rt-")), "data");
  await writeDecodedData(target, decoded, verified.bytes);
  const again = await captureData({ dataRoot: target, layout, previous: decoded.assignments });
  return { captured, tree, decoded, target, again, againTree: await captureTree(again) };
}

describe("Artifacts sync inventory", () => {
  it("classifies every file of every demo host's committed data root", async () => {
    for (const host of DEMO_HOSTS) {
      const config = await copyDemoHost(host);
      const layout = dataDomainLayout(config.paths);
      const { files } = await inventoryDataRoot(config.paths.data, layout);
      expect(files.length).toBeGreaterThan(10);
      expect(files.filter(file => file.kind === "unclassified" || file.kind === "recovery-pending")).toEqual([]);
      expect(files.some(file => file.kind === "asset-bytes")).toBe(true);
    }
  });

  it("knows locks, temporary files, journals and unknown dotfiles", () => {
    const layout = dataDomainLayout(hostConfig("/h").paths);
    expect(classifyDataPath("assets/.mutation.lock", layout)).toBe("transient");
    expect(classifyDataPath("content/workspace-a/.transaction-lock", layout)).toBe("transient");
    expect(classifyDataPath("content/workspace-a/.current.json.abc.tmp", layout)).toBe("transient");
    expect(classifyDataPath("assets/.upload-ab12.stage", layout)).toBe("transient");
    expect(classifyDataPath("compositions/workspace-a/.reviewed-edit-journal.json", layout)).toBe("recovery-pending");
    expect(classifyDataPath("compositions/workspace-a/.reviewed-edit-op1.receipt.json", layout)).toBe("state");
    expect(classifyDataPath("assets/versions/sha256-" + "a".repeat(64) + ".webp", layout)).toBe("asset-bytes");
    expect(classifyDataPath("assets/versions/other.webp", layout)).toBe("unclassified");
    expect(classifyDataPath("content/.unknown", layout)).toBe("unclassified");
    expect(classifyDataPath("stray.json", layout)).toBe("unclassified");
    expect(classifyDataPath("edit-plans/plan-1.json", layout)).toBe("local");
    expect(classifyDataPath("host-owner-capabilities/.x.tmp", layout)).toBe("local");
    expect(classifyDataPath("content-ai/runs/a.json", layout)).toBe("local");
    expect(() => dataDomainLayout({ ...hostConfig("/h").paths, assets: "/elsewhere/assets" })).toThrow(ArtifactsSyncError);
  });

  it("refuses a data root with unclassified files or a pending reviewed edit", async () => {
    const config = await copyDemoHost("demo-sample");
    const layout = dataDomainLayout(config.paths);
    await writeFile(join(config.paths.data, "stray.json"), "{}");
    await expect(captureData({ dataRoot: config.paths.data, layout })).rejects.toMatchObject({ code: "unclassified-data" });
  });
});

describe("Artifacts sync codec", () => {
  it("round-trips every demo host byte for byte and reproduces the tree", async () => {
    for (const host of DEMO_HOSTS) {
      const config = await copyDemoHost(host);
      const layout = dataDomainLayout(config.paths);
      const { captured, tree, target, again, againTree } = await roundTrip(config.paths.data, layout);
      expect(await treeOf(target)).toEqual(await treeOf(config.paths.data));
      expect(again.digest).toBe(captured.digest);
      expect(againTree.root).toBe(tree.root);
      expect(captured.digest).toBe(await snapshotManifestDigest(captured.manifest));
      expect(captured.files.has(SYNC_DESCRIPTOR_PATH)).toBe(true);
      expect([...captured.files.keys()].some(path => path.includes("/versions/sha256-"))).toBe(false);
    }
  });

  it("is deterministic across independent copies", async () => {
    const a = await copyDemoHost("demo-blog");
    const b = await copyDemoHost("demo-blog");
    const layout = dataDomainLayout(a.paths);
    const [one, two] = await Promise.all([captureData({ dataRoot: a.paths.data, layout }), captureData({ dataRoot: b.paths.data, layout })]);
    expect(one.digest).toBe(two.digest);
    expect((await captureTree(one)).root).toBe((await captureTree(two)).root);
  });

  it("handles Japanese and unportable names, empty files, empty directories, renames and deletions", async () => {
    const config = await copyDemoHost("demo-sample");
    const layout = dataDomainLayout(config.paths);
    const compositions = join(config.paths.compositions, (await readdir(config.paths.compositions))[0]!);
    await writeFile(join(compositions, "日本語のページ.composition.json"), "{\"title\":\"こんにちは\"}\n");
    await writeFile(join(compositions, "a:b?.json"), "x");
    await writeFile(join(compositions, "empty.json"), "");
    await mkdir(join(config.paths.content, "empty-directory"));
    await writeFile(join(compositions, "CON.json"), "device");
    const first = await roundTrip(config.paths.data, layout);
    expect(await treeOf(first.target)).toEqual(await treeOf(config.paths.data));
    expect(first.again.digest).toBe(first.captured.digest);
    const committed = [...first.captured.files.keys()];
    expect(committed.some(path => path.endsWith("/日本語のページ.composition.json"))).toBe(true);
    expect(committed.some(path => path.includes("a%3Ab%3F.json"))).toBe(true);
    expect(committed.some(path => path.endsWith("/CON_.json"))).toBe(true);

    const { rename, unlink } = await import("node:fs/promises");
    await rename(join(compositions, "日本語のページ.composition.json"), join(compositions, "改名.composition.json"));
    await unlink(join(compositions, "empty.json"));
    const second = await captureData({ dataRoot: config.paths.data, layout, previous: first.captured.assignments });
    expect(second.digest).not.toBe(first.captured.digest);
    const decoded = decodeTree(treeFilesOf(second));
    expect([...decoded.files.keys()].some(path => path.endsWith("/改名.composition.json"))).toBe(true);
    expect([...decoded.files.keys()].some(path => path.endsWith("/empty.json"))).toBe(false);
  });

  it("keeps sticky assignments when a colliding sibling appears", async () => {
    const config = await copyDemoHost("demo-sample");
    const layout = dataDomainLayout(config.paths);
    const compositions = join(config.paths.compositions, (await readdir(config.paths.compositions))[0]!);
    await writeFile(join(compositions, "Page.json"), "1");
    const first = await captureData({ dataRoot: config.paths.data, layout });
    await writeFile(join(compositions, "page.json"), "2");
    const second = await captureData({ dataRoot: config.paths.data, layout, previous: first.assignments });
    const key = [...first.assignments.keys()].find(entry => entry.endsWith("/Page.json"))!;
    expect(second.assignments.get(key)!.path).toBe(first.assignments.get(key)!.path);
    const other = second.assignments.get(key.replace("/Page.json", "/page.json"))!;
    expect(other.path).toMatch(/page~[0-9a-f]{8}\.json$/);
    const decoded = decodeTree(treeFilesOf(second));
    expect(Buffer.from(decoded.files.get(key)!).toString()).toBe("1");
  });

  it("reports missing and mismatched asset bytes without substituting them", async () => {
    const config = await copyDemoHost("demo-sample");
    const captured = await captureData({ dataRoot: config.paths.data, layout: dataDomainLayout(config.paths) });
    const directory = await mkdtemp(join(tmpdir(), "zc-sync-bytes-"));
    const store = createDirectoryAssetByteStore(directory);
    const [first, second] = captured.manifest.assets.assets;
    await store.write(first!, new Uint8Array(await readFile(captured.assetSources.get(first!.id)!)));
    await mkdir(join(directory, second!.sha256.slice(0, 2)), { recursive: true });
    await writeFile(join(directory, second!.sha256.slice(0, 2), second!.sha256), "tampered");
    const { problems, bytes } = await readVerifiedAssets(captured.manifest.assets.assets, store);
    expect(bytes.has(first!.id)).toBe(true);
    expect(problems).toContainEqual({ id: second!.id, problem: "mismatch" });
    expect(problems.filter(problem => problem.problem === "missing")).toHaveLength(captured.manifest.assets.assets.length - 2);
    await expect(store.write(first!, new TextEncoder().encode("wrong"))).rejects.toMatchObject({ code: "integrity" });
  });

  it("refuses remote trees with files sync would never write", async () => {
    const config = await copyDemoHost("demo-landing");
    const captured = await captureData({ dataRoot: config.paths.data, layout: dataDomainLayout(config.paths) });
    const files = treeFilesOf(captured);
    files.set("data/assets/.mutation.lock", new Uint8Array());
    expect(() => decodeTree(files)).toThrow(/never write/);
    const outside = treeFilesOf(captured);
    outside.set("README.md", new Uint8Array());
    expect(() => decodeTree(outside)).toThrow(/Unexpected path/);
  });

  it("matches the package conformance shape for the asset manifest", async () => {
    const config = await copyDemoHost("demo-sample");
    const captured = await captureData({ dataRoot: config.paths.data, layout: dataDomainLayout(config.paths) });
    const tree = await captureTree(captured);
    expect(tree.entries.some(entry => entry.path === ".zudo-artifacts/assets.json")).toBe(true);
    for (const asset of captured.manifest.assets.assets) expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(resolve(config.paths.data)).toBe(config.paths.data);
  });
});
