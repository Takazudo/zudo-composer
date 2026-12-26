import { batch, computed, signal, type ReadonlySignal, type Scope, type Signal } from "@takazudo/zfb/zudo-react";
import { derive, memo } from "../../components/reactive";
import type { FrameState } from "../frame/frame-state";
import type { HostPresentation } from "../host-presentation";
import type { ContentPublishing } from "../provider-integration";
import { notifyRouteSelection } from "../route-intents";
import { createEntryActions, type EntryActions, type EntryStore } from "./entry-actions";
import type { EntryValues } from "./entry-drafts";
import { describedPage, metadataOnlyFields } from "./entry-notes";
import { createMapState, type MapState } from "./map/map-state";
import type { PageRequestOp } from "./map/page-requests";
import { entryKey as keyOf } from "./entry-refs";
import { newEntryValues } from "./new-entry";
import { contentRules, type ContentRule } from "./rules/content-rules";
import type { SiteData } from "./site-data";
import { NO_ADDRESS, type EntryState, type PageInfo, type Placement, type SiteIndex, type TypeInfo } from "./site-index";
import { contentHref, pageHref, readStudioRoute, routePage, ruleHref, type PageTarget, type PageView, type StudioMode, type StudioRoute } from "./studio-route";
import type { TypeOrder } from "./type-order";

export type PreviewVersion = "original" | "draft";
export type PreviewDevice = "desktop" | "tablet" | "phone";
export type TypeKind = "all" | "list" | "single";
export type EntryFilter = "all" | EntryState;

/** Rows a page's list starts with, and how many more one press adds to a very long one. */
export const FIRST_ROWS = 6;
export const MORE_ROWS = 100;

/** The one dialog the editor shows at a time. */
export type StudioDialog =
  | { readonly kind: "type-order" }
  | { readonly kind: "move-type"; readonly type: string }
  | { readonly kind: "drafts" }
  | { readonly kind: "publish" }
  | { readonly kind: "list-options"; readonly type: string }
  | { readonly kind: "fields"; readonly type: string }
  | { readonly kind: "relations" | "values" | "places" | "history" | "ai"; readonly entry: string }
  /** Fields saved elsewhere while they were edited here; `saved` holds the values there now. */
  | { readonly kind: "clash"; readonly entry: string; readonly fields: readonly string[]; readonly saved: EntryValues }
  | { readonly kind: "trash"; readonly type: string }
  | { readonly kind: "pages" }
  | { readonly kind: "template" }
  | { readonly kind: "add-entry" }
  /** What someone wants changed on a page; `page` is its visitor path. */
  | { readonly kind: "request"; readonly op: PageRequestOp; readonly page: string }
  | { readonly kind: "requests"; readonly copy?: boolean }
  | { readonly kind: "mark-labels" }
  /** What can be done to one file, named by its key. */
  | { readonly kind: "file-details" | "edit-image" | "use-file"; readonly file: string }
  | { readonly kind: "view-file"; readonly file: string; readonly version?: string }
  | { readonly kind: "move-files"; readonly files: readonly string[] }
  /** A new folder, or the one named by `folder`. */
  | { readonly kind: "folder"; readonly folder?: string; readonly parent?: string }
  /** `run` answers with the reason when it could not be done; the question then stays open. `keep` names the way out. */
  | { readonly kind: "notice"; readonly title: string; readonly message: string }
  | { readonly kind: "confirm"; readonly title: string; readonly message: string; readonly action: string; readonly keep?: string; readonly run: () => void | Promise<string | null> };

/** A place chosen for the preview: scroll to it and outline it. */
export interface ChosenPlace {
  readonly entry: string;
  readonly pathname: string;
  readonly label: string;
}

/** Something to scroll to and outline for a moment, with nothing there to edit; without either, the top of the page. */
export interface SpotRequest {
  readonly pathname: string;
  readonly nodeId?: string;
  /** The address of a file whose picture or link is meant, inside the component where one is named. */
  readonly file?: string;
}

/** The control an address, a click in the preview or a refused save asks for. Each request counts once. */
export interface FocusRequest {
  readonly entry: string;
  readonly fieldId: string;
  /** A part inside the field's value. */
  readonly valuePath?: readonly (string | number)[];
}

export interface OpenEntryOptions {
  readonly fieldId?: string;
  /** Where on which page the Entry was picked; without it the current page wins, then the first page that shows it. */
  readonly place?: Pick<Placement, "pathname" | "label">;
}

