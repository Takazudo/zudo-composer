// Node build step (never Worker runtime code): bundles the headless Worker and writes it as Cloudflare Build Output
// (`headless/.cloudflare/output/v1/`) from `headless/cloudflare.config.ts`. `cf deploy --prebuilt --dry-run` validates
// that tree without credentials or API requests, and the local launcher runs the same bundle and settings.
// Nothing here deploys.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanBuildOutputDir, getWorkerBundleDir, readBuildOutput, writeRootConfig, writeWorkerConfig } from "@cloudflare/build-output-utils";
import { loadAndParseConfig } from "@cloudflare/config";
import { buildArticleWorker } from "../article-cms/worker-host.mjs";

export const HEADLESS_ROOT = fileURLToPath(new URL(".", import.meta.url));
const CONTEXT = Object.freeze({ isPreview: false, mode: undefined });

/** The parsed `cloudflare.config.ts` Worker settings. */
export async function readHeadlessCloudflareConfig(root = HEADLESS_ROOT) {
  const { config } = await loadAndParseConfig(join(root, "cloudflare.config.ts"), { ...CONTEXT });
  if (!config.worker) throw new Error("cloudflare.config.ts declares no Worker");
  return config.worker;
}

/** Bundle the Worker into dist/ and write the Build Output tree; returns the tree as cf reads it. */
export async function packageHeadlessWorker({ root = HEADLESS_ROOT } = {}) {
  root = resolve(root);
  const { script } = await buildArticleWorker({ entry: "headless" });
  await mkdir(join(root, "dist"), { recursive: true });
  await writeFile(join(root, "dist/worker.mjs"), script);
  const worker = await readHeadlessCloudflareConfig(root);
  await cleanBuildOutputDir(root);
  const bundle = getWorkerBundleDir(root);
  await mkdir(bundle, { recursive: true });
  await writeFile(join(bundle, "worker.mjs"), script);
  await writeWorkerConfig({ root, config: worker, manifest: { type: "complete", mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm" } } } });
  await writeRootConfig({ root, buildContext: { ...CONTEXT }, producer: { name: "composer-headless-reference-fixture", version: "1.0.0" } });
  return readBuildOutput(root);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = await packageHeadlessWorker();
  const { config } = output.workers.default;
  console.log(`Build Output written: ${output.root}/.cloudflare/output/${output.version} (Worker ${config.name}, ${Object.keys(config.manifest?.modules ?? {}).length} module)`);
}
