import { batch, computed, signal, type ReadonlySignal, type Scope, type Signal } from "@takazudo/zfb/zudo-react";
import type { FrameState } from "../frame/frame-state";
import type { HostPresentation } from "../host-presentation";
import { notifyRouteSelection } from "../route-intents";
import { entryKey as keyOf } from "./entry-refs";
import type { SiteData } from "./site-data";
import type { EntryInfo, PageInfo, Placement, SiteIndex, TypeInfo } from "./site-index";
import { contentHref, pageHref, readStudioRoute, routePage, type PageTarget, type PageView, type StudioMode, type StudioRoute } from "./studio-route";
import type { TypeOrder } from "./type-order";

export type PreviewVersion = "original" | "draft";
export type PreviewDevice = "desktop" | "tablet" | "phone";
export type TypeKind = "all" | "list" | "single";

/** The one dialog the editor shows at a time. */
export type StudioDialog =
  | { readonly kind: "type-order" }
  | { readonly kind: "move-type"; readonly type: string }
  | { readonly kind: "drafts" };

/** A place chosen for the preview: scroll to it and outline it. */
export interface ChosenPlace {
  readonly entry: string;
  readonly pathname: string;
  readonly label: string;
}

export interface OpenEntryOptions {
  readonly fieldId?: string;
  /** Where on which page the Entry was picked; without it the current page wins, then the first page that shows it. */
  readonly place?: Pick<Placement, "pathname" | "label">;
}

export interface StudioState {
  readonly site: SiteData;
  readonly frame: FrameState;
  readonly presentation: HostPresentation;
  readonly route: ReadonlySignal<StudioRoute>;
  readonly mode: ReadonlySignal<StudioMode>;
  readonly view: ReadonlySignal<PageView>;
  /** The page in the title bar and the preview. In Content it is the page that shows the open type. */
  readonly page: ReadonlySignal<PageInfo | undefined>;
  readonly type: ReadonlySignal<TypeInfo | undefined>;
  /** The Entry open in the editor, whether saved or not yet. */
  readonly entryKey: ReadonlySignal<string | null>;
  readonly fieldId: Signal<string | null>;
  readonly place: Signal<ChosenPlace | null>;
  /** The Entry under the pointer in a list. */
  readonly hovered: Signal<string | null>;
  readonly version: Signal<PreviewVersion>;
  readonly device: Signal<PreviewDevice>;
  readonly marks: Signal<boolean>;
  readonly inspect: Signal<boolean>;
  /** The author's own order of Content types. */
  readonly order: TypeOrder;
  /** Content types as the rail lists them, in the author's order. */
  readonly types: ReadonlySignal<readonly TypeInfo[]>;
  readonly railFilter: Signal<string>;
  readonly typeKind: Signal<TypeKind>;
  /** The Content types left by the rail's filter and kind. */
  typesOf(kind: TypeKind): readonly TypeInfo[];
  /** Pages whose children show in the tree. */
  readonly openBranches: Signal<ReadonlySet<string>>;
  readonly dialog: Signal<StudioDialog | null>;
  /** Entries whose saved or unsaved values visitors do not see yet. */
  readonly draftCount: ReadonlySignal<number>;
  /** Changes the address without leaving the editor. */
  go(href: string, replace?: boolean): void;
  hrefForPage(pathname: string, target?: PageTarget): string;
  hrefForEntry(key: string, options?: OpenEntryOptions): string;
  openPage(pathname: string, target?: PageTarget): void;
  setView(view: PageView): void;
  openType(key: string): void;
  openEntry(key: string, options?: OpenEntryOptions): void;
  closeEntry(): void;
  addEntry(type: TypeInfo, values?: EntryInfo["record"]["values"]): void;
  /** Turns the preview to one place without changing what is being edited. */
  locate(entry: string, place: Pick<Placement, "pathname" | "label">): void;
}

