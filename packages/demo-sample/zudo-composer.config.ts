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
    capabilities: { version: 1, preview: "overlay" },
    componentPresentation: {
      "ui.container": { transparent: true },
      "ui.stack": { transparent: true },
      "ui.section-heading": { name: "Heading", labelProp: "heading", heading: true },
      "ui.split-layout": { name: "Two columns" },
      "ui.auto-grid": { name: "Card grid" },
      "ui.card": { labelProp: "title" },
      "ui.callout": { labelProp: "title" },
      "ui.prose-md": { name: "Body text" },
      "ui.prose-p": { name: "Paragraph" },
      "ui.cta-button": { name: "Button" },
    },
    typeOrder: ["page-copy", "site-copy", "home-content", "journal-articles", "services", "about-content", "services-content", "journal-content"],
    listOrder: {
      "home-node": ["journal-articles", "home-content"],
      "about-node": ["services", "about-content"],
      "services-node": ["services", "services-content"],
      "journal-node": ["journal-articles", "journal-content"],
    },
    site, pageMetadata,
  },
});
