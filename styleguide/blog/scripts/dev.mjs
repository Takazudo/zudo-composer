import { resolve } from "node:path";
import { startDevPreview } from "../../shared/dev-preview-runner.mjs";

await startDevPreview({
  label: "Blog",
  hostDir: resolve(import.meta.dirname, ".."),
  extraWatchDirectories: [
    "../../packages/demo-blog/components",
    "../../packages/demo-blog/styles",
    "../../packages/demo-blog/public/uploaded-assets",
    "../../packages/demo-blog/cms",
  ],
});
