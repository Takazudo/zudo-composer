// The host self-reference shape: `pack` is this package's own exported subpath,
// so the components live in this tree and still satisfy the contract's
// public-bare-import rule.
// Source authority: page structure and templates are this host's code
// (`site-project.ts`, generated to `site-project.json`); the editor saves
// Content values only and previews saved pages through `host-document.ts`.
import { defineComposerConfig } from "zudo-composer/config";
import { pageMetadata, site } from "./page-metadata";

export default defineComposerConfig({
  pack: "demo-landing/components",
  nativeEditing: { source: "workspace" },
  hostDocument: {
    module: "demo-landing/host-document", rendererId: "demo-landing-pack", rendererVersion: "1",
    capabilities: { version: 1, preview: "overlay", occurrences: true, metadata: true },
    componentPresentation: {
      "land.container": { transparent: true },
      "land.stack": { transparent: true },
      "land.section-heading": { labelProp: "heading", heading: true },
      "land.split": { name: "Picture and text" },
    },
    site, pageMetadata,
  },
});