export interface StudioState {
  readonly site: SiteData;
  readonly frame: FrameState;
  /** A public demo keeps every change in the visitor's own browser. */
  readonly hostedDemo: boolean;
  /** How the saved Content gets published from here, on a CMS that a team shares. */
  readonly publishing: ContentPublishing | undefined;
  readonly presentation: HostPresentation;
  readonly route: ReadonlySignal<StudioRoute>;
  readonly mode: ReadonlySignal<StudioMode>;
  readonly view: ReadonlySignal<PageView>;
  /** The page in the title bar and the preview. In Content it is the page that shows the open type, among the rules one the open rule fills. */
  readonly page: ReadonlySignal<PageInfo | undefined>;
  readonly type: ReadonlySignal<TypeInfo | undefined>;
  /** Every Content rule, in the order of the Content types, and the open one. */
  readonly rules: ReadonlySignal<readonly ContentRule[]>;
  readonly rule: ReadonlySignal<ContentRule | undefined>;
  /** The Entry open in the editor, whether saved or not yet. */
  readonly entryKey: ReadonlySignal<string | null>;
  /** The field being edited, which the preview outlines. */
  readonly fieldId: Signal<string | null>;
  readonly focus: Signal<FocusRequest | null>;
  readonly place: Signal<ChosenPlace | null>;
  readonly spot: Signal<SpotRequest | null>;
  /** The Entry under the pointer in a list. */
  readonly hovered: Signal<string | null>;
  readonly version: Signal<PreviewVersion>;
  readonly device: Signal<PreviewDevice>;
  readonly marks: Signal<boolean>;
  readonly inspect: Signal<boolean>;
  /** Where the window has room for one pane, whether the metadata cards show instead of the fields. */
  readonly metaPreview: Signal<boolean>;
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
  /** How many rows of a list show, by Content type, once the author opened or folded it. */
  readonly rows: Signal<ReadonlyMap<string, number>>;
  /** What the list is searched for, and whether the page's own search is open. */
  readonly query: Signal<string>;
  readonly searching: Signal<boolean>;
  /** Which Entries of the open type are listed. */
  readonly status: Signal<EntryFilter>;
  readonly showIds: Signal<boolean>;
  /** What the middle pane lists, so its scroll position and its rows belong to it alone. */
  readonly listed: ReadonlySignal<string>;
  readonly scrolled: Map<string, number>;
  /** The Entry the editor was last open on; its row takes the focus back. */
  readonly lastEntry: { current: string | null };
  readonly dialog: Signal<StudioDialog | null>;
  readonly map: MapState;
  readonly actions: EntryActions;
  /** Entries whose saved or unsaved values visitors do not see yet. */
  readonly draftCount: ReadonlySignal<number>;
  /** Changes the address without leaving the editor. */
  go(href: string, replace?: boolean): void;
  hrefForPage(pathname: string, target?: PageTarget): string;
  hrefForEntry(key: string, options?: OpenEntryOptions): string;
  openPage(pathname: string, target?: PageTarget): void;
  setView(view: PageView): void;
  /** Gives the whole window to the preview, or takes it back. */
  setFull(full: boolean): void;
  openType(key: string): void;
  openRule(key: string): void;
  openEntry(key: string, options?: OpenEntryOptions): void;
  closeEntry(): void;
  /** Why the type takes no new Entry here, or null when it does. */
  addBlocked(type: TypeInfo): string | null;
  /** Starts an Entry of the type; `onPage` asks for one that joins the open page's list. */
  addEntry(type: TypeInfo, onPage?: boolean): void;
  /** Turns the preview to one place without changing what is being edited. */
  turnToPlace(entry: string, place: Pick<Placement, "pathname" | "label">): void;
  /** The same where the author can see it: without room beside the editor, over the whole window. */
  locate(entry: string, place: Pick<Placement, "pathname" | "label">): void;
  /** Shows where a component is, or a page from its top. Without a path it is on the open page. */
  pointOut(nodeId: string | undefined, pathname?: string, file?: string): void;
}

export interface StudioStateOptions {
  readonly scope: Scope;
  readonly site: SiteData;
  readonly frame: FrameState;
  readonly location: ReadonlySignal<string>;
  readonly presentation: HostPresentation;
  readonly order: TypeOrder;
  /** Where Entries of one Content provider are written. */
  readonly store: (providerId: string) => EntryStore | undefined;
  readonly hostedDemo?: boolean;
  readonly publishing?: ContentPublishing;
}

