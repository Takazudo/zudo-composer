import { isSafeRecordId, type RecordId } from "../shared";

type ProviderTarget = { readonly providerId: string };
export type RouteIntent =
  | { readonly route: "composer"; readonly action: "new" }
  | { readonly route: "composer"; readonly mode: "page"; readonly sitemapProviderId?: string; readonly sitemapId?: string; readonly pageId?: string; readonly visitorUrl?: string }
  | (ProviderTarget & { readonly route: "composer"; readonly compositionId: RecordId })
  | (ProviderTarget & { readonly route: "content"; readonly modelId: RecordId; readonly entryId?: RecordId; readonly viewId?: string; readonly fieldId?: RecordId; readonly valuePath?: readonly (RecordId | number)[] })
  | (ProviderTarget & { readonly route: "mapping"; readonly mappingId: RecordId })
  | (ProviderTarget & {
    readonly route: "sitemapper"; readonly sitemapId: RecordId; readonly pageId?: RecordId;
    /** Tells apart the pages one Sitemap node makes from its Entries. */
    readonly visitorUrl?: string;
    /** What the page shows besides its Content. */
    readonly view?: PageViewIntent;
    /** The Entry open beside the page, and the field to start in. */
    readonly entry?: { readonly providerId: string; readonly modelId: RecordId; readonly recordId: RecordId }; readonly fieldId?: RecordId;
  })
  | (ProviderTarget & { readonly route: "assets"; readonly assetId: RecordId })
  /** A file the site serves from its own source code; it has no id, only its path. */
  | { readonly route: "assets"; readonly file: string };
export type PageViewIntent = "map" | "metadata" | "structure";
export type RouteIntentRoute = RouteIntent["route"];
export type RouteIntentParseOutcome = { readonly status: "none" } | { readonly status: "matched"; readonly intent: RouteIntent } | { readonly status: "invalid"; readonly message: string };
export interface RouteIntentLocation { readonly pathname: string; readonly search: string; readonly hash?: string }
const PAGE_VIEWS: readonly PageViewIntent[] = ["map", "metadata", "structure"];
const PROVIDER_PARAMS = new Set(["provider", "sitemapProvider", "contentProvider"]);
const PATHS: Record<string, RouteIntentRoute> = { "/composer": "composer", "/content": "content", "/mapping": "mapping", "/sitemapper": "sitemapper", "/assets": "assets" };
const PARAMS: Record<RouteIntentRoute, readonly string[]> = { composer: ["provider", "composition", "new", "native", "sitemap", "page", "visitor", "sitemapProvider"], content: ["provider", "model", "entry", "view", "field", "path"], mapping: ["provider", "mapping"], sitemapper: ["provider", "sitemap", "page", "visitor", "view", "contentProvider", "model", "entry", "field"], assets: ["provider", "asset", "file"] };
export const isIntentProviderId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9](?:[a-z0-9_-]{0,126}[a-z0-9])?$/.test(value);

/** Keep visitor URL bytes intact; route membership is checked against the captured Sitemap. */
export function isNativeVisitorUrl(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//") || value.length > 8192 || (value.includes("\\") || [...value].some(character => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)) || /%(?![a-f0-9]{2})/iu.test(value)) return false;
  try { return new URL(value, "https://visitor.invalid").origin === "https://visitor.invalid"; } catch { return false; }
}

