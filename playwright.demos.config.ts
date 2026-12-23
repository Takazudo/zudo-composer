import { defineConfig, devices } from "@playwright/test";
import { requireDemosLaneContext } from "./tests/browser-demos/isolated-context";

// This lane's one machine-global port. Never one of the other browser lanes'
// ports (4173/4174/4175/5173) — none of them may run concurrently.
const PORT = 4176;
if ([4173, 4174, 4175, 5173].includes(PORT)) throw new Error(`Demos lane port ${PORT} collides with an existing browser lane.`);

const { name } = requireDemosLaneContext(process.env);

export default defineConfig({
  testDir: "./tests/browser-demos",
  // One demo, one server, one spec file: `run-demos-browser.mjs` serves that
  // demo's verified `dist-site` and invokes this config once per demo.
  testMatch: `${name}.pw.ts`,
  outputDir: `./test-results/playwright-demos/${name}`,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "line",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
});
