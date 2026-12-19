import { defineConfig } from "vitest/config";

export default defineConfig({
  // Host packs use the zudo-react automatic JSX runtime while remaining independent
  // of the tool application's virtual module aliases.
  oxc: { jsx: { runtime: "automatic", importSource: "@takazudo/zfb/zudo-react" } },
  test: {
    name: "demo-landing",
    include: ["__tests__/**/*.test.?(c|m)[jt]s?(x)"],
    environment: "node",
    // Node 25+ exposes a webstorage global that shadows the DOM test environment's localStorage.
    execArgv: ["--no-experimental-webstorage"],
    testTimeout: 60_000,
  },
});
