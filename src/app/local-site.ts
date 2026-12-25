// What the local authoring server knows about the site beyond the stored
// records: the pages its own renderer draws, and what its source publishes.

import { hostDocumentAvailable, nativeEditingAvailable, readNativeSite } from "../features/native-editing/session";
import type { PublishedContent } from "./provider-integration";
import type { HostPageSource } from "./studio/preview/host-pages";

/** One save reaches the server's watcher as a burst of file events. */
const SETTLE_MS = 150;

export function localHostPages(workspaceId: () => string): HostPageSource | undefined {
  if (!hostDocumentAvailable) return undefined;
  return {
    async read({ pathname, entries, without }, signal) {
      return (await readNativeSite<{ html: string | null }>("page-document", { workspaceId: workspaceId(), pathname, entries, without }, signal)).html;
    },
    subscribe(listener) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const later = () => { clearTimeout(timer); timer = setTimeout(listener, SETTLE_MS); };
      window.addEventListener("native-authoring-invalidated", later);
      return () => { clearTimeout(timer); window.removeEventListener("native-authoring-invalidated", later); };
    },
  };
}

export function localPublishedContent(workspaceId: () => string): (() => Promise<PublishedContent | null>) | undefined {
  if (!nativeEditingAvailable) return undefined;
  return async () => (await readNativeSite<{ content: PublishedContent | null }>("published-content", { workspaceId: workspaceId() })).content;
}
