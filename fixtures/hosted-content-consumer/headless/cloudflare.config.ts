// cf settings for the headless reference Worker. Local proof only: no command in this repository deploys it.
// The trusted ARTICLE_HOST / HEADLESS_HOST JSON bindings are deliberately absent, so a Worker built from this
// config alone refuses every request (configuration-required) until the host supplies its own trusted settings.
// The local launcher adds the loopback fixture values at start; a real host would declare its own here.
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "composer-headless-reference",
    compatibilityDate: "2026-10-01",
    entrypoint: "./dist/worker.mjs",
    env: {
      DB: bindings.d1({ name: "composer-headless-reference" }),
    },
  },
});
