import type { CompositionDocument } from "../../composer/model/types";
import type { ComponentCatalog } from "../../composer/model/types";
import type { LinkedJsxModuleKind } from "../../composer/source/plan-linked-jsx";
import type { SiteProject, SiteProjectRecordRef } from "../model/types";
import type { SitemapEntryRef } from "../../sitemapper/model";
import type { SitemapPublicationPolicy, SitemapRouteAncestor, ResolvedSitemapNavigation } from "../../sitemapper/routes";

export interface CompileSiteProjectOptions {
  assetLock?: import("../../assets/references").AssetReferenceLock;
  policy?: SitemapPublicationPolicy;
  /** Shows the pages of an Entry someone is still writing, without the values that are missing or do not fit. */
  unfinishedEntries?: boolean;
  /** Compiles the page at this address alone. Links and lists still know all the others. */
  pathname?: string;
  /** For callers that read what is on the pages and never run them: `modules` stays empty, and what stands in the way of a module is still reported. */
  withoutSource?: boolean;
  /** Awaited between pages, so that a browser can answer its user meanwhile. It may throw to give up. */
  pause?: () => Promise<void>;
  /** Manifest-only catalog used by Mapping, reuse, and JSX generation. */
  componentCatalog: ComponentCatalog;
}

export interface SiteCompilerDiagnostic {
  severity: "blocking";
  code: string;
  message: string;
  /** Stable identity-based path into the SiteProject aggregate. */
  path: string;
  pathname?: string;
  nodeId?: string;
  entry?: SiteProjectRecordRef;
}

export interface SiteCompiledModule {
  recordId: string;
  moduleSpecifier: string;
  kind: LinkedJsxModuleKind;
  code: string;
}

export interface SiteCompiledRouteSource {
  kind: "composition" | "mapping";
  ref: SiteProjectRecordRef;
}

export interface SiteCompiledRouteComposition {
  /** Stable provider-qualified identity of the canonical local Composition. */
  local: SiteProjectRecordRef;
  /** Deterministic route-variant identity used only for source planning. */
  routeRecordId: string;
  /** Evaluated local document. Its canonical source id is deliberately retained. */
  document: CompositionDocument;
  linkedSource?: {
    ref: SiteProjectRecordRef;
    outlet: { id: string; label: string; target: { parentId: string; slotId: string } };
    document: CompositionDocument;
  };
}

export interface SiteCompiledRoute {
  materializationSources?: readonly { renderedNodeId: string; providerId: string; recordId: string; nodeId: string; attachmentId: string; entries: readonly { providerId: string; modelId: string; recordId: string }[] }[];
  pathname: string;
  /** Plain per-route title resolved during compilation; delivery never infers it from rendered content. */
  displayTitle: string;
  sitemapNode: { id: string; path: string };
  source: SiteCompiledRouteSource;
  selectedEntry?: SitemapEntryRef;
  ancestors: readonly SitemapRouteAncestor[];
  composition: SiteCompiledRouteComposition;
  modules: readonly SiteCompiledModule[];
}

export interface SiteBuildPlan {
  navigation: ResolvedSitemapNavigation;
  projectId: string;
  activeSitemap: SiteProjectRecordRef;
  routes: readonly SiteCompiledRoute[];
  /** Route targets plus code-identical, deduplicated dependency modules. */
  modules: readonly SiteCompiledModule[];
}

export type SiteProjectCompilation =
  | { status: "ready"; build: SiteBuildPlan; diagnostics: readonly [] }
  | {
      status: "blocked";
      /** Successfully materialized attempts remain visible for complete failure reporting. */
      routes: readonly SiteCompiledRoute[];
      diagnostics: readonly SiteCompilerDiagnostic[];
    };

/** Compile accepts the validated aggregate type and performs no provider or runtime I/O. */
export type SiteProjectCompiler = (
  project: SiteProject,
  options: CompileSiteProjectOptions,
) => Promise<SiteProjectCompilation>;
