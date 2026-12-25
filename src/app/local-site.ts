// What the local authoring server knows about the site beyond the stored
// records: the pages its own renderer draws, and what its source publishes.

import { hostDocumentAvailable, nativeEditingAvailable, readNativeSite } from "../features/native-editing/session";
import type { PublishedContent } from "./provider-integration";
import type { DrawnPage } from "./studio/assets/file-uses";
import type { HostPageSource } from "./studio/preview/host-pages";

/** One save reaches the server's watcher as a burst of file events. */
const SETTLE_MS = 150;

/** Reports each burst of changes the local server saw, once it is over: which stores, or null when it could be any. */
export function watchLocalChanges(listener: (stores: ReadonlySet<string> | null) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stores: Set<string> | null = new Set();
  const later = (event: Event) => {
    const store = (event as CustomEvent<string | null>).detail;
    if (store === null) stores = null; else stores?.add(store);
    clearTimeout(timer);
    timer = setTimeout(() => { const changed = stores; stores = new Set(); listener(changed); }, SETTLE_MS);
  };
  window.addEventListener("native-authoring-invalidated", later);
  return () => { clearTimeout(timer); window.removeEventListener("native-authoring-invalidated", later); };
}

export function localHostPages(workspaceId: () => string): HostPageSource | undefined {
  if (!hostDocumentAvailable) return undefined;
  return {
    async read({ pathname, entries, without }, signal) {
      return (await readNativeSite<{ html: string | null }>("page-document", { workspaceId: workspaceId(), pathname, entries, without }, signal)).html;
    },
    references: async (signal) => (await readNativeSite<{ routes: readonly DrawnPage[] }>("site-file-uses", { workspaceId: workspaceId() }, signal)).routes,
    subscribe: (listener) => watchLocalChanges(() => listener()),
  };
}

export function localPublishedContent(workspaceId: () => string): (() => Promise<PublishedContent | null>) | undefined {
  if (!nativeEditingAvailable) return undefined;
  return async () => (await readNativeSite<{ content: PublishedContent | null }>("published-content", { workspaceId: workspaceId() })).content;
}
