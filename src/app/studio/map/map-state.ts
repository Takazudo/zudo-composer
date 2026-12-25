// The map between two looks at it: which pages it shows, what is folded away
// and where the reader left the camera. The page tree in the rail shares the
// branch, so both always show the same part of the site.

import { computed, signal, type ReadonlySignal, type Scope, type Signal } from "@takazudo/zfb/zudo-react";
import type { SiteProject } from "../../../site-project/model/types";
import { derive, memo } from "../../../components/reactive";
import { readablePath } from "../readable-path";
import type { PageInfo, SiteIndex } from "../site-index";
import { centreCamera, fitCamera, holdCamera, outOfView, panCamera, pinchCamera, revealCamera, zoomCamera, type Camera, type Pinch, type Point } from "./map-camera";
import { layoutMap, type MapLayout, type MapTree, type Size } from "./map-layout";
import { createPageNotes, type PageNotes } from "./page-notes";

export interface Branch {
  readonly path: string;
  readonly title: string;
  readonly pages: number;
}

export interface MapState {
  readonly notes: PageNotes;
  /** The page whose branch the tree and the map are narrowed to. */
  readonly branch: ReadonlySignal<PageInfo | undefined>;
  /** Every branch below the first page, in tree order. */
  readonly branches: ReadonlySignal<readonly Branch[]>;
  showOnly(path: string | null): void;
  readonly folded: ReadonlySignal<ReadonlySet<string>>;
  toggleFold(path: string): void;
  foldAll(): void;
  unfoldAll(): void;
  readonly layout: ReadonlySignal<MapLayout>;
  /** The page on the map that is, or that hides, the open page. */
  readonly current: ReadonlySignal<string | null>;
  /** The pages that stand out for the filter and the highlighted mark; null while every page does. */
  readonly lit: ReadonlySignal<ReadonlySet<string> | null>;
  readonly camera: ReadonlySignal<Camera>;
  /** The last camera the map was fitted with. */
  readonly rest: ReadonlySignal<Camera>;
  readonly view: ReadonlySignal<Size>;
  /** Some page is out of the view. */
  readonly partly: ReadonlySignal<boolean>;
  readonly minimap: Signal<boolean>;
  readonly details: Signal<boolean>;
  resize(view: Size): void;
  /** Follows pages that were added, moved, folded or unfolded since the last call. */
  settle(layout: MapLayout): void;
  fit(): void;
  /** Moves the map by a distance on the screen, from where it is or from where a drag began. */
  pan(dx: number, dy: number, from?: Camera): void;
  zoom(factor: number, at?: Point): void;
  pinch(before: Pinch, after: Pinch): void;
  centre(point: Point): void;
  reveal(path: string | null): void;
}

export interface MapStateOptions {
  readonly index: ReadonlySignal<SiteIndex | null>;
  readonly project: ReadonlySignal<SiteProject | null>;
  readonly page: ReadonlySignal<PageInfo | undefined>;
  readonly filter: ReadonlySignal<string>;
  readonly minimap: Signal<boolean>;
}

/** A map with more pages than this starts with its largest branches folded. */
const CROWDED = 40;

const isBranch = (page: PageInfo | undefined): page is PageInfo => page !== undefined && page.children.length > 0;

/** Pages under this one, at every level. */
export function pagesBelow(index: SiteIndex, path: string): number {
  return (index.page(path)?.children ?? []).reduce((sum, child) => sum + 1 + pagesBelow(index, child), 0);
}

