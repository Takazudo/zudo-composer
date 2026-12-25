import { computed, getScope, Show, type Child, type Signal } from "@takazudo/zfb/zudo-react";
import type { ValueControlContext } from "../../features/content/value-control";
import { EntryEditor } from "./entry-editor";
import { dragFloat, placeFloat, windowSize, type FloatBox, type FloatGrip } from "./float-box";
import type { StudioState } from "./studio-state";
import "./float-editor.css";

const KEY_STEP = 16;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] };
export interface FloatEditorProps {
  studio: StudioState;
  context: ValueControlContext;
  /** Shared with the preview, which keeps the edited element clear of it. */
  box: Signal<FloatBox | null>;
}

/** The Entry editor in a window of its own over the full-window preview. */
export function FloatEditor({ studio, context, box }: FloatEditorProps): Child {
  const shown = computed(() => studio.entryKey.value !== null && studio.frame.full.value && studio.inspect.value && studio.version.value === "draft");
  return (
    <Show when={shown}>{() => <Float studio={studio} context={context} box={box} />}</Show>
  );
}

function Float({ studio, context, box }: FloatEditorProps): Child {
  const scope = getScope();
  box.value = placeFloat(windowSize(), box.value);
  scope.onActivate(() => {
    const fit = () => { box.value = placeFloat(windowSize(), box.value); };
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });
  scope.onCleanup(() => {
    document.body.classList.remove("cms-dragging");
    // The editor takes the focus with it; the page it covered is the next thing to use.
    requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>(".cms-sheet__frame")?.focus({ preventScroll: true }); });
  });
  const press = (grip: FloatGrip) => (event: PointerEvent) => {
    const handle = event.currentTarget as HTMLElement;
    const from = box.value;
    if (!from || !event.isPrimary || event.button !== 0 || (grip === "move" && (event.target as Element).closest("button:not(.cms-float__grip)"))) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add("cms-dragging");
    const move = (next: PointerEvent) => { box.value = dragFloat(windowSize(), from, grip, next.clientX - event.clientX, next.clientY - event.clientY); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => {
      handle.removeEventListener("pointermove", move);
      document.body.classList.remove("cms-dragging");
    }, { once: true });
  };
  const nudge = (grip: FloatGrip) => (event: KeyboardEvent) => {
    const step = ARROWS[event.key];
    if (!step || !box.value) return;
    event.preventDefault();
    box.value = dragFloat(windowSize(), box.value, grip, ...step);
  };
  return (
    <aside class="cms-float" role="dialog" aria-label="Edit content" style={computed(() => (box.value ? `left:${box.value.x}px;top:${box.value.y}px;width:${box.value.w}px;height:${box.value.h}px` : ""))}>
      <EntryEditor studio={studio} context={context} grip={{ press: press("move"), nudge: nudge("move") }} />
      <button type="button" class="cms-float__corner" aria-label="Resize editor" title="Resize" on:pointerdown={press("corner")} on:keydown={nudge("corner")} />
      <span class="cms-float__left" on:pointerdown={press("left")} />
      <span class="cms-float__top" on:pointerdown={press("top")} />
    </aside>
  );
}
