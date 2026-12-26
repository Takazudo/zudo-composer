// The host self-reference shape: `pack` is this package's own exported subpath,
// so the components live in this tree and still satisfy the contract's
// public-bare-import rule.
// Source authority: page structure and templates are this host's code
// (`site-project.ts`, generated to `site-project.json`); the editor saves
// Content values only and previews saved pages through `host-document.ts`.
import { defineComposerConfig } from "zudo-composer/config";
import { pageMetadata, site } from "./page-metadata";

export default defineComposerConfig({
  pack: "demo-webshop/components",
  nativeEditing: { source: "workspace" },
  hostDocument: {
    module: "demo-webshop/host-document", rendererId: "demo-webshop-pack", rendererVersion: "1",
    capabilities: { version: 1, preview: "overlay" },
    componentPresentation: {
      "shop.container": { transparent: true },
      "shop.stack": { transparent: true },
      "shop.category-body": { transparent: true },
      "shop.section-heading": { labelProp: "heading", heading: true },
      "shop.split": { name: "Two columns" },
      "shop.related-products": { labelProp: "heading" },
    },
    typeOrder: ["page-copy", "site-copy", "navigation-links", "home-content", "products", "categories", "catalog-content", "cart-content", "checkout-content", "about", "faq", "faq-content"],
    listOrder: {
      home: ["products", "categories", "home-content"],
      catalog: ["products", "catalog-content"],
      shelf: ["products", "categories"],
      faq: ["faq", "faq-content"],
    },
    site, pageMetadata,
  },
});
