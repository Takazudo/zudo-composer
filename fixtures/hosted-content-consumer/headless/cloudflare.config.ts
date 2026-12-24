// cf settings for the headless reference Worker. Local proof only: no command in this repository deploys it.
// Two D1 databases: DB for hosted teams and CONTENT_DB for Hosted Content (whose storage refuses foreign tables).
// The trusted ARTICLE_HOST / HEADLESS_HOST JSON bindings and the hosted-teams MAIL, AUTH_ORIGIN, AUTH_SECRET,
// BOOTSTRAP_EMAIL and APP_CLIENTS bindings are deliberately absent, so a Worker built from this config alone refuses
// every request (configuration-required) until the host supplies its own trusted settings. The local launcher adds
// the loopback fixture values at start; a real host would declare its own here.
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "composer-headless-reference",
    compatibilityDate: "2026-10-01",
    entrypoint: "./dist/worker.mjs",
    env: {
      DB: bindings.d1({ name: "composer-headless-teams" }),
      CONTENT_DB: bindings.d1({ name: "composer-headless-reference" }),
    },
  },
});