/** Whether an address of this mode says which page is open. The others show the last one, or one that fits what they open. */
const namesPage = (mode: StudioMode) => mode === "sitemap" || mode === "compositions";

export function createStudioState({ scope, site, frame, location, presentation, order, store, hostedDemo = false, publishing }: StudioStateOptions): StudioState {
  const lastPath = frame.page;
  const fieldId = signal<string | null>(null);
  const focus = signal<FocusRequest | null>(null);
  const spot = signal<SpotRequest | null>(null);
  const place = signal<ChosenPlace | null>(null);
  const turnTo = (nodeId: string | undefined, pathname: string, file?: string) => batch(() => {
    place.value = null;
    lastPath.value = pathname;
    spot.value = { pathname, ...(nodeId === undefined ? {} : { nodeId }), ...(file === undefined ? {} : { file }) };
  });
  // The address leaves the studio one update before the studio unmounts; the last own one bridges it.
  let known: StudioRoute = readStudioRoute(location.value) ?? { mode: "sitemap", view: "content" };
  const route = computed(() => (known = readStudioRoute(location.value) ?? known));
  const mode = computed(() => route.value.mode);
  const index = site.index;
  const types = computed(() => order.arrange(index.value?.types ?? []));
  const railFilter = signal("");
  const typeKind = signal<TypeKind>("all");
  const openBranches = signal<ReadonlySet<string>>(new Set());
  let lastPage: PageInfo | undefined;
  const page = computed((): PageInfo | undefined => {
    const at = index.value;
    const project = site.working.value;
    if (!at || !project) return undefined;
    const { mode: destination, visitorUrl, entry } = route.value;
    const path = namesPage(destination) ? visitorUrl : lastPath.value ?? undefined;
    if (path !== undefined && !at.page(path)) {
      // An article keeps its page while its address is retyped, and while it has none.
      const subject = entry ?? lastPage?.entry;
      const own = subject === undefined ? undefined : at.pages.find((candidate) => candidate.entry === subject);
      if (own) return lastPage = own;
      if (lastPage?.entry !== undefined && lastPage.entry === entry) return { ...lastPage, problem: NO_ADDRESS };
    }
    const named = namesPage(destination) ? routePage(route.value, at, project) : undefined;
    return lastPage = named ?? at.page(lastPath.value ?? "") ?? at.page(lastPage?.parent ?? "") ?? at.page(at.roots[0] ?? "/");
  });
  const type = computed(() => {
    const at = index.value;
    if (!at) return undefined;
    return (route.value.type ? at.type(route.value.type) : undefined) ?? types.value[0];
  });
  const rules = derive(() => [index.value, site.shown.value, types.value], (at, project, arranged) => (at && project ? contentRules(at, project, arranged) : []));
  const rule = computed(() => (route.value.rule === undefined ? undefined : rules.value.find((candidate) => candidate.key === route.value.rule)));
  const entryKey = computed(() => route.value.entry ?? null);

  const go = (href: string, replace = false) => {
    const url = new URL(href, window.location.href);
    const next = url.pathname + url.search + url.hash;
    if (next === location.value) return;
    window.history[replace ? "replaceState" : "pushState"](null, "", next);
    notifyRouteSelection();
  };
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
    if (namesPage(route.value.mode) && at) lastPath.value = at.pathname;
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
  const rows = signal<ReadonlyMap<string, number>>(new Map());
  const scrolled = new Map<string, number>();
  const lastEntry: { current: string | null } = { current: null };
  const version = signal<PreviewVersion>("draft");
  const inspect = signal(true);
  const query = signal("");
  const searching = signal(false);
  const metaPreview = signal(false);
  const status = signal<EntryFilter>("all");
  // Another page, type or destination starts with its list untouched. Coming back from an Entry does not.
  let railMode = mode.value;
  scope.effect(() => {
    const next = mode.value;
    if (next === railMode) return;
    railMode = next;
    railFilter.value = "";
  });
  // Assets has a list of its own; what was open before stays as it was.
  let shownList = "";
  const listed = memo(() => (mode.value === "assets" ? shownList : mode.value === "content" ? `type:${type.value?.key ?? ""}` : mode.value === "rules" ? `rule:${rule.value?.key ?? ""}` : `page:${page.value?.pathname ?? ""}`));
  shownList = listed.value;
  scope.effect(() => {
    const next = listed.value;
    if (next === shownList) return;
    shownList = next;
    scrolled.delete(next);
    lastEntry.current = null;
    batch(() => { rows.value = new Map(); query.value = ""; searching.value = false; status.value = "all"; metaPreview.value = false; });
  });
  scope.effect(() => { if (entryKey.value) lastEntry.current = entryKey.value; });
  // Content opened without a type starts with what the current page is made of.
  scope.effect(() => {
    const at = index.value;
    if (!at || route.value.mode !== "content" || route.value.type !== undefined) return;
    const own = at.groups(page.value?.pathname ?? "").find((group) => group.kind !== "page-text" && !group.shared);
    const next = (own && at.type(own.type)) ?? types.value[0];
    if (next) go(contentHref(next, next.single ? next.entries[0] : null), true);
  });
  // The rules open with one that fills the current page, and the preview turns to what the open one fills.
  let filled: string | undefined;
  scope.effect(() => {
    if (mode.value !== "rules") { filled = undefined; return; }
    const here = page.value?.pathname;
    const fills = (candidate: ContentRule) => candidate.places.find((shown) => shown.pathname === here);
    if (route.value.rule === undefined) {
      const first = rules.value.find(fills) ?? rules.value[0];
      if (first) go(ruleHref(first.key), true);
      return;
    }
    const open = rule.value;
    if (!open || open.key === filled) return;
    filled = open.key;
    const shown = fills(open) ?? open.places[0];
    if (shown) turnTo(shown.nodeId, shown.pathname);
  });
  // A link, a reload or Back names a field; turning the preview to another place leaves it alone.
  let named: string | null = null;
  scope.effect(() => {
    const { entry, fieldId: field, valuePath } = route.value;
    const next = entry !== undefined && field !== undefined ? JSON.stringify([entry, field, valuePath]) : null;
    if (next === named) return;
    named = next;
    batch(() => {
      fieldId.value = field ?? null;
      focus.value = entry !== undefined && field !== undefined ? { entry, fieldId: field, ...(valuePath ? { valuePath } : {}) } : null;
    });
  });

  const pageAt = (at: SiteIndex, pathname: string) => at.page(pathname) ?? page.value;
  const hrefForPage = (pathname: string, target: PageTarget = {}) => {
    const at = index.value;
    const found = at && pageAt(at, pathname);
    if (!at || !found) return "/sitemapper";
    // Metadata stays open from page to page, as long as the next page has any.
    const view = target.view ?? (route.value.view === "metadata" && found.metadata && !target.entry ? "metadata" as const : undefined);
    return pageHref(mode.value === "compositions" && target.view === undefined ? "compositions" : "sitemap", at, found, { ...target, ...(view ? { view } : {}) });
  };
  // A link can outlive what it names: say so, and go on with what is open instead.
  let followed: string | undefined;
  scope.effect(() => {
    const at = index.value;
    const project = site.working.value;
    const link = location.value;
    const shown = page.value;
    const opened = rule.value;
    const named = readStudioRoute(link);
    if (!at || !project || !named) return;
    const arrived = link !== followed;
    followed = link;
    const { entry, view, compositionId } = named;
    const kept = shown?.entry !== undefined && shown.entry === entry;
    const gone = named.type !== undefined && !at.type(named.type) ? "This content type does not exist any more."
      : named.rule !== undefined && !opened ? "This content rule does not exist any more."
      : (named.pageId ?? named.visitorUrl ?? compositionId) !== undefined && !kept && !routePage(named, at, project) ? compositionId === undefined ? "This page does not exist any more." : "No page uses this composition any more."
      : null;
    if (gone === null) return;
    if (arrived) frame.notify(gone);
    go(named.mode === "content" ? "/content" : named.mode === "rules" ? "/mapping"
      : hrefForPage(shown?.pathname ?? "/", named.mode === "sitemap" ? { view, ...(entry !== undefined && at.entry(entry) ? { entry } : {}) } : {}), true);
  });
  const openPage = (pathname: string, target: PageTarget = {}) => batch(() => {
    if (!index.value?.page(pathname)) return;
    frame.drawer.value = false;
    place.value = null;
    lastPath.value = pathname;
    go(hrefForPage(pathname, target));
  });
  const placeOf = (key: string, wanted?: Pick<Placement, "pathname" | "label">): Placement | undefined =>
    (wanted && index.value?.entry(key)?.placements.find((candidate) => candidate.pathname === wanted.pathname && candidate.label === wanted.label))
      ?? index.value?.mainPlacement(key, page.value?.pathname);
  const hrefForEntry = (key: string, options: OpenEntryOptions = {}) => {
    const at = index.value;
    const info = at?.entry(key);
    const typed = info && at!.type(info.type);
    if (mode.value === "content" && typed) return contentHref(typed, key, options.fieldId);
    const shown = placeOf(key, options.place);
    const here = page.value;
    // An Entry no page shows has no page to stay on; its type lists it.
    if (typed && !shown && !frame.full.value && !(here && at!.groups(here.pathname).some((group) => group.entries.includes(key)))) return contentHref(typed, key, options.fieldId);
    const target = at && ((shown && at.page(shown.pathname)) ?? here);
    return at && target ? pageHref("sitemap", at, target, { entry: key, fieldId: options.fieldId }) : typed ? contentHref(typed, key, options.fieldId) : "/content";
  };
  const show = (key: string, shown: Pick<Placement, "pathname" | "label"> | undefined) => {
    place.value = shown ? { entry: key, pathname: shown.pathname, label: shown.label } : null;
    if (shown) lastPath.value = shown.pathname;
  };
  const openEntry = (key: string, options: OpenEntryOptions = {}) => batch(() => {
    const at = index.value, project = site.working.value;
    const described = options.fieldId !== undefined && at && project && metadataOnlyFields(project, at, key).includes(options.fieldId) ? describedPage(at, key) : undefined;
    if (described) {
      openPage(described.pathname, { view: "metadata" });
      focus.value = { entry: key, fieldId: options.fieldId! };
      return;
    }
    const href = hrefForEntry(key, options);
    const typed = index.value?.entry(key)?.type;
    show(key, placeOf(key, options.place));
    version.value = "draft";
    inspect.value = true;
    // Closing the editor comes back to this row, so its list has to reach it.
    const beside = index.value?.groups(page.value?.pathname ?? "").find((group) => group.type === typed && group.entries.includes(key));
    if (typed !== undefined && beside) unfold(typed, beside.entries.indexOf(key) + 1);
    frame.drawer.value = false;
    go(href);
    fieldId.value = options.fieldId ?? null;
    focus.value = options.fieldId === undefined ? null : { entry: key, fieldId: options.fieldId };
  });
  const unfold = (key: string, count: number) => { rows.value = new Map(rows.value).set(key, Math.max(count, rows.value.get(key) ?? 0)); };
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
  const turnToPlace = (key: string, target: Pick<Placement, "pathname" | "label">) => batch(() => {
    show(key, target);
    const next = index.value?.page(target.pathname);
    if (mode.value !== "content" && next) go(pageHref("sitemap", index.value!, next, { entry: entryKey.value, fieldId: route.value.fieldId }), true);
  });
  // The chosen place goes where the open Entry goes: to another group, page or address.
  scope.effect(() => {
    const at = index.value;
    const key = entryKey.value;
    const info = key === null ? undefined : at?.entry(key);
    if (!at || !info) return;
    const chosen = place.value?.entry === info.key ? place.value : null;
    const { placements } = info;
    if (chosen && placements.some((candidate) => candidate.pathname === chosen.pathname && candidate.label === chosen.label)) return;
    const wanted = chosen?.pathname ?? page.value?.pathname;
    const near = at.mainPlacement(info.key, wanted);
    if (near && near.pathname === wanted) { show(info.key, near); return; }
    // Its own page stays open until its address works again.
    if (page.value?.entry === info.key && page.value.problem !== undefined) return;
    // A new address moves the Entry's own page away from under it.
    const own = chosen && !at.page(chosen.pathname) ? at.pages.find((candidate) => candidate.entry === info.key)?.pathname : undefined;
    const next = at.mainPlacement(info.key, own);
    if (!chosen && mode.value !== "content") return;
    if (next) turnToPlace(info.key, next); else place.value = null;
  });
  const dialog = signal<StudioDialog | null>(null);
  const closeEntry = () => batch(() => {
    const at = page.value;
    fieldId.value = null;
    focus.value = null;
    version.value = "draft";
    if (mode.value === "content") { if (type.value) go(contentHref(type.value)); return; }
    place.value = null;
    if (at) go(hrefForPage(at.pathname));
  });
  const setFull = (full: boolean) => batch(() => {
    // The map has no page beside it to come back to.
    if (full && route.value.view === "map" && page.value) go(hrefForPage(page.value.pathname, { view: "content" }), true);
    frame.full.value = full;
    frame.drawer.value = false;
    if (!full && entryKey.value !== null) version.value = "draft";
    if (!full || version.value === "draft") inspect.value = true;
  });
  const map = createMapState(scope, { index, project: site.working, page, filter: railFilter, minimap: storedFlag(scope, "zudo-composer:show-small-map", true) });
  // A branch shown alone starts with its pages in the tree.
  let alone: string | undefined;
  scope.effect(() => {
    const path = map.branch.value?.pathname;
    const open = openBranches.value;
    if (path === alone) return;
    alone = path;
    if (path !== undefined && !open.has(path)) openBranches.value = new Set(open).add(path);
  });
  return {
    site, frame, hostedDemo, publishing, presentation, route, mode, page, type, rules, rule, entryKey, fieldId, focus, place, spot, dialog, closeEntry, map,
    actions: createEntryActions({ site, frame, publishing, version, inspect, query, status, dialog, entryKey, closeEntry }, store),
    view: computed(() => (route.value.view === "metadata" && !page.value?.metadata ? "content" : route.value.view)),
    hovered: signal<string | null>(null),
    version, inspect, metaPreview,
    device: signal<PreviewDevice>("desktop"),
    marks: signal(false),
    order, types, railFilter, typeKind, typesOf, openBranches, rows, query, searching, status, listed, scrolled, lastEntry,
    showIds: storedFlag(scope, "zudo-composer:show-entry-ids"),
    draftCount: computed(() => types.value.reduce((sum, candidate) => sum + candidate.drafts, 0)),
    go, hrefForPage, hrefForEntry, openPage, openType, openEntry,
    openRule(key) { batch(() => { frame.drawer.value = false; go(ruleHref(key)); }); },
    setView(view) {
      const at = page.value;
      batch(() => {
        frame.drawer.value = false;
        version.value = "draft";
        metaPreview.value = false;
        if (at) go(hrefForPage(at.pathname, { view }), true);
      });
    },
    setFull,
    addBlocked(of) {
      if (of.single) return `${of.name} holds one entry.`;
      const limit = presentation.createLimits[of.modelId];
      if (limit === undefined) return `New ${of.name} entries are added in source code.`;
      return of.entries.length >= limit ? `${of.name} holds the most entries this project shows (${limit}).` : null;
    },
    addEntry(of, onPage = false) {
      batch(() => {
        const at = index.value;
        const shownAt = page.value;
        const shown = at && shownAt ? at.groups(shownAt.pathname).find((group) => group.type === of.key)?.entries[0] : undefined;
        const ref = site.drafts.create(of.providerId, of.modelId, newEntryValues(of, of.entries.flatMap((key) => at?.entry(key)?.record ?? []), shown === undefined ? undefined : at?.entry(shown)?.record,
          onPage && at && shownAt ? at.lists(shownAt.pathname).flatMap((list) => (list.type === of.key ? [list.query] : [])) : []));
        const key = keyOf(ref);
        place.value = null;
        query.value = "";
        status.value = "all";
        version.value = "draft";
        inspect.value = true;
        unfold(of.key, Number.POSITIVE_INFINITY);
        go(mode.value === "content" || !at || !shownAt ? contentHref(of, key) : pageHref("sitemap", at, shownAt, { entry: key }));
      });
    },
    turnToPlace,
    locate(key, target) {
      batch(() => {
        turnToPlace(key, target);
        if (frame.singlePane.value) setFull(true);
      });
    },
    pointOut(nodeId, pathname = page.value?.pathname, file) {
      if (pathname === undefined) return;
      batch(() => {
        turnTo(nodeId, pathname, file);
        if (frame.singlePane.value) setFull(true);
      });
    },
  };
}

/** A yes/no kept in this browser once it differs from what it starts as. */
function storedFlag(scope: Scope, key: string, first = false): Signal<boolean> {
  const flag = signal((() => { try { const kept = window.localStorage.getItem(key); return kept === null ? first : kept === "1"; } catch { return first; } })());
  scope.effect(() => {
    const next = flag.value;
    try { if (next === first) window.localStorage.removeItem(key); else window.localStorage.setItem(key, next ? "1" : "0"); } catch { /* It lasts as long as the tab. */ }
  });
  return flag;
}
