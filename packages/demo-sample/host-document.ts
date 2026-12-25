// The trusted hostDocument renderer: the saved page preview server-renders
// each captured route with the same pack the static site delivers.
import { createPackDocumentRenderer } from "zudo-composer/host-document";
import { componentPack } from "@zudo-composer/ui/composer-pack";
import { pageMetadata, site } from "./page-metadata";

export const { renderDocument } = createPackDocumentRenderer({ pack: componentPack, stylesheets: ["/styles/base.css"], site, pageMetadata });
