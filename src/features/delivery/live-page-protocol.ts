// The editor and its live page frame. The editor compiles; the frame only draws.

import type { SiteCompiledRouteComposition } from "../../site-project/compiler";
import { isWorkingPreviewPath, toDeliveryHref } from "./routing";

const LIVE_PAGE_PROTOCOL = "zudo-live-page-v1";
const LIVE_PAGE_HASH = "#live";
const LIVE_PAGE_BASE = "/website-preview";

export { LIVE_PAGE_BASE };

/** The page the frame should show from now on. */
export interface LivePageRequest {
  readonly protocol: typeof LIVE_PAGE_PROTOCOL;
  readonly type: "show";
  readonly revision: number;
  readonly pathname: string;
  readonly title: string;
  readonly composition: SiteCompiledRouteComposition;
}

/** `ready` once the frame listens, then `shown` for each request that reached the screen. */
export type LivePageReply =
  | { readonly protocol: typeof LIVE_PAGE_PROTOCOL; readonly type: "ready" }
  | { readonly protocol: typeof LIVE_PAGE_PROTOCOL; readonly type: "shown"; readonly revision: number };

export function livePageHref(pathname: string): string {
  return `${toDeliveryHref(pathname, LIVE_PAGE_BASE)}${LIVE_PAGE_HASH}`;
}

/** The same address opened in a tab of its own is the ordinary working preview. */
export function isLivePageFrame(view: Window = window): boolean {
  return view.parent !== view && view.location.hash === LIVE_PAGE_HASH && isWorkingPreviewPath(view.location.pathname);
}

export function livePageRequest(page: Omit<LivePageRequest, "protocol" | "type">): LivePageRequest {
  return { protocol: LIVE_PAGE_PROTOCOL, type: "show", ...page };
}

function sentBy(event: MessageEvent, source: Window | null): boolean {
  return source !== null && event.source === source && event.origin === window.location.origin && event.data?.protocol === LIVE_PAGE_PROTOCOL;
}

export function readLivePageRequest(event: MessageEvent, source: Window | null): LivePageRequest | null {
  return sentBy(event, source) && event.data.type === "show" ? event.data as LivePageRequest : null;
}

export function readLivePageReply(event: MessageEvent, source: Window | null): LivePageReply | null {
  return sentBy(event, source) && (event.data.type === "ready" || event.data.type === "shown") ? event.data as LivePageReply : null;
}

export function postLivePage(target: Window, message: LivePageRequest | ({ type: "ready" } | { type: "shown"; revision: number })): void {
  target.postMessage({ protocol: LIVE_PAGE_PROTOCOL, ...message }, window.location.origin);
}
