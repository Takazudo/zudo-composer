import { computed, getScope, Show, type Child, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import { Button } from "../../components/ui";

export interface FieldSelection { fieldId: string; owner: string }

/** The existing form stays mounted so moving into the modal layer preserves local inputs. */
export function OccurrenceEditor({ selection, children }: { selection: Signal<FieldSelection | null>; children: Child }) {
  const panel: Ref<HTMLDialogElement> = { current: null };
  const scope = getScope();
  const close = () => { selection.value = null; };
  let drag: { x: number; y: number; pointer: number } | undefined;
  const move = (x: number, y: number) => {
    const node = panel.current;
    if (!node || !node.matches(":modal") || window.matchMedia("(max-width: 760px)").matches) return;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    node.style.left = Math.max(left, Math.min(left + (viewport?.width ?? innerWidth) - node.offsetWidth, x)) + "px";
    node.style.top = Math.max(top, Math.min(top + (viewport?.height ?? innerHeight) - node.offsetHeight, y)) + "px";
  };
  scope.effect(() => {
    const node = panel.current;
    const selected = selection.value;
    if (!node || !selected) return;
    const opener = document.activeElement;
    node.close();
    node.showModal();
    const adjust = () => {
      // Keep the CSS default responsive until the user moves or resizes the dialog.
      if (!node.style.left && !node.style.width && !node.style.height) return;
      const rect = node.getBoundingClientRect();
      move(rect.x, rect.y);
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(adjust);
    observer?.observe(node);
    window.addEventListener("resize", adjust);
    window.visualViewport?.addEventListener("resize", adjust);
    queueMicrotask(() => {
      if (scope.abortSignal.aborted || selection.value !== selected) return;
      const field = document.getElementById("content-entry-" + selected.fieldId);
      if (field && node.contains(field)) {
        field.scrollIntoView({ block: "center" });
        field.focus();
      }
    });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", adjust);
      window.visualViewport?.removeEventListener("resize", adjust);
      drag = undefined;
      node.close();
      node.style.cssText = "";
      if (node.isConnected) node.show();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  });
  return <dialog open ref={panel} class="sg-content-occurrence" aria-label="Entry fields"
    on:cancel={(event: Event) => { event.preventDefault(); close(); }}>
    <Show when={computed(() => selection.value !== null)}>{() => <div class="sg-content-occurrence-bar">
      <Button variant="ghost" class="sg-content-occurrence-move" aria-label="Move editor with arrow keys"
        on:pointerdown={(event: PointerEvent) => {
          const node = panel.current;
          if (!node || event.button !== 0) return;
          (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
          const rect = node.getBoundingClientRect();
          drag = { x: event.clientX - rect.x, y: event.clientY - rect.y, pointer: event.pointerId };
        }}
        on:pointermove={(event: PointerEvent) => {
          if (drag?.pointer === event.pointerId) move(event.clientX - drag.x, event.clientY - drag.y);
        }}
        on:lostpointercapture={() => { drag = undefined; }}
        on:keydown={(event: KeyboardEvent) => {
          const node = panel.current;
          if (!node || event.isComposing || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          const rect = node.getBoundingClientRect();
          move(rect.x + (event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0),
            rect.y + (event.key === "ArrowUp" ? -16 : event.key === "ArrowDown" ? 16 : 0));
        }}>Move editor</Button>
      <Button on:click={() => { if (panel.current) panel.current.style.cssText = ""; }}>Reset position</Button>
      <Button on:click={close}>Close editor</Button>
    </div>}</Show>
    {children}
  </dialog>;
}
