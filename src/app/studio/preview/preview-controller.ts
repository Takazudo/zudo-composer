// The page on screen as something to edit: outlines around what an Entry
// draws, a label under the pointer, a click that opens the right field, and
// scrolling to whatever is being edited. It works on any same-origin document
// that carries target marks, whoever rendered it.

import { computed, signal, type ReadonlySignal, type Scope } from "@takazudo/zfb/zudo-react";
import { composing } from "../../../components/composing";
import { memo } from "../../../components/reactive";
import { deliveryRoutePathname } from "../../../features/delivery/routing";
import { entryKey } from "../entry-refs";
import type { StudioState } from "../studio-state";
import { TARGET_ATTRIBUTE, areasAround, fieldUnder, readPageAreas, type PageArea } from "./page-areas";
import { FRAME_CSS } from "./frame-css";
import type { PreviewFit, PreviewPage } from "./preview-page";
import { createRevealer, isShown, menuButton, seenAs, shownFirst } from "./reveal";

type Mark = "data-zc-edit" | "data-zc-same" | "data-zc-focus" | "data-zc-hover" | "data-zc-field";

/** Below this scale a thin outline would disappear. */
const SMALL_SCALE = .75;
/** How long a component stays outlined after something pointed at it. */
const SPOT_MS = 2400;

export interface PreviewElements {
  readonly stage: () => HTMLElement | null;
  readonly sheet: () => HTMLElement | null;
  readonly tag: () => HTMLElement | null;
}

export interface PreviewControlOptions extends PreviewElements {
  readonly studio: StudioState;
  readonly shown: ReadonlySignal<PreviewPage | null>;
  readonly fit: ReadonlySignal<PreviewFit>;
  /** Told which side of the window the clicked element is on, before its editor opens over the page. */
  readonly onPick?: (centre: number) => void;
  /** How much of the frame's lower part something covers, in page pixels. */
  readonly covered?: () => number;
}

export interface PreviewControls {
  /** Scrolls to the place chosen last. */
  readonly jump: () => void;
}

/** Height of what stays at the top of the page while it scrolls. */
function stickyHeight(page: Document): { height: number; element: Element | null } {
  for (const element of page.querySelectorAll("header, [role='banner'], nav")) {
    const { position } = page.defaultView!.getComputedStyle(element);
    if (position !== "sticky" && position !== "fixed") continue;
    const box = element.getBoundingClientRect();
    if (box.height && box.height < page.defaultView!.innerHeight / 2 && box.top < 2) return { height: box.height, element };
  }
  return { height: 0, element: null };
}

/** Whether an element stays where it is while the page scrolls. */
function staysPut(element: Element): boolean {
  const view = element.ownerDocument.defaultView!;
  for (let around: Element | null = element; around; around = around.parentElement) if (view.getComputedStyle(around).position === "fixed") return true;
  return stickyHeight(element.ownerDocument).element?.contains(element) === true;
}

const pathAt = (address: string) => { try { return decodeURIComponent(new URL(address, window.location.origin).pathname); } catch { return ""; } };

