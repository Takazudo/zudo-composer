// Sample Studio exercises the installed themeset contract.
// Source authority: page structure and templates are this host's code
// (`site-project.ts`, generated to `site-project.json`); the editor saves
// Content values only and previews saved pages through `host-document.ts`.
import { defineComposerConfig } from "zudo-composer/config";
import { pageMetadata, site } from "./page-metadata";

export default defineComposerConfig({
  pack: "@zudo-composer/ui/composer-pack",
  nativeEditing: { source: "workspace" },
  hostDocument: {
    module: "demo-sample/host-document", rendererId: "demo-sample-pack", rendererVersion: "1",
    capabilities: { version: 1, preview: "overlay", occurrences: true, metadata: true },
    site, pageMetadata,
  },
});
