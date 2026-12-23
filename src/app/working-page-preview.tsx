import { computed, getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { Button } from "../components/ui";

/** Attaches a same-origin `/website-preview` frame to the current tab's working project. */
export type MountWorkingPreviewFrame = (frame: HTMLIFrameElement, url: URL) => void;

/**
 * The selected page as `/website-preview` renders it from this tab's working
 * values, for a source-owned editor that has no saved host renderer to ask.
 * One frame lives for the whole view: capturing the working project for it
 * notifies the provider graph, so the frame is reattached only when the route
 * changes or the author asks, never on every graph refresh.
 */
export function WorkingPagePreview({ route, mount }: { route: ReadonlySignal<string | null>; mount: MountWorkingPreviewFrame }): Child {
  const scope = getScope();
  const frame: Ref<HTMLIFrameElement> = { current: null };
  const error = signal<string | null>(null);
  let shown: string | null = null;
  const attach = (next: string) => {
    if (!frame.current) return;
    shown = next;
    error.value = null;
    try { mount(frame.current, new URL(`/website-preview${next === "/" ? "" : next}`, window.location.origin)); }
    catch (reason) { error.value = reason instanceof Error ? reason.message : "The working preview could not open."; }
  };
  const follow = () => { const next = route.value; if (next !== null && next !== shown) attach(next); };
  scope.effect(follow);
  scope.onActivate(follow);
  return <div class="cms-working-page-preview">
    <p class="cms-working-page-preview__bar"><span>Working values in this tab</span>
      <Button size="sm" on:click={() => { if (shown !== null) attach(shown); }}>Reload preview</Button></p>
    <iframe ref={frame} class="sg-content-host-preview-frame" title={computed(() => `Working preview of ${route.value ?? "the page"}`)} />
    <p role="alert" hidden={computed(() => error.value === null)}>{error}</p>
  </div>;
}