/** What shows or links to a file inside `within`, or on the whole page when that names nothing. */
function elementsNaming(page: Document, file: string, within: readonly Element[]): readonly Element[] {
  const path = pathAt(file);
  const names = (element: Element) => [
    ...["src", "href", "poster"].map((name) => element.getAttribute(name) ?? ""),
    ...(element.getAttribute("srcset") ?? "").split(",").map((candidate) => candidate.trim().split(/\s/)[0]!),
    ...Array.from((element.getAttribute("style") ?? "").matchAll(/url\(\s*["']?([^"')]+)/g), ([, address]) => address!),
  ].some((address) => address !== "" && pathAt(address) === path);
  const roots = within.length ? within : [page.body];
  const found = roots.flatMap((root) => [root, ...root.querySelectorAll("[src], [href], [poster], [srcset], [style]")]).filter(names);
  // A source of a picture has no box of its own.
  return [...new Set(found.map((element) => element.closest("picture")?.querySelector("img") ?? element))];
}

/** What lies under the pointer, by the boxes the elements really have: a link can take the clicks of a whole card without covering its words. */
function underPointer({ clientX: x, clientY: y }: MouseEvent, page: Document): readonly Element[] {
  return page.elementsFromPoint(x, y).filter((element) => [...element.getClientRects()].some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom));
}

export function controlPreview(scope: Scope, { studio, shown, fit, stage, sheet, tag, onPick, covered = () => 0 }: PreviewControlOptions): PreviewControls {
  const editing = computed(() => studio.inspect.value && studio.version.value === "draft");
  /** Counts how often the page's own scripts drew something anew, such as a menu that only exists while it is open. */
  const redrawn = signal(0);
  const drawn = computed(() => {
    void redrawn.value;
    const page = shown.value;
    return page && { page, areas: readPageAreas(page.document, page.index, page.pathname) };
  });
  const revealer = createRevealer(scope);
  const pointed = signal<PageArea | null>(null);

  /** The area to look at: the open Entry's, else the one a list chose. */
  const chosen = computed((): { area: PageArea; field: Element | null; browsing: boolean } | null => {
    const at = drawn.value;
    const place = studio.place.value;
    const key = studio.entryKey.value ?? place?.entry;
    if (!at || key === undefined) return null;
    const own = at.areas.areas.filter((area) => area.entry === key);
    const named = place?.entry === key ? own.filter((area) => area.placement.label === place.label) : [];
    const fieldId = studio.entryKey.value === null ? null : studio.fieldId.value;
    const area = [...named, ...own].find((candidate) => fieldId !== null && candidate.area.fields.some((field) => field.fieldId === fieldId)) ?? named[0] ?? own[0];
    return area ? { area, field: fieldId === null ? null : at.areas.field(area, fieldId), browsing: studio.entryKey.value === null } : null;
  });

  // --- Marks ----------------------------------------------------------------
  let painted = new Map<Element, ReadonlySet<Mark>>();
  let paintedIn: Document | null = null;
  scope.effect(() => {
    const at = drawn.value;
    const edit = editing.value;
    const focus = chosen.value;
    const key = studio.entryKey.value;
    const under = pointed.value;
    if (!at) return;
    const root = at.page.document.documentElement;
    root.toggleAttribute("data-zc-marks", edit && studio.marks.value);
    root.toggleAttribute("data-zc-small", fit.value.scale < SMALL_SCALE);
    if (paintedIn !== at.page.document) { painted = new Map(); paintedIn = at.page.document; }
    const wanted = new Map<Element, Set<Mark>>();
    const add = (element: Element, mark: Mark) => wanted.set(element, (wanted.get(element) ?? new Set()).add(mark));
    if (edit) {
      for (const area of at.areas.areas) for (const element of area.elements.map(seenAs)) {
        add(element, "data-zc-edit");
        if (key !== null && area.entry === key) add(element, area === focus?.area ? "data-zc-focus" : "data-zc-same");
        if (area === under) add(element, "data-zc-hover");
      }
      if (focus?.field) add(seenAs(focus.field), "data-zc-field");
    }
    for (const [element, marks] of painted) for (const mark of marks) if (!wanted.get(element)?.has(mark)) element.removeAttribute(mark);
    for (const [element, marks] of wanted) for (const mark of marks) if (!element.hasAttribute(mark)) element.setAttribute(mark, "");
    painted = wanted;
  });

  // A list row points at its Entry's place, as long as nothing is being edited.
  scope.effect(() => {
    const key = studio.hovered.value;
    const at = drawn.value;
    pointed.value = key !== null && studio.entryKey.value === null ? at?.areas.areas.find((area) => area.entry === key) ?? null : null;
  });

  // --- The label under the pointer ------------------------------------------
  const placeTag = () => {
    const label = tag();
    const area = pointed.value;
    const at = drawn.value;
    const element = shownFirst(area?.elements ?? []);
    if (!label) return;
    const box = editing.value && element ? seenAs(element).getBoundingClientRect() : undefined;
    const view = at?.page.document.defaultView;
    const visible = box !== undefined && view != null && box.width > 0 && box.bottom >= 0 && box.top <= view.innerHeight;
    label.hidden = !visible;
    if (!visible) return;
    const { scale } = fit.value;
    label.querySelector("[data-name]")!.textContent = at!.page.index.entry(area!.entry)?.title ?? "";
    label.querySelector("[data-place]")!.textContent = area!.placement.label;
    const outer = stage()!.getBoundingClientRect();
    const inner = sheet()!.getBoundingClientRect();
    const left = Math.min(box.left * scale + inner.left - outer.left - 2, outer.width - label.offsetWidth - 4);
    const top = box.top * scale > 32 ? box.top * scale - 29 : box.bottom * scale + 4;
    label.style.left = `${Math.max(4, left)}px`;
    label.style.top = `${Math.max(3, Math.min(top, outer.height - 30))}px`;
  };
  scope.effect(() => { void pointed.value; void fit.value; void editing.value; placeTag(); });

  // --- Scrolling --------------------------------------------------------------
  const jump = () => {
    const at = drawn.value;
    const target = chosen.value;
    if (!at) return;
    const view = at.page.document.defaultView!;
    if (!target) {
      // An Entry that only describes the page shows in what the browser and search results say, beside its top.
      const texts = at.page.index.page(at.page.pathname)?.texts;
      if (texts && entryKey(texts) === (studio.entryKey.value ?? studio.place.value?.entry)) view.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    const [first] = target.area.elements;
    if (first instanceof view.HTMLDetailsElement && !target.browsing) first.open = true;
    revealer.bring(() => chosen.value?.area.elements ?? [], (element) => {
      const { field, browsing } = chosen.value!;
      const shownAs = seenAs(element);
      const section = browsing ? shownAs.closest("section, footer, aside") : null;
      const wanted = field && isShown(field) ? seenAs(field) : section?.getBoundingClientRect().height ? section : shownAs;
      if (!isShown(wanted) || staysPut(wanted)) return;
      const { height: header } = stickyHeight(element.ownerDocument);
      const box = wanted.getBoundingClientRect();
      const room = view.innerHeight - covered();
      const offset = browsing ? Math.max(header + 42, Math.min(room * .26, (room - box.height) * .45)) : Math.max(header + 24, (room - box.height) / 2);
      view.scrollTo({ top: Math.max(0, view.scrollY + box.top - offset), behavior: "instant" });
    });
  };
  const outOfSight = () => {
    const target = chosen.value;
    const element = target && shownFirst([...target.field ? [target.field] : [], ...target.area.elements]);
    const view = element?.ownerDocument.defaultView;
    if (!element || !view) return false;
    const box = seenAs(element).getBoundingClientRect();
    return box.bottom < 0 || box.top > view.innerHeight - covered();
  };
  const asked = memo(() => [studio.place.value, studio.entryKey.value, studio.fieldId.value, fit.value.target, studio.frame.full.value, studio.version.value, shown.value?.document, shown.value?.pathname]);
  let done: (typeof asked)["value"] | null = null;
  scope.effect(() => {
    const at = drawn.value;
    const request = asked.value;
    const target = chosen.value;
    // A page or version still on its way is worth waiting for.
    if (!at || at.page.pathname !== studio.page.value?.pathname || at.page.version !== studio.version.value) return;
    if (request === done) {
      if (target && !target.browsing && outOfSight()) jump();
      return;
    }
    const closed = done !== null && done[1] !== null && request[1] === null && done[7] === request[7];
    done = request;
    if (!closed) jump();
  });

  let spotted: readonly Element[] = [];
  let spotTimer = 0;
  const unspot = () => {
    window.clearTimeout(spotTimer);
    for (const element of spotted) element.removeAttribute("data-zc-spot");
    spotted = [];
  };
  scope.onCleanup(unspot);
  scope.effect(() => {
    const request = studio.spot.value;
    const at = drawn.value;
    // The stage has no size until its pane shows.
    if (!request || !at || at.page.pathname !== request.pathname || !fit.value.height) return;
    studio.spot.value = null;
    unspot();
    const { nodeId, file } = request;
    const find = () => {
      const component = nodeId === undefined ? [] : drawn.value!.areas.elements(nodeId);
      const naming = file === undefined ? [] : elementsNaming(at.page.document, file, component);
      return naming.length ? naming : component;
    };
    const view = at.page.document.defaultView!;
    if (!find().length) {
      if (nodeId === undefined) view.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    revealer.bring(find, (element) => {
      spotted = [...new Set(find().map(seenAs))];
      for (const candidate of spotted) candidate.setAttribute("data-zc-spot", "");
      spotTimer = window.setTimeout(unspot, SPOT_MS);
      if (!isShown(element) || staysPut(element)) return;
      const box = seenAs(element).getBoundingClientRect();
      const { height: header } = stickyHeight(at.page.document);
      view.scrollTo({ top: Math.max(0, view.scrollY + box.top - Math.max(header + 24, (view.innerHeight - box.height) / 2)), behavior: "instant" });
    });
  });

  // --- Pointer, links and keys inside the page --------------------------------
  /** What a click here edits. A button that opens or closes a part of the page keeps doing that, unless its own words are Content. */
  const editedBy = (target: Element, under: readonly Element[] = [target]) => {
    const at = drawn.value;
    const hit = at && editing.value ? fieldUnder(at.areas, areasAround(at.areas, target), under) : null;
    const button = hit && menuButton(target);
    return button && !(hit.fieldId !== undefined && button.contains(at!.areas.own(hit.area, hit.fieldId))) ? null : hit;
  };
  const press = (event: MouseEvent, page: PreviewPage) => {
    const view = page.document.defaultView!;
    if (!(event.target instanceof view.Element)) return;
    const { target } = event;
    const anchor = target.closest("a");
    if (revealer.pressing()) { if (anchor) event.preventDefault(); return; }
    const at = drawn.value;
    // Enter on a link counts as a click too, but has no place on the page.
    const under = event.type === "click" && event.detail === 0 ? undefined : underPointer(event, page.document);
    const hit = !event.altKey && event.button === 0 && !target.closest("select:enabled") ? editedBy(target, under) : null;
    if (hit) {
      event.preventDefault();
      event.stopPropagation();
      pointed.value = null;
      const box = (hit.fieldId && at!.areas.field(hit.area, hit.fieldId) || hit.area.elements[0]!).getBoundingClientRect();
      onPick?.(sheet()!.getBoundingClientRect().left + (box.left + box.width / 2) * fit.value.scale);
      studio.openEntry(hit.area.entry, { place: hit.area.placement, ...(hit.fieldId === undefined ? {} : { fieldId: hit.fieldId }) });
      return;
    }
    if (!anchor) return;
    event.preventDefault();
    if (anchor === menuButton(target)) return;
    const href = anchor.getAttribute("href") ?? "";
    if (!href) return;
    const url = new URL(href, view.location.href);
    if (href.startsWith("#")) scrollToHash(page.document, href);
    else if (url.origin !== view.location.origin) studio.frame.notify("External links are disabled in this preview.");
    else follow(url);
  };
  let pendingHash = "";
  const follow = (url: URL) => {
    const pathname = deliveryRoutePathname(url.pathname, "/website-preview") ?? url.pathname;
    const { index } = studio.site;
    const known = [pathname, pathname.endsWith("/") ? pathname.slice(0, -1) : `${pathname}/`].find((path) => index.value?.page(path));
    if (!known) { studio.frame.notify("This link is outside the preview."); return; }
    pendingHash = url.hash;
    if (known === shown.value?.pathname) { if (url.hash) scrollToHash(shown.value.document, url.hash); } else studio.openPage(known);
  };
  const scrollToHash = (page: Document, hash: string) => {
    const view = page.defaultView!;
    if (hash === "#" || hash === "#top") { view.scrollTo({ top: 0, behavior: "instant" }); return; }
    const element = page.getElementById(decodeURIComponent(hash.slice(1)));
    if (element) view.scrollTo({ top: Math.max(0, view.scrollY + element.getBoundingClientRect().top - stickyHeight(page).height - 16), behavior: "instant" });
  };
  scope.effect(() => {
    const page = shown.value;
    if (!pendingHash || !page || page.pathname !== studio.page.value?.pathname) return;
    const hash = pendingHash;
    pendingHash = "";
    scrollToHash(page.document, hash);
  });
  const forwardKey = (event: KeyboardEvent, page: PreviewPage) => {
    const view = page.document.defaultView!;
    const typing = event.target instanceof view.Element && event.target.matches("input, textarea, select, [contenteditable]");
    if (composing(event) || (typing && event.key !== "Escape" && !event.metaKey && !event.ctrlKey)) return;
    const { key, code, metaKey, ctrlKey, altKey, shiftKey } = event;
    const copy = new KeyboardEvent("keydown", { key, code, metaKey, ctrlKey, altKey, shiftKey, bubbles: true, cancelable: true });
    sheet()?.dispatchEvent(copy);
    if (copy.defaultPrevented) event.preventDefault();
  };
  const document = memo(() => shown.value?.document ?? null, Object.is);
  scope.effect(() => {
    const page = document.value;
    const view = page?.defaultView;
    if (!page || !view) return;
    const now = () => shown.value!;
    const style = page.createElement("style");
    style.dataset.zcPreview = "";
    style.textContent = FRAME_CSS;
    page.head.append(style);
    const listeners = new view.AbortController();
    const { signal } = listeners;
    const capture = { signal, capture: true };
    let over: readonly (EventTarget | null)[] = [];
    const unpoint = () => { over = []; pointed.value = null; };
    page.addEventListener("mousemove", (event) => {
      const { target } = event;
      const under = underPointer(event, page);
      if (over.length === under.length + 1 && [target, ...under].every((element, at) => element === over[at])) return;
      over = [target, ...under];
      const at = drawn.value;
      const picked = target instanceof view.HTMLSelectElement ? target.selectedOptions[0] : undefined;
      const here = at && editing.value && target instanceof view.Element ? areasAround(at.areas, picked ?? target) : [];
      const opens = here.length > 0 && menuButton(target as Element) !== null && editedBy(target as Element, under) === null;
      const area = opens ? null : (here.length > 1 ? fieldUnder(at!.areas, here, under)?.area : here[0]) ?? null;
      if (area !== pointed.value) pointed.value = area;
    }, { signal, passive: true });
    page.documentElement.addEventListener("mouseleave", unpoint, { signal });
    page.addEventListener("scroll", unpoint, { signal, capture: true, passive: true });
    page.addEventListener("click", (event) => press(event, now()), capture);
    page.addEventListener("pointerup", (event) => {
      // The browser sends no click for a control that is switched off, such as “Sold out”.
      if (event.target instanceof view.Element && event.target.closest("button, input, select, textarea")?.matches(":disabled")) press(event, now());
    }, capture);
    page.addEventListener("change", (event) => {
      const at = drawn.value;
      if (!at || !editing.value || !(event.target instanceof view.HTMLSelectElement)) return;
      const option = event.target.selectedOptions[0];
      const hit = option && at.areas.at(option)[0];
      if (hit) studio.openEntry(hit.entry, { place: hit.placement });
    }, capture);
    page.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      studio.frame.notify("Forms are disabled in this preview.");
    }, capture);
    page.addEventListener("keydown", (event) => forwardKey(event, now()), { signal });
    const marked = `[${TARGET_ATTRIBUTE}]`;
    const drawnAnew = new view.MutationObserver((changes) => {
      const nodes = changes.flatMap(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes]);
      if (changes.some(({ type }) => type === "attributes") || nodes.some((node) => node instanceof view.Element && (node.matches(marked) || node.querySelector(marked)))) redrawn.value += 1;
    });
    drawnAnew.observe(page.documentElement, { childList: true, subtree: true, attributeFilter: [TARGET_ATTRIBUTE] });
    void page.fonts?.ready.then(() => { if (!signal.aborted) jump(); });
    return () => { listeners.abort(); drawnAnew.disconnect(); style.remove(); pointed.value = null; };
  });
  return { jump };
}
