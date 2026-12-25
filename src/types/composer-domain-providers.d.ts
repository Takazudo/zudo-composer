declare module "virtual:composer-domain-providers" {
  type FileProviderConfig = import("../shared/file-provider").FileProviderConfig;

  /**
   * Emitted only by a development server. A production build emits `undefined`,
   * so a domain with no other provider must report that it is unavailable.
   */
  export const domainProviderConfig: {
    sourceOwned?: true;
    sourceWorkspaceId?: string;
    pageMetadata?: readonly import("../site-project/page-head").PageMetadataBinding[];
    site?: import("../site-project/page-head").SiteHead;
    createLimits?: Readonly<Record<string, number>>;
    presentation?: { components?: import("../app/studio/place-names").ComponentPresentation; entries?: import("../app/studio/entry-text").EntryPresentation; lists?: Readonly<Record<string, readonly string[]>>; types?: readonly string[] };
    domains: Record<string, FileProviderConfig>;
  } | undefined;
}