/** A path below the host's public directory, as the list of site files names it. */
function isSiteFilePath(value: string): boolean {
  return value.length <= 1024 && !value.includes("\\") && ![...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    && value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** Typed RFC6901 pointer segments: `f:` is a stable nested field id, `i:` a list index. */
export function encodeContentValuePath(path: readonly (RecordId | number)[]): string {
  if (path.length === 0 || path.length > 32) throw new TypeError("Content value path must contain 1-32 segments.");
  return `/${path.map((segment) => {
    if (typeof segment === "number") {
      if (!Number.isSafeInteger(segment) || segment < 0) throw new TypeError("Content value path index is malformed.");
      return `i:${segment}`;
    }
    if (!isSafeRecordId(segment)) throw new TypeError("Content value path field id is malformed.");
    return `f:${segment.replace(/~/g, "~0").replace(/\//g, "~1")}`;
  }).join("/")}`;
}

export function decodeContentValuePath(pointer: string): readonly (RecordId | number)[] {
  if (!pointer.startsWith("/") || pointer === "/") throw new TypeError("Content value path must be a non-empty RFC6901 pointer.");
  const encoded = pointer.slice(1).split("/");
  if (encoded.length > 32) throw new TypeError("Content value path is too deep.");
  return encoded.map((segment) => {
    if (/^i:(?:0|[1-9]\d*)$/.test(segment)) {
      const index = Number(segment.slice(2));
      if (!Number.isSafeInteger(index)) throw new TypeError("Content value path index is malformed.");
      return index;
    }
    if (!segment.startsWith("f:") || /~(?![01])/u.test(segment)) throw new TypeError("Content value path segment is malformed.");
    const fieldId = segment.slice(2).replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isSafeRecordId(fieldId)) throw new TypeError("Content value path field id is malformed.");
    return fieldId;
  });
}

/** Tells the application that the editor changed the address itself; no browser event does. */
export function notifyRouteSelection(): void { window.dispatchEvent(new Event("workspace-route-selection")); }

/** Exact paths and single-valued query fields. No hash routes or identity fallback. */
export function parseIntent(input?: RouteIntentLocation | URL | string): RouteIntentParseOutcome {
  try {
    const location = typeof input === "string" ? new URL(input, "https://intent.local") : input ?? (typeof window === "undefined" ? { pathname: "", search: "" } : window.location);
    const route = PATHS[location.pathname];
    if (!route) return { status: "none" };
    if ("hash" in location && location.hash) throw new Error("Workspace links cannot contain a hash route.");
    const params = new URLSearchParams(location.search);
    if ([...params.keys()].some((key) => !PARAMS[route].includes(key))) throw new Error("This workspace link contains an unsupported parameter.");
    if (!params.size) return { status: "none" };
    const read = (key: string, optional = false): string | undefined => {
      if (optional && !params.has(key)) return undefined;
      const values = params.getAll(key);
      if (values.length !== 1 || !values[0]) throw new Error(`This link must include one ${key} id.`);
      if (!(PROVIDER_PARAMS.has(key) ? isIntentProviderId(values[0]) : isSafeRecordId(values[0]))) throw new Error(`The ${key} id is malformed.`);
      return values[0];
    };
    if (route === "composer" && params.has("new")) {
      if (params.size !== 1 || params.get("new") !== "1") throw new Error("The new-Composition flag must be 1 and cannot be combined with a target.");
      return { status: "matched", intent: { route, action: "new" } };
    }
    for (const [flag, mode] of [["native", "page"]] as const) {
      if (route !== "composer" || !params.has(flag)) continue;
      if (params.getAll(flag).length !== 1 || params.get(flag) !== "1" || [...params.keys()].some(key => ![flag, "sitemap", "page", "visitor", "sitemapProvider"].includes(key))) throw new Error(`Native page links require ${flag}=1 and qualified sitemap/page ids.`);
      const sitemapId = read("sitemap", true), pageId = read("page", true);
      if ((sitemapId === undefined) !== (pageId === undefined)) throw new Error("A page target requires both sitemap and page ids.");
      {
        const sitemapProviderId = read("sitemapProvider", true);
        if (sitemapProviderId && !sitemapId) throw new Error("A qualified Sitemap provider requires Sitemap and page ids.");
        const visitorUrl = params.has("visitor") ? params.get("visitor")! : undefined;
        if (visitorUrl !== undefined && (params.getAll("visitor").length !== 1 || !isNativeVisitorUrl(visitorUrl))) throw new Error("Native visitor URL must be a valid same-origin root-relative URL.");
        return { status: "matched", intent: { route, mode, ...(sitemapProviderId ? { sitemapProviderId } : {}), ...(sitemapId ? { sitemapId, pageId } : {}), ...(visitorUrl === undefined ? {} : { visitorUrl }) } };
      }
    }
    if (params.has("sitemapProvider")) throw new Error("Qualified Sitemap providers require native=1.");
    if (params.has("visitor") && route !== "sitemapper") throw new Error("Visitor URLs require native=1.");
    if (route === "composer" && (params.has("sitemap") || params.has("page"))) throw new Error("Page identities require native=1.");
    if (route === "assets" && params.has("file")) {
      const file = params.get("file")!;
      if (params.size !== 1 || !isSiteFilePath(file)) throw new Error("A link to a site file must name that file alone.");
      return { status: "matched", intent: { route, file } };
    }
    const providerId = read("provider")!;
    let intent: RouteIntent;
    switch (route) {
      case "composer": intent = { route, providerId, compositionId: read("composition")! }; break;
      case "mapping": intent = { route, providerId, mappingId: read("mapping")! }; break;
      case "assets": intent = { route, providerId, assetId: read("asset")! }; break;
      case "sitemapper": {
        const pageId = read("page", true), view = params.get("view"), visitorUrl = params.get("visitor");
        if (params.getAll("view").length > 1 || (view !== null && !PAGE_VIEWS.includes(view as PageViewIntent))) throw new Error("This link names an unknown page view.");
        if (params.getAll("visitor").length > 1 || (visitorUrl !== null && (pageId === undefined || !isNativeVisitorUrl(visitorUrl)))) throw new Error("A page address must be a valid same-origin root-relative URL of the named page.");
        const contentProviderId = read("contentProvider", true), modelId = read("model", true), recordId = read("entry", true), fieldId = read("field", true);
        const named = [contentProviderId, modelId, recordId].filter((value) => value !== undefined).length;
        if ((named !== 0 && named !== 3) || (fieldId !== undefined && named === 0)) throw new Error("An open Entry needs its provider, Content type and id.");
        intent = { route, providerId, sitemapId: read("sitemap")!, ...(pageId === undefined ? {} : { pageId }), ...(visitorUrl === null ? {} : { visitorUrl }), ...(view === null ? {} : { view: view as PageViewIntent }),
          ...(contentProviderId && modelId && recordId ? { entry: { providerId: contentProviderId, modelId, recordId } } : {}), ...(fieldId === undefined ? {} : { fieldId }) }; break;
      }
      case "content": {
        const entryId = read("entry", true), viewId = read("view", true), fieldId = read("field", true);
        const pointer = params.get("path");
        if (params.getAll("path").length > 1 || (params.has("path") && !pointer)) throw new Error("This link must include one path pointer.");
        if (fieldId !== undefined && entryId === undefined) throw new Error("A Content field target requires an Entry.");
        if (pointer !== null && fieldId === undefined) throw new Error("A Content value path requires a field target.");
        const valuePath = pointer === null ? undefined : decodeContentValuePath(pointer);
        intent = { route, providerId, modelId: read("model")!, ...(entryId === undefined ? {} : { entryId }), ...(viewId === undefined ? {} : { viewId }), ...(fieldId === undefined ? {} : { fieldId }), ...(valuePath === undefined ? {} : { valuePath }) }; break;
      }
    }
    return { status: "matched", intent };
  } catch (cause) { return { status: "invalid", message: cause instanceof Error ? cause.message : "This workspace link is malformed." }; }
}

export function formatIntent(intent: RouteIntent): string {
  const params = new URLSearchParams();
  if ("providerId" in intent) params.set("provider", intent.providerId);
  switch (intent.route) {
    case "composer": if ("mode" in intent) { params.set("native", "1"); if (intent.sitemapProviderId) params.set("sitemapProvider", intent.sitemapProviderId); if (intent.sitemapId) params.set("sitemap", intent.sitemapId); if (intent.pageId) params.set("page", intent.pageId); if (intent.visitorUrl !== undefined) params.set("visitor", intent.visitorUrl); } else if ("action" in intent) params.set("new", "1"); else params.set("composition", intent.compositionId); break;
    case "mapping": params.set("mapping", intent.mappingId); break;
    case "assets": if ("file" in intent) params.set("file", intent.file); else params.set("asset", intent.assetId); break;
    case "sitemapper": {
      params.set("sitemap", intent.sitemapId);
      if (intent.pageId !== undefined) params.set("page", intent.pageId);
      if (intent.visitorUrl !== undefined) params.set("visitor", intent.visitorUrl);
      if (intent.view !== undefined) params.set("view", intent.view);
      if (intent.entry) { params.set("contentProvider", intent.entry.providerId); params.set("model", intent.entry.modelId); params.set("entry", intent.entry.recordId); }
      if (intent.fieldId !== undefined) params.set("field", intent.fieldId);
      break;
    }
    case "content": {
      params.set("model", intent.modelId);
      if (intent.entryId !== undefined) params.set("entry", intent.entryId);
      if (intent.viewId !== undefined) params.set("view", intent.viewId);
      if (intent.fieldId !== undefined) params.set("field", intent.fieldId);
      if (intent.valuePath !== undefined) params.set("path", encodeContentValuePath(intent.valuePath));
      break;
    }
  }
  const href = `/${intent.route}${params.size ? `?${params}` : ""}`;
  const result = parseIntent(href);
  if (result.status !== "matched") throw new TypeError(result.status === "invalid" ? result.message : "Missing route target.");
  return href;
}
