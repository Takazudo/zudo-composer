import { resolve } from "node:path";
import { startDevPreview } from "../../shared/dev-preview-runner.mjs";

await startDevPreview({
  label: "Landing",
  hostDir: resolve(import.meta.dirname, ".."),
  extraWatchDirectories: [
    "../../packages/demo-landing/components",
    "../../packages/demo-landing/styles",
    "../../packages/demo-landing/public/uploaded-assets",
    "../../packages/demo-landing/cms",
  ],
});
