import { resolve } from "node:path";
import { startDevPreview } from "../../shared/dev-preview-runner.mjs";

await startDevPreview({
  label: "Shop",
  hostDir: resolve(import.meta.dirname, ".."),
  extraWatchDirectories: [
    "../../packages/demo-webshop/components",
    "../../packages/demo-webshop/styles",
    "../../packages/demo-webshop/public/uploaded-assets",
    "../../packages/demo-webshop/cms",
  ],
});