export interface StudioStateOptions {
  readonly scope: Scope;
  readonly site: SiteData;
  readonly frame: FrameState;
  readonly location: ReadonlySignal<string>;
  readonly presentation: HostPresentation;
  readonly order: TypeOrder;
}

export function createStudioState({ scope, site, frame, location, presentation, order }: StudioStateOptions): StudioState {
  const lastPath = signal<string | null>(null);
  const lastType = signal<string | null>(null);
  const fieldId = signal<string | null>(null);
  const place = signal<ChosenPlace | null>(null);
  // The address leaves the studio one update before the studio unmounts; the last own one bridges it.
  let known: StudioRoute = readStudioRoute(location.value) ?? { mode: "sitemap", view: "content" };
  const route = computed(() => (known = readStudioRoute(location.value) ?? known));
  const mode = computed(() => route.value.mode);
  const index = site.index;
  const types = computed(() => order.arrange(index.value?.types ?? []));
  const railFilter = signal("");
  const typeKind = signal<TypeKind>("all");
  const openBranches = signal<ReadonlySet<string>>(new Set());
  const page = computed(() => {
    const at = index.value;
    const project = site.working.value;
    if (!at || !project) return undefined;
    const named = route.value.mode === "content" ? undefined : routePage(route.value, at, project);
    return named ?? (lastPath.value === null ? undefined : at.page(lastPath.value)) ?? at.page(at.roots[0] ?? "/");
  });
  const type = computed(() => {
    const at = index.value;
    if (!at) return undefined;
    return (route.value.type ? at.type(route.value.type) : undefined) ?? (lastType.value === null ? undefined : at.type(lastType.value)) ?? types.value[0];
  });
  const entryKey = computed(() => route.value.entry ?? null);

  const typesOf = (kind: TypeKind) => {
    const query = railFilter.value.trim().toLocaleLowerCase();
    return types.value.filter((candidate) => (kind === "all" || candidate.single === (kind === "single"))
      && `${candidate.name} ${candidate.modelId}`.toLocaleLowerCase().includes(query));
  };

  scope.effect(() => {
    const project = site.saved.value;
    if (project) order.open(project.id);
  });
  scope.effect(() => {
    const at = page.value;
    if (route.value.mode !== "content" && at) lastPath.value = at.pathname;
  });
  // The tree opens down to the current page; a branch the author closed stays closed until then.
  scope.effect(() => {
    const at = index.value;
    const pathname = page.value?.pathname;
    if (!at || pathname === undefined) return;
    const open = new Set(openBranches.value);
    if (open.size === 0) for (const root of at.roots) open.add(root);
    for (let parent = at.page(pathname)?.parent; parent; parent = at.page(parent)?.parent) open.add(parent);
    if (open.size !== openBranches.value.size) openBranches.value = open;
  });
  let railMode = mode.value;
  scope.effect(() => {
    const next = mode.value;
    if (next === railMode) return;
    railMode = next;
    railFilter.value = "";
  });
  scope.effect(() => { if (route.value.type) lastType.value = route.value.type; });
  scope.effect(() => { fieldId.value = route.value.fieldId ?? null; });

  const go = (href: string, replace = false) => {
    const url = new URL(href, window.location.href);
    const next = url.pathname + url.search + url.hash;
    if (next === location.value) return;
    window.history[replace ? "replaceState" : "pushState"](window.history.state, "", next);
    notifyRouteSelection(replace ? "replace" : "push");
  };
  const pageAt = (at: SiteIndex, pathname: string) => at.page(pathname) ?? page.value;
  const hrefForPage = (pathname: string, target: PageTarget = {}) => {
    const at = index.value;
    const found = at && pageAt(at, pathname);
    return at && found ? pageHref(mode.value === "compositions" ? "compositions" : "sitemap", at, found, target) : "/sitemapper";
  };
  const placeOf = (key: string, wanted?: Pick<Placement, "pathname" | "label">): Placement | undefined => {
    const placements = index.value?.entry(key)?.placements ?? [];
    return (wanted && placements.find((candidate) => candidate.pathname === wanted.pathname && candidate.label === wanted.label))
      ?? placements.find((candidate) => candidate.pathname === page.value?.pathname) ?? placements[0];
  };
  const hrefForEntry = (key: string, options: OpenEntryOptions = {}) => {
    const at = index.value;
    const info = at?.entry(key);
    const typed = info && at!.type(info.type);
    if (mode.value === "content" && typed) return contentHref(typed, key, options.fieldId);
    const shown = placeOf(key, options.place);
    const target = at && ((shown && at.page(shown.pathname)) ?? page.value);
    return at && target ? pageHref("sitemap", at, target, { entry: key, fieldId: options.fieldId }) : typed ? contentHref(typed, key, options.fieldId) : "/content";
  };
  const show = (key: string, shown: Pick<Placement, "pathname" | "label"> | undefined) => {
    place.value = shown ? { entry: key, pathname: shown.pathname, label: shown.label } : null;
    if (shown) lastPath.value = shown.pathname;
  };
  const openEntry = (key: string, options: OpenEntryOptions = {}) => batch(() => {
    const href = hrefForEntry(key, options);
    show(key, placeOf(key, options.place));
    frame.drawer.value = false;
    go(href);
    fieldId.value = options.fieldId ?? null;
  });
  const openType = (key: string) => batch(() => {
    const at = index.value;
    const next = at?.type(key);
    if (!at || !next) return;
    frame.drawer.value = false;
    if (!typesOf(typeKind.value).includes(next)) { typeKind.value = "all"; railFilter.value = ""; }
    const first = next.entries.find((entry) => at.entry(entry)!.placements.some((candidate) => candidate.pathname === page.value?.pathname))
      ?? next.entries.find((entry) => at.entry(entry)!.placements.length > 0);
    if (first) show(first, placeOf(first)); else place.value = null;
    // A type with exactly one Entry has nothing to list; its fields open at once.
    go(contentHref(next, next.single ? next.entries[0] : null));
  });
  return {
    site, frame, presentation, route, mode, page, type, entryKey, fieldId, place,
    view: computed(() => route.value.view),
    hovered: signal<string | null>(null),
    version: signal<PreviewVersion>("draft"),
    device: signal<PreviewDevice>("desktop"),
    marks: signal(false),
    inspect: signal(true),
    order, types, railFilter, typeKind, typesOf, openBranches,
    dialog: signal<StudioDialog | null>(null),
    draftCount: computed(() => types.value.reduce((sum, candidate) => sum + candidate.drafts, 0)),
    go, hrefForPage, hrefForEntry, openType, openEntry,
    openPage(pathname, target = {}) {
      batch(() => {
        const next = index.value?.page(pathname);
        if (!next) return;
        frame.drawer.value = false;
        place.value = null;
        lastPath.value = pathname;
        go(hrefForPage(pathname, target));
      });
    },
    setView(view) {
      const at = page.value;
      if (at) go(hrefForPage(at.pathname, { view }), true);
    },
    closeEntry() {
      batch(() => {
        const at = page.value;
        fieldId.value = null;
        if (mode.value === "content") { if (type.value) go(contentHref(type.value)); return; }
        place.value = null;
        if (at) go(hrefForPage(at.pathname));
      });
    },
    addEntry(of, values = {}) {
      batch(() => {
        const ref = site.drafts.create(of.providerId, of.modelId, values);
        const key = keyOf(ref);
        const at = index.value;
        const shownAt = page.value;
        place.value = null;
        go(mode.value === "content" || !at || !shownAt ? contentHref(of, key) : pageHref("sitemap", at, shownAt, { entry: key }));
      });
    },
    locate(key, target) { batch(() => { show(key, target); if (mode.value !== "content") { const at = index.value; const next = at?.page(target.pathname); if (at && next) go(pageHref("sitemap", at, next, { entry: entryKey.value }), true); } }); },
  };
}
