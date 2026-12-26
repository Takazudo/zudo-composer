// What a reviewer leaves on the page tree: color marks and requested changes.
// Both are kept in this browser, one set per sitemap.

import { computed, signal, type ReadonlySignal, type Scope, type Signal } from "@takazudo/zfb/zudo-react";
import type { SiteProject } from "../../../site-project/model/types";
import type { SitemapDocument } from "../../../sitemapper/model/types";
import { memo } from "../../../components/reactive";
import { parseEntryKey } from "../entry-refs";
import type { PageInfo, SiteIndex } from "../site-index";
import { EMPTY_MARKS, MARKS_PREFIX, markLabel, readMarks, renameMark, toggleMark, writeMarks, type MarkColor, type MarkState } from "./marks";
import { REQUESTS_PREFIX, buildRequestSet, describeRequest, readRequests, requestText, writeRequests, type PageRequest, type RouteOf } from "./page-requests";

export interface PageNotes {
  readonly marks: ReadonlySignal<MarkState>;
  /** The mark whose pages stand out on the map. */
  readonly highlight: Signal<MarkColor | null>;
  marksOn(page: PageInfo): readonly MarkColor[];
  toggleMark(page: PageInfo, color: MarkColor): void;
  renameMarks(labels: Partial<Record<MarkColor, string>>): void;
  /** The page tree as the source code declares it. */
  readonly document: ReadonlySignal<SitemapDocument | null>;
  readonly requests: ReadonlySignal<readonly PageRequest[]>;
  /** One line per request, in the same order. */
  readonly lines: ReadonlySignal<readonly string[]>;
  addRequest(request: PageRequest): void;
  removeRequest(at: number): void;
  clearRequests(): void;
  /** What the agent or person who maintains the source code gets. */
  text(): string;
}

const entryOf = (page: PageInfo) => (page.entry === undefined ? undefined : parseEntryKey(page.entry)?.recordId);

/** Every page a generated page's node makes shares that node's id, so a mark also names the Entry. */
const markKey = (page: PageInfo) => { const entry = entryOf(page); return entry === undefined ? page.nodeId : JSON.stringify([page.nodeId, entry]); };

const browserStorage = () => { try { return window.localStorage; } catch { return undefined; } };

export function createPageNotes(scope: Scope, { index, project }: { index: ReadonlySignal<SiteIndex | null>; project: ReadonlySignal<SiteProject | null> }): PageNotes {
  const marks = signal<MarkState>(EMPTY_MARKS);
  const requests = signal<readonly PageRequest[]>([]);
  const sitemap = memo(() => index.value?.sitemap ?? null);
  const document = computed(() => {
    const at = sitemap.value;
    return project.value?.providers.sitemaps.find((provider) => provider.id === at?.providerId)?.records.find((record) => record.id === at?.recordId)?.document ?? null;
  });
  let key: string | null = null;
  const lookAtMarks = () => { marks.value = key === null ? EMPTY_MARKS : readMarks(browserStorage(), key); };
  const lookAtRequests = () => { requests.value = key === null ? [] : readRequests(browserStorage(), key); };
  scope.effect(() => {
    const at = sitemap.value;
    const next = at && JSON.stringify([at.providerId, at.recordId]);
    if (next === key) return;
    key = next;
    lookAtMarks();
    lookAtRequests();
  });
  // Another tab of this browser writes either list as a whole. The other one stays: it may hold what found no room in the storage.
  const elsewhere = ({ key: changed }: StorageEvent) => {
    if (changed === null || changed === `${MARKS_PREFIX}${key}`) lookAtMarks();
    if (changed === null || changed === `${REQUESTS_PREFIX}${key}`) lookAtRequests();
  };
  window.addEventListener("storage", elsewhere);
  scope.onCleanup(() => window.removeEventListener("storage", elsewhere));
  const setMarks = (next: MarkState) => {
    marks.value = next;
    if (key !== null) writeMarks(browserStorage(), key, next);
  };
  const setRequests = (next: readonly PageRequest[]) => {
    requests.value = next;
    if (key !== null) writeRequests(browserStorage(), key, next);
  };
  const marksOn = (page: PageInfo) => marks.value.pages[markKey(page)] ?? [];
  const route: RouteOf = (pageId, entryId) => {
    const pages = index.value?.pages.filter((page) => page.nodeId === pageId && (entryId === undefined || entryOf(page) === entryId)) ?? [];
    return pages.length === 1 ? pages[0]!.pathname : undefined;
  };
  return {
    marks, document, requests, marksOn,
    highlight: signal<MarkColor | null>(null),
    toggleMark: (page, color) => setMarks(toggleMark(marks.value, markKey(page), color)),
    renameMarks: (labels) => setMarks((Object.entries(labels) as [MarkColor, string][]).reduce((state, [color, label]) => renameMark(state, color, label), marks.value)),
    lines: computed(() => {
      const at = document.value;
      return at ? requests.value.map((request) => describeRequest(at, request, request.op === "note" ? route(request.pageId, request.entryId) : undefined)) : [];
    }),
    addRequest: (request) => setRequests([...requests.value, request]),
    removeRequest: (at) => setRequests(requests.value.filter((_, index) => index !== at)),
    clearRequests: () => setRequests([]),
    text() {
      const at = sitemap.value, tree = document.value;
      if (!at || !tree) return "";
      const marked = (index.value?.pages ?? []).flatMap((page) => {
        const own = marksOn(page);
        const entryId = entryOf(page);
        return own.length === 0 ? [] : [{ pageId: page.nodeId, ...(entryId === undefined ? {} : { entryId }), route: page.pathname, marks: own.map((color) => markLabel(marks.value, color)) }];
      });
      return requestText(buildRequestSet({ providerId: at.providerId, sitemapId: at.recordId, name: tree.name }, tree, route, requests.value, marked));
    },
  };
}
