import { domainProviderConfig } from "virtual:composer-domain-providers";
import { fileProviderConfig } from "virtual:composer-file-provider-config";
import type { PageMetadataBinding, SiteHead } from "../site-project/page-head";
import type { EntryPresentation } from "./studio/entry-text";
import type { ComponentPresentation } from "./studio/place-names";

/** How the host asks for its components, Entries and page fields to be named and matched. */
export interface HostPresentation {
  readonly components: ComponentPresentation;
  readonly entries: EntryPresentation;
  /** By sitemap page id, the Content types whose lists come first on that page. */
  readonly lists?: Readonly<Record<string, readonly string[]>>;
  /** Content type ids in the order authors find them. */
  readonly types?: readonly string[];
  readonly pageMetadata: readonly PageMetadataBinding[];
  /** What the site says about itself on every page, where source code declares it. */
  readonly site?: SiteHead;
  /** Content types that accept new Entries, with the most each may hold. */
  readonly createLimits: Readonly<Record<string, number>>;
}

const local = fileProviderConfig?.localSite;
const declared = domainProviderConfig?.presentation;

export const hostPresentation: HostPresentation = {
  components: local?.componentPresentation ?? declared?.components ?? {},
  entries: local?.entryPresentation ?? declared?.entries ?? {},
  lists: local?.listOrder ?? declared?.lists ?? {},
  types: local?.typeOrder ?? declared?.types ?? [],
  pageMetadata: domainProviderConfig?.pageMetadata ?? [],
  ...(domainProviderConfig?.site ? { site: domainProviderConfig.site } : {}),
  createLimits: domainProviderConfig?.createLimits ?? {},
};
