// What the local authoring server knows about the site beyond the stored
// records: the pages its own renderer draws, what its source publishes, and
// which stores have just been written.

import { fileProviderConfig } from "virtual:composer-file-provider-config";
import { authoringFetch } from "../shared/authoring-fetch";
import { AUTHORING_READ_HEADER } from "../shared/authoring-read-retry";
import { strangeAnswerMessage, transportFailureMessage } from "../shared/server-answer";
import type { PublishedContent } from "./provider-integration";
import type { DrawnPage } from "./studio/assets/file-uses";
import type { HostPageSource } from "./studio/preview/host-pages";

/** One save reaches the server's watcher as a burst of file events. */
const SETTLE_MS = 150;

/** The server's own answer that it cannot do what was asked. */
class SiteRefusal extends Error {}

/** The server answers only a browser of its own computer, and reads only. */
function localSite() {
  if (!fileProviderConfig?.localSite || !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) return undefined;
  const { localSite: { endpoint, hostDocument }, capability, capabilityHeader } = fileProviderConfig;
  return {
    drawsPages: hostDocument === true,
    async ask<T>(operation: "page-document" | "published-content" | "site-file-uses", input: object, signal?: AbortSignal): Promise<T> {
      try {
        const response = await authoringFetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", [capabilityHeader]: capability, [AUTHORING_READ_HEADER]: "1" },
          body: JSON.stringify({ operation, input }),
          ...(signal ? { signal } : {}),
        });
        const answer = await response.json().catch(() => null);
        if (!response.ok || answer?.ok !== true) throw new SiteRefusal(answer?.error?.message ?? strangeAnswerMessage(response.status));
        return answer.result;
      } catch (cause) {
        signal?.throwIfAborted();
        throw cause instanceof SiteRefusal ? cause : new Error(transportFailureMessage(cause), { cause });
      }
    },
  };
}

/** Reports which stores the local server saw change ("source" is the site's code), once each burst of changes is over. */
export function watchLocalChanges(listener: (stores: ReadonlySet<string>) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stores = new Set<string>();
  const later = ({ store }: { store: string }) => {
    stores.add(store);
    clearTimeout(timer);
    timer = setTimeout(() => { const changed = stores; stores = new Set(); listener(changed); }, SETTLE_MS);
  };
  import.meta.hot?.on("composer:changed", later);
  return () => { clearTimeout(timer); import.meta.hot?.off("composer:changed", later); };
}

export function localHostPages(workspaceId: () => string): HostPageSource | undefined {
  const site = localSite();
  if (!site?.drawsPages) return undefined;
  return {
    async read({ pathname, entries, without }, signal) {
      return (await site.ask<{ html: string | null }>("page-document", { workspaceId: workspaceId(), pathname, entries, without }, signal)).html;
    },
    references: async (signal) => (await site.ask<{ routes: readonly DrawnPage[] }>("site-file-uses", { workspaceId: workspaceId() }, signal)).routes,
    subscribe: (listener) => watchLocalChanges(() => listener()),
  };
}

export function localPublishedContent(workspaceId: () => string): (() => Promise<PublishedContent | null>) | undefined {
  const site = localSite();
  return site && (async () => (await site.ask<{ content: PublishedContent | null }>("published-content", { workspaceId: workspaceId() })).content);
}
