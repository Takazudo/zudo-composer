// The address bar is the editor's selection: which page or Content type is
// open, what of it shows, and which Entry is being edited. Back, reload and a
// copied link all land in the same place.

import { formatIntent, parseIntent, type PageViewIntent } from "../route-intents";
import { libraryKey, siteKey } from "../../features/assets/files";
import type { SiteProject } from "../../site-project/model/types";
import { entryKey, parseEntryKey, typeKey } from "./entry-refs";
import type { PageInfo, SiteIndex } from "./site-index";

export type StudioMode = "sitemap" | "content" | "compositions" | "rules" | "assets";
export type PageView = "content" | PageViewIntent;

export interface StudioRoute {
  readonly mode: StudioMode;
  /** The Sitemap node and visitor path a link names; without them the last open page stays. */
  readonly pageId?: string;
  readonly visitorUrl?: string;
  /** A Composition a link names; it opens on the first page that uses it. */
  readonly compositionId?: string;
  readonly view: PageView;
  readonly type?: string;
  /** The rule open among the Content rules. */
  readonly rule?: string;
  readonly entry?: string;
  readonly fieldId?: string;
  readonly valuePath?: readonly (string | number)[];
  /** The file open in Assets, by its key. */
  readonly file?: string;
}

const MODES: Readonly<Record<string, StudioMode>> = { "/": "sitemap", "/sitemapper": "sitemap", "/content": "content", "/composer": "compositions", "/mapping": "rules", "/assets": "assets" };
const PAGE_PATHS = { sitemap: "/sitemapper", compositions: "/composer" } as const;

export function isStudioPath(pathname: string): boolean {
  return Object.hasOwn(MODES, pathname);
}

export function readStudioRoute(location: string): StudioRoute | null {
  const url = new URL(location, "https://studio.local");
  const mode = MODES[url.pathname];
  if (!mode) return null;
  const parsed = parseIntent({ pathname: url.pathname, search: url.search });
  const intent = parsed.status === "matched" ? parsed.intent : null;
  if (intent?.route === "sitemapper") return {
    mode, view: intent.view ?? "content",
    ...(intent.pageId === undefined ? {} : { pageId: intent.pageId }), ...(intent.visitorUrl === undefined ? {} : { visitorUrl: intent.visitorUrl }),
    ...(intent.entry ? { entry: entryKey(intent.entry) } : {}), ...(intent.fieldId === undefined ? {} : { fieldId: intent.fieldId }),
  };
  if (intent?.route === "content") return {
    mode, view: "content", type: typeKey(intent.providerId, intent.modelId),
    ...(intent.entryId === undefined ? {} : { entry: entryKey({ providerId: intent.providerId, modelId: intent.modelId, recordId: intent.entryId }) }),
    ...(intent.fieldId === undefined ? {} : { fieldId: intent.fieldId }), ...(intent.valuePath === undefined ? {} : { valuePath: intent.valuePath }),
  };
  if (intent?.route === "assets") return { mode, view: "content", file: "file" in intent ? siteKey(intent.file) : libraryKey(intent.assetId) };
  if (intent?.route === "mapping") return { mode, view: "content", rule: typeKey(intent.providerId, intent.mappingId) };
  if (intent?.route === "composer" && "mode" in intent) return {
    mode, view: "structure", ...(intent.pageId === undefined ? {} : { pageId: intent.pageId }), ...(intent.visitorUrl === undefined ? {} : { visitorUrl: intent.visitorUrl }),
  };
  if (intent?.route === "composer" && "compositionId" in intent) return { mode, view: "structure", compositionId: intent.compositionId };
  return { mode, view: mode === "compositions" ? "structure" : "content" };
}

/** The page a route names, else `undefined` for the last open one. */
export function routePage(route: StudioRoute, index: SiteIndex, project: SiteProject): PageInfo | undefined {
  if (route.visitorUrl !== undefined) {
    const named = index.page(route.visitorUrl);
    if (named && (route.pageId === undefined || named.nodeId === route.pageId)) return named;
  }
  if (route.pageId !== undefined) {
    const page = index.pages.find(({ nodeId }) => nodeId === route.pageId);
    // One of several pages made from Entries: another of them is not the page that was meant.
    return route.visitorUrl !== undefined && page?.entry !== undefined ? undefined : page;
  }
  if (route.compositionId !== undefined) {
    const composed = new Set(project.providers.mappings.flatMap((provider) => provider.records)
      .filter((record) => record.document.composition.recordId === route.compositionId).map((record) => record.id));
    const nodes = new Set<string>();
    const visit = (items: readonly { id: string; source: { kind: string; ref?: { recordId: string } }; children: readonly never[] }[]) => {
      for (const node of items) {
        const id = node.source.ref?.recordId;
        if (id !== undefined && (node.source.kind === "composition" ? id === route.compositionId : composed.has(id))) nodes.add(node.id);
        visit(node.children);
      }
    };
    for (const provider of project.providers.sitemaps) for (const record of provider.records) visit(record.document.root as never);
    return index.pages.find((page) => nodes.has(page.nodeId));
  }
  return undefined;
}

export interface PageTarget {
  readonly view?: PageView;
  readonly entry?: string | null;
  readonly fieldId?: string | null;
}

/** The address of a page in the Sitemap or Compositions, with what is open beside it. */
export function pageHref(mode: "sitemap" | "compositions", index: SiteIndex, page: PageInfo, { view = "content", entry, fieldId }: PageTarget = {}): string {
  const sitemap = index.sitemap;
  if (!sitemap) return PAGE_PATHS[mode];
  const generated = page.entry !== undefined || index.pages.some((other) => other !== page && other.nodeId === page.nodeId);
  const visitor = generated ? { visitorUrl: page.pathname } : {};
  if (mode === "compositions") return formatIntent({ route: "composer", mode: "page", sitemapProviderId: sitemap.providerId, sitemapId: sitemap.recordId, pageId: page.nodeId, ...visitor });
  const open = entry ? parseEntryKey(entry) : null;
  return formatIntent({
    route: "sitemapper", providerId: sitemap.providerId, sitemapId: sitemap.recordId, pageId: page.nodeId, ...visitor,
    ...(view === "content" ? {} : { view }), ...(open ? { entry: open, ...(fieldId ? { fieldId } : {}) } : {}),
  });
}

/** The address of a Content type, or of one Entry in it. */
export function contentHref(type: { readonly providerId: string; readonly modelId: string }, entry?: string | null, fieldId?: string | null): string {
  const open = entry ? parseEntryKey(entry) : null;
  return formatIntent({ route: "content", providerId: type.providerId, modelId: type.modelId, ...(open ? { entryId: open.recordId, ...(fieldId ? { fieldId } : {}) } : {}) });
}

/** The address of one Content rule, named by its key. */
export function ruleHref(rule: string): string {
  const [providerId = "", mappingId = ""] = rule.split("/");
  return formatIntent({ route: "mapping", providerId, mappingId });
}
