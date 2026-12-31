import { signal, type ReadonlySignal, type Scope, type Signal } from "@takazudo/zfb/zudo-react";
import { defaultEditorLabels, type EditorLabels } from "../editor-locale";

/** At this width and below the rail opens over the page instead of beside it. */
export const DRAWER_QUERY = "(max-width: 1049px)";
/** At this width and below the preview has no pane of its own; it opens full screen. */
export const SINGLE_PANE_QUERY = "(max-width: 859px)";

const TOAST_MS = 2600;

/**
 * The frame's own view state. One instance lives as long as the App, so the
 * rail, the split and the preview size survive a change of destination.
 */
export interface FrameState {
  readonly labels: EditorLabels;
  /** The rail is folded away on a wide window. */
  readonly collapsed: Signal<boolean>;
  /** The rail is open over the page on a narrow window. */
  readonly drawer: Signal<boolean>;
  /** The preview fills the window. */
  readonly full: Signal<boolean>;
  /** Width of the list pane as a CSS length; empty keeps the default share. */
  readonly listWidth: Signal<string>;
  /** Address of the page the author looked at last; a destination without pages leaves it as it was. */
  readonly page: Signal<string | null>;
  readonly narrow: ReadonlySignal<boolean>;
  readonly singlePane: ReadonlySignal<boolean>;
  /** The last short message about a finished action. */
  readonly toast: ReadonlySignal<string>;
  /** Whether the author has done anything since the document opened. Until then nothing may take the focus. */
  readonly used: { readonly current: boolean };
  openRail(): void;
  closeRail(): void;
  notify(message: string): void;
}

function mediaSignal(scope: Scope, query: string, changed: (matches: boolean) => void = () => {}): ReadonlySignal<boolean> {
  const list = typeof window === "undefined" ? undefined : window.matchMedia?.(query);
  const matches = signal(list?.matches ?? false);
  scope.onActivate(() => {
    if (!list) return undefined;
    const update = () => { matches.value = list.matches; changed(list.matches); };
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  });
  return matches;
}

export function createFrameState(scope: Scope, labels: EditorLabels = defaultEditorLabels): FrameState {
  const collapsed = signal(false);
  const drawer = signal(false);
  const full = signal(false);
  const listWidth = signal("");
  const page = signal<string | null>(null);
  const toast = signal("");
  const narrow = mediaSignal(scope, DRAWER_QUERY, (matches) => { if (!matches) drawer.value = false; });
  const singlePane = mediaSignal(scope, SINGLE_PANE_QUERY);
  const used = { current: false };
  scope.onActivate(() => {
    const actions = ["pointerdown", "keydown", "click"];
    const stop = () => { for (const type of actions) window.removeEventListener(type, note, true); };
    const note = () => { used.current = true; stop(); };
    for (const type of actions) window.addEventListener(type, note, true);
    return stop;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  scope.onCleanup(() => clearTimeout(timer));
  return {
    labels, collapsed, drawer, full, listWidth, page, narrow, singlePane, toast, used,
    openRail() {
      if (narrow.value) drawer.value = true;
      else collapsed.value = false;
    },
    closeRail() {
      if (narrow.value) drawer.value = false;
      else collapsed.value = true;
    },
    notify(message) {
      clearTimeout(timer);
      toast.value = message;
      timer = setTimeout(() => { toast.value = ""; }, TOAST_MS);
    },
  };
}
