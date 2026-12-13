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
    node.style.left = Math.max(0, Math.min(innerWidth - node.offsetWidth, x)) + "px";
    node.style.top = Math.max(0, Math.min(innerHeight - node.offsetHeight, y)) + "px";
  };
  scope.effect(() => {
    const node = panel.current;
    const selected = selection.value;
    if (!node || !selected) return;
    const opener = document.activeElement;
    node.close();
    node.showModal();
    const adjust = () => move(node.offsetLeft, node.offsetTop);
    window.addEventListener("resize", adjust);
    queueMicrotask(() => {
      if (scope.abortSignal.aborted || selection.value !== selected) return;
      const field = document.getElementById("content-entry-" + selected.fieldId);
      if (field && node.contains(field)) {
        field.scrollIntoView({ block: "center" });
        field.focus();
      }
    });
    return () => {
      window.removeEventListener("resize", adjust);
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
      <button type="button" class="sg-content-occurrence-move" aria-label="Move editor with arrow keys"
        on:pointerdown={(event: PointerEvent) => {
          const node = panel.current;
          if (!node || event.button !== 0) return;
          (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
          drag = { x: event.clientX - node.offsetLeft, y: event.clientY - node.offsetTop, pointer: event.pointerId };
        }}
        on:pointermove={(event: PointerEvent) => {
          if (drag?.pointer === event.pointerId) move(event.clientX - drag.x, event.clientY - drag.y);
        }}
        on:lostpointercapture={() => { drag = undefined; }}
        on:keydown={(event: KeyboardEvent) => {
          const node = panel.current;
          if (!node || event.isComposing || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          move(node.offsetLeft + (event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0),
            node.offsetTop + (event.key === "ArrowUp" ? -16 : event.key === "ArrowDown" ? 16 : 0));
        }}>Move editor</button>
      <Button on:click={close}>Close editor</Button>
    </div>}</Show>
    {children}
  </dialog>;
}
