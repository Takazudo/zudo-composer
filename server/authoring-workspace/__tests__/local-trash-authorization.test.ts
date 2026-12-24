import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createFilesystemAssetStore } from "../../../src/assets/storage/filesystem/store";
import { workspaceDirectoryName } from "../../../src/shared/workspace-scope";
import { composer } from "../../config/config";
import { localTrashAuthorizer } from "../local-trash-authorization";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");

async function host() {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "local-trash-")); roots.push(workspaceRoot);
  const config = composer({ workspaceRoot, pack: "trash-proof/components" }, { env: {} });
  for (const root of [config.paths.compositions, config.paths.content, config.paths.mappings, config.paths.sitemaps]) await mkdir(join(root, workspaceDirectoryName("proof")), { recursive: true });
  const asset = await (await createFilesystemAssetStore({ assetsStoreRoot: config.paths.assets })).upload({ fileName: "pixel.png", declaredMimeType: "image/png", bytes: PNG });
  await writeFile(join(workspaceRoot, "site.ts"), "export const site = 'no asset here';\n");
  const target = { workspaceId: "proof", assetId: asset.id, revision: asset.revision, digest: "d".repeat(64) };
  return { config, asset, target, authorize: localTrashAuthorizer(config) };
}

it("authorizes an asset that no host file names in a single-workspace host", async () => {
  const { authorize, target } = await host();
  expect(await authorize(target)).toBe("complete-unused");
});

it("blocks while host code names the asset by id or by its version file", async () => {
  const { authorize, target, asset, config } = await host();
  await writeFile(join(config.workspaceRoot, "logo.ts"), `export const logo = "${asset.id}";\n`);
  expect(await authorize(target)).toBe("blocked");
  await rm(join(config.workspaceRoot, "logo.ts"));
  const file = asset.document.versions[0]!.url.split("/").at(-1)!;
  await mkdir(join(config.workspaceRoot, "src"));
  await writeFile(join(config.workspaceRoot, "src", "hero.css"), `.hero { background: url(/uploaded-assets/${file}); }\n`);
  expect(await authorize(target)).toBe("blocked");
});

it("blocks when another workspace exists or the asset is unknown, and ignores Composer's own data", async () => {
  const { authorize, target, config } = await host();
  await writeFile(join(config.paths.content, workspaceDirectoryName("proof"), "copy.json"), JSON.stringify({ asset: target.assetId }));
  expect(await authorize(target)).toBe("complete-unused");
  expect(await authorize({ ...target, assetId: "missing" })).toBe("blocked");
  await mkdir(join(config.paths.mappings, workspaceDirectoryName("other")));
  expect(await authorize(target)).toBe("blocked");
});
