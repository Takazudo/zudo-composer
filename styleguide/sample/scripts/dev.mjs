import { resolve } from "node:path";
import { startDevPreview } from "../../shared/dev-preview-runner.mjs";

await startDevPreview({
  label: "Sample",
  hostDir: resolve(import.meta.dirname, ".."),
});
