import { computed, For, getScope, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import type { TypeInfo } from "./site-index";
import { selects } from "./select-link";
import type { StudioState, TypeKind } from "./studio-state";
import { contentHref } from "./studio-route";
import { dealVisible, moveKey } from "./type-order";

const KINDS: readonly { readonly kind: TypeKind; readonly label: string }[] = [
  { kind: "all", label: "All" }, { kind: "list", label: "Lists" }, { kind: "single", label: "Singles" },
];
const DRAG_THRESHOLD = 4;
const SCROLL_EDGE = 32;
const SCROLL_STEP = 12;

/** Moves one type among the rows the rail shows now, and keeps the order in this browser. */
export function moveType(studio: StudioState, key: string, to: number): boolean {
  const visible = studio.typesOf(studio.typeKind.value).map((type) => type.key);
  const arranged = moveKey(visible, key, to);
  if (!arranged) return false;
  if (!studio.order.save(dealVisible(studio.types.value.map((type) => type.key), arranged))) {
    studio.frame.notify("Browser storage is unavailable. Order kept in this session.");
  }
  return true;
}

export function typeIcon(type: Pick<TypeInfo, "single">): "file-text" | "list" {
  return type.single ? "file-text" : "list";
}

/** Every Content type in the author's own order, filtered by kind and by the rail's search. */
export function TypeList({ studio }: { studio: StudioState }): Child {
  const scope = getScope();
  const listRef: Ref<HTMLDivElement> = { current: null };
  const announcement = signal("");
  const visible = memo(() => studio.typesOf(studio.typeKind.value));
  const keys = memo(() => visible.value.map((type) => type.key));
  const row = (key: string) => [...listRef.current?.querySelectorAll<HTMLElement>("[data-type]") ?? []].find((element) => element.dataset.type === key);
  const move = (key: string, to: number) => {
    if (!moveType(studio, key, to)) return;
    requestAnimationFrame(() => {
      const handle = row(key)?.querySelector<HTMLElement>("button");
      handle?.focus({ preventScroll: true });
      handle?.scrollIntoView({ block: "nearest" });
      const at = keys.value.indexOf(key);
      announcement.value = `Moved ${visible.value[at]?.name ?? ""} · ${at + 1} of ${keys.value.length}`;
    });
  };

  // The open type stays in sight when the list, its filter or the selection changes.
  scope.effect(() => {
    const key = studio.type.value?.key;
    void visible.value;
    if (key === undefined) return;
    requestAnimationFrame(() => {
      const list = listRef.current;
      const selected = row(key);
      if (!list?.clientHeight || !selected) return;
      const at = selected.getBoundingClientRect();
      const within = list.getBoundingClientRect();
      if (at.top < within.top || at.bottom > within.bottom) list.scrollTop += at.top - within.top - (within.height - at.height) / 2;
    });
  });
  scope.onActivate(() => listRef.current ? installTypeDrag(listRef.current, { drop: move, choose: (key) => { studio.dialog.value = { kind: "move-type", type: key }; } }) : undefined);

  const keydown = (event: KeyboardEvent) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown") || !(event.target instanceof Element)) return;
    const key = event.target.closest<HTMLElement>("[data-type]")?.dataset.type;
    if (!key) return;
    event.preventDefault();
    move(key, keys.value.indexOf(key) + (event.key === "ArrowUp" ? -1 : 1));
  };
  return <>
    <div class="cms-type-filters" role="group" aria-label="Filter by kind of content">
      {KINDS.map(({ kind, label }) => (
        <button type="button" key={kind} aria-pressed={computed(() => studio.typeKind.value === kind)} on:click={() => { studio.typeKind.value = kind; listRef.current?.scrollTo?.({ top: 0 }); }}>
          {label}<span>{computed(() => studio.typesOf(kind).length)}</span>
        </button>
      ))}
    </div>
    <div ref={listRef} class="cms-rail-tree cms-rail-tree--types" on:keydown={keydown}>
      <Show when={computed(() => visible.value.length > 0)} fallback={() => (
        <div class="cms-no-hits"><p>No matching content types</p>
          <button type="button" class="cms-text-link" on:click={() => { studio.railFilter.value = ""; studio.typeKind.value = "all"; }}>Clear filters</button></div>
      )}>{() => <For each={visible} by={(type) => type.key}>{(type) => <TypeLine studio={studio} type={type} movable={computed(() => visible.value.length > 1)} />}</For>}</Show>
    </div>
    <span class="cms-sr-only" role="status">{announcement}</span>
  </>;
}

function TypeLine({ studio, type, movable }: { studio: StudioState; type: ReadonlySignal<TypeInfo>; movable: ReadonlySignal<boolean> }): Child {
  const { key } = type.value;
  const name = computed(() => type.value.name);
  const selected = computed(() => studio.type.value?.key === key);
  return (
    <div class={computed(() => (selected.value ? "cms-type-line cms-type-line--selected" : "cms-type-line"))} data-type={key}>
      <button type="button" class="cms-handle" aria-label={computed(() => `Move ${name.value}`)} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        title="Drag to reorder or click to move · ⌥ ↑ ↓" disabled={computed(() => !movable.value)}>
        <LineIcon name="grip-vertical" size={15} />
      </button>
      <a class="cms-type-row cms-act" href={computed(() => contentHref(type.value, type.value.single ? type.value.entries[0] : null))} title={computed(() => `${name.value} · ${type.value.single ? "Single entry" : "List"}`)}
        aria-current={computed(() => (selected.value ? "page" as const : undefined))} on:click={selects(() => studio.openType(key))}>
        <LineIcon name={computed(() => typeIcon(type.value))} size={16} />
        <span>{name}</span>
        <Show when={computed(() => type.value.drafts > 0)}>{() => <i class="cms-draft-dot" role="img" aria-label="Local draft" title="Local draft" />}</Show>
        <Show when={computed(() => !type.value.single)}>{() => <small>{computed(() => type.value.entries.length)}</small>}</Show>
      </a>
    </div>
  );
}