export function pageMatches(page: PageInfo, query: string): boolean {
  return `${page.title} ${readablePath(page.pathname)}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

function tree(index: SiteIndex, folded: ReadonlySet<string>, path: string): MapTree {
  const children = index.page(path)?.children ?? [];
  const shut = children.length > 0 && folded.has(path);
  return { path, hidden: shut ? pagesBelow(index, path) : 0, children: shut ? [] : children.map((child) => tree(index, folded, child)) };
}

function firstFolds(index: SiteIndex): ReadonlySet<string> {
  const folded = new Set<string>();
  let shown = index.pages.length;
  for (const page of index.pages.filter((candidate) => isBranch(candidate) && candidate.parent !== null).sort((left, right) => right.children.length - left.children.length)) {
    if (shown <= CROWDED) break;
    folded.add(page.pathname);
    shown -= page.children.length;
  }
  return folded;
}

export function createMapState(scope: Scope, { index, project, page, filter, minimap }: MapStateOptions): MapState {
  const notes = createPageNotes(scope, { index, project });
  const chosen = signal<string | null>(null);
  const branch = computed(() => {
    const found = chosen.value === null ? undefined : index.value?.page(chosen.value);
    return isBranch(found) ? found : undefined;
  });
  const folded = signal<ReadonlySet<string>>(new Set());
  const ancestors = (of: PageInfo | undefined): string[] => {
    const parent = of?.parent == null ? undefined : index.value?.page(of.parent);
    return parent ? [...ancestors(parent), parent.pathname] : [];
  };
  let started = false;
  scope.effect(() => {
    const at = index.value;
    if (!at || started) return;
    started = true;
    folded.value = firstFolds(at);
  });
  // A page opened from anywhere is shown: its branch unfolds, and a branch it is not in opens up.
  const opened = memo(() => page.value?.pathname);
  let last: string | undefined;
  let shut = folded.value;
  scope.effect(() => { shut = folded.value; });
  scope.effect(() => {
    const path = opened.value;
    const above = ancestors(page.value);
    if (path === last) return;
    last = path;
    if (above.some((parent) => shut.has(parent))) folded.value = new Set([...shut].filter((parent) => !above.includes(parent)));
    if (chosen.value !== null && chosen.value !== path && !above.includes(chosen.value)) chosen.value = null;
  });

  const layout = derive(() => [index.value, folded.value, branch.value?.pathname] as const, (at, closed, only) =>
    layoutMap(at ? (only === undefined ? at.roots : [only]).map((root) => tree(at, closed, root)) : []));
  const lit = memo((): ReadonlySet<string> | null => {
    const query = filter.value.trim(), color = notes.highlight.value;
    if (query === "" && color === null) return null;
    const found = (index.value?.pages ?? []).filter((candidate) => (query === "" || pageMatches(candidate, query)) && (color === null || notes.marksOn(candidate).includes(color)));
    return found.length > 0 ? new Set(found.map((candidate) => candidate.pathname)) : null;
  });

  // The camera is read far more often than it is written, and a write must never run the effect that made it.
  let now: Camera = { x: 0, y: 0, zoom: 1 };
  let size: Size = { width: 0, height: 0 };
  let laid: MapLayout | null = null;
  let fitted = true;
  const camera = signal(now);
  const rest = signal(now);
  const view = signal(size);
  const look = (next: Camera, byReader = true) => {
    if (byReader) fitted = false;
    now = next;
    camera.value = next;
  };
  const fit = () => {
    fitted = true;
    if (!laid || size.width === 0) return;
    look(fitCamera(laid, size, laid.nodes[0]), false);
    rest.value = now;
  };
  const current = computed(() => {
    const shown = layout.value;
    const at = page.value;
    return at ? [at.pathname, ...ancestors(at).reverse()].find((path) => shown.node(path)) ?? null : null;
  });
  const reveal = (path: string | null) => {
    const node = path === null ? undefined : laid?.node(path);
    const next = node && revealCamera(now, node, size);
    if (next) look(next);
  };
  // Details take room from the map, and are about the open page: it comes into what is left.
  const details = signal(false);
  let follow = false;
  scope.effect(() => { if (details.value) follow = true; });
  let held: string | null = null;
  const toggleFold = (path: string) => {
    const next = new Set(folded.value);
    if (!next.delete(path)) next.add(path);
    held = path;
    folded.value = next;
  };
  return {
    notes, branch, folded, layout, current, lit, camera, rest, view, minimap, details, toggleFold, fit, reveal,
    branches: derive(() => [index.value] as const, (at) => (at?.pages ?? []).filter((candidate) => isBranch(candidate) && candidate.parent !== null)
      .map(({ pathname, title }) => ({ path: pathname, title, pages: pagesBelow(at!, pathname) + 1 }))),
    showOnly(path) {
      chosen.value = path;
      fitted = true;
    },
    foldAll() {
      const at = index.value;
      if (!at) return;
      const top = new Set(branch.value ? [branch.value.pathname] : at.roots);
      folded.value = new Set(at.pages.filter((candidate) => isBranch(candidate) && !top.has(candidate.pathname)).map((candidate) => candidate.pathname));
      fitted = true;
    },
    unfoldAll() {
      folded.value = new Set();
      fitted = true;
    },
    partly: computed(() => outOfView(camera.value, layout.value.pages, view.value)),
    resize(next) {
      if (next.width === size.width && next.height === size.height) return;
      const node = current.value === null ? undefined : laid?.node(current.value);
      const stays = follow || (node !== undefined && revealCamera(now, node, size) === null);
      follow = false;
      size = next;
      view.value = next;
      if (fitted) fit();
      if (stays) reveal(current.value);
    },
    settle(next) {
      const before = laid;
      laid = next;
      const path = held ?? opened.value ?? "";
      held = null;
      if (fitted || !before) { fit(); return; }
      const from = before.node(path) ?? before.nodes[0], to = next.node(path) ?? next.nodes[0];
      if (from && to) look(holdCamera(now, from, to));
    },
    pan: (dx, dy, from = now) => { if (laid) look(panCamera(from, dx, dy, laid, size)); },
    zoom: (factor, at = { x: size.width / 2, y: size.height / 2 }) => look(zoomCamera(now, factor, at)),
    pinch: (before, after) => look(pinchCamera(now, before, after)),
    centre: (point) => look(centreCamera(now, point, size)),
  };
}
