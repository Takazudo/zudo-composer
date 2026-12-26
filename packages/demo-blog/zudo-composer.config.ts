// The host self-reference shape: `pack` is this package's own exported subpath,
// so the components live in this tree and still satisfy the contract's
// public-bare-import rule.
// Source authority: page structure and templates are this host's code
// (`site-project.ts`, generated to `site-project.json`); the editor saves
// Content values only and previews saved pages through `host-document.ts`.
import { defineComposerConfig } from "zudo-composer/config";
import { pageMetadata, site } from "./page-metadata";

export default defineComposerConfig({
  pack: "demo-blog/components",
  nativeEditing: { source: "workspace" },
  hostDocument: {
    module: "demo-blog/host-document", rendererId: "demo-blog-pack", rendererVersion: "1",
    capabilities: { version: 1, preview: "overlay" },
    componentPresentation: {
      "blog.container": { transparent: true },
      "blog.stack": { transparent: true },
      "blog.section-heading": { labelProp: "heading", heading: true },
      "blog.page-heading": { labelProp: "heading", heading: true },
      "blog.related-articles": { labelProp: "heading" },
    },
    typeOrder: ["page-copy", "site-copy", "navigation-links", "home-content", "articles", "tags", "authors", "comments", "articles-content", "authors-content", "newsletter-content", "about"],
    listOrder: {
      home: ["articles", "home-content"],
      articles: ["articles", "articles-content"],
      tag: ["articles", "tags"],
      authors: ["authors", "authors-content"],
      author: ["articles", "authors"],
    },
    site, pageMetadata,
  },
});