interface TypeDragOptions {
  /** Puts `key` at `to` among the visible rows. */
  readonly drop: (key: string, to: number) => void;
  /** A press that did not become a drag asks for the position instead. */
  readonly choose: (key: string) => void;
}

/**
 * Reordering by the grip. A copy of the row follows the pointer and a line
 * marks where it would land; the list scrolls by itself near its edges.
 * Escape, a lost pointer or leaving the window puts everything back.
 */
function installTypeDrag(list: HTMLElement, { drop, choose }: TypeDragOptions): () => void {
  let drag: {
    readonly key: string; readonly handle: HTMLElement; readonly row: HTMLElement; readonly rows: readonly HTMLElement[]; readonly pointer: number; readonly from: number; readonly offset: number;
    y: number; to: number; ghost: HTMLElement | null; marker: HTMLElement | null; frame: number;
  } | null = null;
  let dragged = false;

  const place = () => {
    if (!drag?.ghost || !drag.marker) return;
    const bounds = list.getBoundingClientRect();
    const y = Math.min(bounds.bottom - 2, Math.max(bounds.top + 2, drag.y));
    const before = drag.rows.findIndex((row) => { const at = row.getBoundingClientRect(); return y < at.top + at.height / 2; });
    drag.to = before < 0 ? drag.rows.length : before;
    const line = drag.to === drag.rows.length ? drag.rows.at(-1)!.getBoundingClientRect().bottom : drag.rows[drag.to]!.getBoundingClientRect().top;
    drag.marker.style.top = `${Math.min(bounds.bottom - 2, Math.max(bounds.top, line))}px`;
    drag.ghost.style.top = `${Math.min(bounds.bottom - drag.row.offsetHeight, Math.max(bounds.top, y - drag.offset))}px`;
  };
  const scroll = () => {
    if (!drag?.ghost) return;
    const bounds = list.getBoundingClientRect();
    const above = bounds.top + SCROLL_EDGE - drag.y;
    const below = drag.y - (bounds.bottom - SCROLL_EDGE);
    const step = above > 0 ? -Math.min(SCROLL_STEP, above / 3) : below > 0 ? Math.min(SCROLL_STEP, below / 3) : 0;
    if (step) { list.scrollTop += step; place(); }
    drag.frame = requestAnimationFrame(scroll);
  };
  const begin = () => {
    if (!drag) return;
    const at = drag.row.getBoundingClientRect();
    const ghost = drag.row.cloneNode(true) as HTMLElement;
    ghost.className = "cms-ui cms-type-line cms-type-ghost";
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    ghost.removeAttribute("data-type");
    const marker = document.createElement("div");
    marker.className = "cms-type-marker";
    for (const element of [ghost, marker]) {
      element.style.left = `${at.left}px`;
      element.style.width = `${at.width}px`;
      document.body.append(element);
    }
    drag.ghost = ghost;
    drag.marker = marker;
    drag.row.classList.add("cms-type-line--moving");
    document.body.classList.add("cms-type-dragging");
    dragged = true;
    scroll();
  };
  const end = (land: boolean) => {
    const finished = drag;
    drag = null;
    if (!finished) return;
    if (finished.handle.hasPointerCapture?.(finished.pointer)) finished.handle.releasePointerCapture(finished.pointer);
    if (!finished.ghost) return;
    cancelAnimationFrame(finished.frame);
    finished.ghost.remove();
    finished.marker?.remove();
    finished.row.classList.remove("cms-type-line--moving");
    document.body.classList.remove("cms-type-dragging");
    if (land) drop(finished.key, finished.to);
  };
  const down = (event: PointerEvent) => {
    const handle = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    const row = handle?.closest<HTMLElement>("[data-type]");
    dragged = false;
    if (!handle || !row || handle.disabled || event.button !== 0 || !event.isPrimary || drag) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-type]")].filter((candidate) => candidate !== row);
    if (!rows.length) return;
    drag = { key: row.dataset.type!, handle, row, rows, pointer: event.pointerId, from: event.clientY, y: event.clientY, offset: event.clientY - row.getBoundingClientRect().top, to: 0, ghost: null, marker: null, frame: 0 };
    handle.setPointerCapture?.(event.pointerId);
  };
  const track = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.y = event.clientY;
    if (!drag.ghost) {
      if (Math.abs(drag.y - drag.from) < DRAG_THRESHOLD) return;
      begin();
    }
    place();
  };
  const up = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.y = event.clientY;
    place();
    end(true);
  };
  const cancel = () => end(false);
  const click = (event: MouseEvent) => {
    const handle = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    const key = handle?.closest<HTMLElement>("[data-type]")?.dataset.type;
    if (!key) return;
    // The click that ends a drag belongs to the drag.
    if (!dragged) choose(key);
    dragged = false;
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !drag) return;
    event.preventDefault();
    event.stopPropagation();
    end(false);
  };
  list.addEventListener("pointerdown", down);
  list.addEventListener("click", click);
  window.addEventListener("pointermove", track);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("blur", cancel);
  document.addEventListener("keydown", keydown, true);
  return () => {
    end(false);
    list.removeEventListener("pointerdown", down);
    list.removeEventListener("click", click);
    window.removeEventListener("pointermove", track);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("blur", cancel);
    document.removeEventListener("keydown", keydown, true);
  };
}
