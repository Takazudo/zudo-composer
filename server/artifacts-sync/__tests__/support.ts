import { cp, mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createSmartHttpTransport, type RepositoryIdentity } from "@takazudo/zudo-artifacts-store";
import { createMemoryGitRemote, type MemoryGitRemote } from "@takazudo/zudo-artifacts-store/testing";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import { composer, type ResolvedComposerConfig } from "../../config/config";
import { loadComponentPack } from "../../../plugins/component-pack.mjs";
import { createModuleEvaluator } from "../../module-evaluator.mjs";
import { composerReaderValidator } from "../credentials";
import { createDirectoryAssetByteStore } from "../codec";
import type { ArtifactsSyncOptions } from "../sync";
import type { RemoteSourceFactory } from "../remote";

export const DEMO_HOSTS = ["demo-sample", "demo-webshop", "demo-landing", "demo-blog"] as const;
const packs = new Map<string, Promise<TrustedComponentPack>>();

/** The demo host's real pack; loading never touches the demo's tracked data. */
export function demoPack(host: (typeof DEMO_HOSTS)[number]): Promise<TrustedComponentPack> {
  let pack = packs.get(host);
  if (!pack) {
    const root = resolve("packages", host);
    const specifier = { "demo-sample": "@zudo-composer/ui/composer-pack", "demo-webshop": "demo-webshop/components", "demo-landing": "demo-landing/components", "demo-blog": "demo-blog/components" }[host];
    pack = loadComponentPack(root, specifier, createModuleEvaluator(root)).then(result => result.pack as TrustedComponentPack);
    packs.set(host, pack);
  }
  return pack;
}

/** A disposable host root holding a copy of a demo host's committed CMS data. */
export async function copyDemoHost(host: (typeof DEMO_HOSTS)[number], parent?: string, dataDir = "cms"): Promise<ResolvedComposerConfig> {
  const root = parent ?? await mkdtemp(join(tmpdir(), "zc-sync-host-"));
  await mkdir(root, { recursive: true });
  await cp(resolve("packages", host, "cms"), join(root, dataDir), { recursive: true });
  await writeFile(join(root, "package.json"), "{}\n");
  return composer({ pack: "demo-pack/components", workspaceRoot: root, dataDir, compositionsDir: `${dataDir}/compositions`, contentDir: `${dataDir}/content`, mappingsDir: `${dataDir}/mappings`, sitemapsDir: `${dataDir}/sitemaps`, assetsDir: `${dataDir}/assets` });
}

/** An empty host config rooted at `root` with a given data dir. */
export function hostConfig(root: string, dataDir = "cms"): ResolvedComposerConfig {
  return composer({ pack: "demo-pack/components", workspaceRoot: root, dataDir, compositionsDir: `${dataDir}/compositions`, contentDir: `${dataDir}/content`, mappingsDir: `${dataDir}/mappings`, sitemapsDir: `${dataDir}/sitemaps`, assetsDir: `${dataDir}/assets` });
}

export function memoryRemoteSource(remote: MemoryGitRemote): RemoteSourceFactory {
  return async (repository: RepositoryIdentity) => ({
    head: async () => remote.head(repository.name),
    object: async (id) => remote.object(repository.name, id) ?? null,
    close: async () => {},
  });
}

export interface MemoryWorld {
  remote: MemoryGitRemote;
  repository: RepositoryIdentity;
  assetDirectory: string;
  options(config: ResolvedComposerConfig, pack?: TrustedComponentPack): ArtifactsSyncOptions;
}

/** One in-memory remote shared by any number of checkouts, plus a shared asset byte directory. */
export async function memoryWorld(): Promise<MemoryWorld> {
  const remote = createMemoryGitRemote();
  const repository = remote.createRepository("composer", "site-data");
  const assetDirectory = await mkdtemp(join(tmpdir(), "zc-sync-assets-"));
  const transport = createSmartHttpTransport({ fetch: remote.fetch });
  return {
    remote, repository, assetDirectory,
    options: (config, pack) => ({
      composerConfig: config, transport, remoteSource: memoryRemoteSource(remote),
      credentials: { issue: async () => remote.issueCredential() },
      assetStore: createDirectoryAssetByteStore(assetDirectory),
      ...(pack ? { validate: composerReaderValidator(pack) } : {}),
    }),
  };
}
