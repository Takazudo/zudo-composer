import { computed, getScope, signal, type Child, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import type { SiteProject } from "../../../site-project/model/types";
import { visitorPath } from "../../../site-project/page-head";
import { entryChanges, type HostPageSource } from "./host-pages";
import { loadPageFrame, type LoadedPage } from "./page-frame";
import type { PreviewFrameProps, PreviewPage } from "./preview-page";

/** A page that arrives sooner than this replaces the last one without a sign of waiting. */
const DIM_MS = 150;
const LOADING_MS = 800;
/** How often a page may take the frame somewhere else before it is left alone. */
const MAX_STRAYS = 2;

interface WantedPage extends Omit<PreviewPage, "document"> {
  readonly project: SiteProject;
  /** Edits this renderer leaves out. */
  readonly behind: boolean;
}

interface DrawnPage extends LoadedPage {
  readonly page: Document;
  readonly want: WantedPage;
  readonly asOf: number;
}

export interface HostPageFrameProps extends Omit<PreviewFrameProps, "integration"> {
  readonly source: HostPageSource;
  /** What keeps the page from showing the latest edits. */
  readonly trouble: Signal<string | null>;
}

const samePage = (a: WantedPage, b: WantedPage) => a.pathname === b.pathname && a.version === b.version;
const differ = (from: SiteProject, to: SiteProject) => {
  if (from === to) return false;
  const { entries, without } = entryChanges(from, to);
  return entries.length + without.length > 0;
};
const codeOf = (cause: unknown) => cause instanceof Error && "code" in cause ? cause.code : undefined;

/** Shows the open page as the site itself draws it, and brings it along with every edit. */
export function HostPageFrame({ studio, source, shown, trouble }: HostPageFrameProps): Child {
  const scope = getScope();
  const { site, frame: { singlePane, full } } = studio;
  const holder: Ref<HTMLDivElement> = { current: null };
  /** Counts what may have changed the site from outside this editor. */
  const changes = signal(0);
  const overlays = signal(true);
  const wanted = computed((): WantedPage | null => {
    const version = studio.version.value;
    const index = version === "original" ? site.original.value : site.index.value;
    const project = version === "original" ? site.published.value ?? site.saved.value : site.shown.value;
    const saved = site.saved.value;
    const page = studio.page.value;
    if (!index || !project || !saved || !page || !index.route(page.pathname) || (singlePane.value && !full.value)) return null;
    const reads = overlays.value ? project : saved;
    return { version, index, pathname: page.pathname, project: reads, behind: differ(reads, project) };
  });

  let drawn: DrawnPage | null = null;
  let reading: { readonly want: WantedPage; readonly abort: AbortController } | null = null;
  let refused: { readonly want: WantedPage; readonly asOf: number } | null = null;
  let strays = 0;
  let timers: ReturnType<typeof setTimeout>[] = [];

  const settled = (last: { readonly want: WantedPage; readonly asOf: number } | null, want: WantedPage, asOf: number) =>
    last !== null && last.asOf === asOf && samePage(last.want, want) && !differ(last.want.project, want.project);

  const stopWaiting = () => {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    holder.current?.classList.remove("cms-sheet__pages--turning");
  };
  const startWaiting = () => {
    stopWaiting();
    timers = [
      setTimeout(() => holder.current?.classList.add("cms-sheet__pages--turning"), DIM_MS),
      setTimeout(() => { shown.value = null; }, LOADING_MS),
    ];
  };
  const show = (next: DrawnPage) => {
    const { page, want: { pathname, version, index, behind } } = next;
    drawn = next;
    stopWaiting();
    shown.value = { document: page, pathname, version, index };
    trouble.value = behind ? "This preview shows saved entries only." : null;
  };

  const draw = async (want: WantedPage, asOf: number, markup: string, abort: AbortSignal) => {
    const html = new DOMParser().parseFromString(markup, "text/html");
    const last = drawn;
    const view = last?.want.pathname === want.pathname && last.frame.contentDocument === last.page ? last.page.defaultView : null;
    if (last && view && last.patch(html)) { show({ ...last, want, asOf }); return; }
    const at = view && { left: view.scrollX, top: view.scrollY };
    const loaded = await loadPageFrame(holder.current!, markup, html, visitorPath(want.pathname, studio.presentation.site), abort);
    const { frame } = loaded;
    const page = frame.contentDocument!;
    if (at) page.defaultView!.scrollTo({ ...at, behavior: "instant" });
    frame.addEventListener("load", () => {
      if (frame.contentDocument === page || drawn?.frame !== frame) return;
      strays += 1;
      if (strays > MAX_STRAYS) { trouble.value = "This page keeps leaving the preview."; return; }
      drawn = { ...drawn, asOf: -1 };
      follow();
    });
    frame.classList.remove("cms-sheet__frame--waiting");
    show({ ...loaded, page, want, asOf });
    if (!last) return;
    const focused = document.activeElement === last.frame;
    last.frame.remove();
    if (focused) frame.focus({ preventScroll: true });
  };

  const read = async (want: WantedPage, asOf: number) => {
    const abort = new AbortController();
    const turning = !drawn || !samePage(drawn.want, want);
    reading = { want, abort };
    if (turning) { startWaiting(); trouble.value = null; }
    try {
      const markup = await source.read({ pathname: want.pathname, ...entryChanges(site.saved.value!, want.project) }, abort.signal);
      abort.signal.throwIfAborted();
      if (markup === null) throw new Error("The site has no page at this address.");
      await draw(want, asOf, markup, abort.signal);
    } catch (cause) {
      if (abort.signal.aborted) return;
      if (overlays.value && codeOf(cause) === "unsupported-capability") overlays.value = false;
      else {
        refused = { want, asOf };
        stopWaiting();
        if (turning) shown.value = null;
        trouble.value = cause instanceof Error ? cause.message : "The page could not be drawn.";
      }
    }
    reading = null;
    follow();
  };

  const follow = () => {
    const want = wanted.value;
    const asOf = changes.value;
    if (reading && !(want && samePage(reading.want, want))) { reading.abort.abort(); reading = null; }
    // The answer on its way is still worth showing; the next question follows it.
    if (reading) return;
    if (!want) { stopWaiting(); shown.value = null; return; }
    if (drawn && settled(drawn, want, asOf)) show({ ...drawn, want });
    else if (!settled(refused, want, asOf)) void read(want, asOf);
  };
  const again = () => { changes.value += 1; };
  scope.onActivate(() => source.subscribe?.(again));
  scope.onActivate(() => {
    const reconnected = () => { if (trouble.value !== null) again(); };
    window.addEventListener("online", reconnected);
    return () => window.removeEventListener("online", reconnected);
  });
  scope.effect(follow);
  scope.onCleanup(() => { reading?.abort.abort(); reading = null; stopWaiting(); });
  return <div ref={holder} class="cms-sheet__pages" />;
}
