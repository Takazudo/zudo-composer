import { getScope, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import type { FrameState } from "./frame-state";

const STEP = 20;

/** Mirrors the `clamp()` of `.cms-middle` in `frame.css`. */
function limits(panes: HTMLElement): { min: number; max: number } {
  const wide = window.innerWidth >= 1750;
  const min = wide ? 370 : 346;
  return { min, max: Math.max(min, panes.clientWidth - (wide ? 400 : 345)) };
}

/** The handle between the list pane and the preview. Dragging or the arrow keys resize; a double click resets. */
export function Split({ frame }: { frame: FrameState }): Child {
  const ref: Ref<HTMLDivElement> = { current: null };
  getScope().onActivate(() => {
    const handle = ref.current;
    const panes = handle?.parentElement;
    if (!handle || !panes) return undefined;
    const list = () => handle.previousElementSibling as HTMLElement;
    const publish = () => {
      const { min, max } = limits(panes);
      handle.setAttribute("aria-valuemin", String(min));
      handle.setAttribute("aria-valuemax", String(max));
      handle.setAttribute("aria-valuenow", String(Math.round(list().getBoundingClientRect().width)));
    };
    const resize = (width: number) => {
      const { min, max } = limits(panes);
      frame.listWidth.value = `${Math.round(Math.min(max, Math.max(min, width)))}px`;
      requestAnimationFrame(publish);
    };
    const reset = () => { frame.listWidth.value = ""; requestAnimationFrame(publish); };
    const keydown = (event: KeyboardEvent) => {
      const width = list().getBoundingClientRect().width;
      if (event.key === "ArrowLeft") resize(width - STEP);
      else if (event.key === "ArrowRight") resize(width + STEP);
      else if (event.key === "Home") resize(limits(panes).min);
      else if (event.key === "End") resize(limits(panes).max);
      else if (event.key === "Enter") reset();
      else return;
      event.preventDefault();
    };
    let origin = 0;
    const down = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      origin = list().getBoundingClientRect().width - event.clientX;
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add("cms-dragging");
    };
    const move = (event: PointerEvent) => { if (handle.hasPointerCapture(event.pointerId)) resize(origin + event.clientX); };
    const end = () => document.body.classList.remove("cms-dragging");
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(publish);
    observer?.observe(panes);
    handle.addEventListener("keydown", keydown);
    handle.addEventListener("pointerdown", down);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
    handle.addEventListener("dblclick", reset);
    publish();
    return () => {
      end();
      observer?.disconnect();
      handle.removeEventListener("keydown", keydown);
      handle.removeEventListener("pointerdown", down);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      handle.removeEventListener("dblclick", reset);
    };
  });
  return <div ref={ref} class="cms-split" role="separator" aria-label="Resize preview" aria-orientation="vertical" tabindex={0} />;
}
