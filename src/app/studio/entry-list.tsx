import { computed, For, getScope, Show, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { Button } from "../../components/ui";
import { EntryRow, type EntryRowProps } from "./entry-row";
import type { TypeInfo } from "./site-index";
import { MORE_ROWS, type StudioState } from "./studio-state";

/** The scrolling part of the middle pane. It keeps its position while an Entry is open and hands the focus back to that Entry's row. */
export function ListScroll({ studio, of = "", class: className = "cms-list-scroll", children }: { studio: StudioState; of?: string; class?: string; children?: Child }): Child {
  const scope = getScope();
  const box: Ref<HTMLDivElement> = { current: null };
  const listed = () => of + studio.listed.value;
  let shown = listed();
  scope.onActivate(() => {
    const element = box.current;
    if (!element) return;
    element.scrollTop = studio.scrolled.get(shown) ?? 0;
    const last = studio.lastEntry.current;
    studio.lastEntry.current = null;
    if (last === null || studio.frame.full.value) return;
    const row = [...element.querySelectorAll<HTMLElement>("[data-entry]")].find((candidate) => candidate.dataset.entry === last);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  });
  scope.effect(() => {
    const next = listed();
    if (next === shown) return;
    shown = next;
    if (box.current) box.current.scrollTop = 0;
  });
  return <div ref={box} class={`${className} cms-scroll`} on:scroll={() => { studio.scrolled.set(shown, box.current?.scrollTop ?? 0); }}>{children}</div>;
}

export interface EntryListProps {
  studio: StudioState;
  entries: ReadonlySignal<readonly string[]>;
  /** Rows before the list has to be asked for more. */
  first: number;
  /** Which list the number of open rows belongs to. */
  type: string;
  row?: Pick<EntryRowProps, "title" | "subtitle" | "simple" | "states" | "context" | "showId">;
}

/** Entries as rows. A long list shows its first rows and opens in steps. */
export function EntryList({ studio, entries, first, type, row = {} }: EntryListProps): Child {
  const total = computed(() => entries.value.length);
  const open = computed(() => Math.min(total.value, Math.max(first, studio.rows.value.get(type) ?? 0)));
  const shown = memo(() => entries.value.slice(0, open.value));
  const left = computed(() => total.value - open.value);
  const more = () => { studio.rows.value = new Map(studio.rows.value).set(type, left.value === 0 ? 0 : open.value + (left.value > MORE_ROWS ? MORE_ROWS : left.value)); };
  return (
    <div class="cms-entry-list">
      <For each={shown} by={(key) => key}>{(key) => (
        <EntryRow labels={studio.frame.labels} site={studio.site} entry={key.value} href={computed(() => studio.hrefForEntry(key.value))} onOpen={() => studio.openEntry(key.value)}
          onPoint={(on) => { studio.hovered.value = on ? key.value : null; }} {...row} />
      )}</For>
      <Show when={computed(() => total.value > first)}>{() => (
        <button type="button" class="cms-more" on:click={more}>
          {computed(() => (left.value === 0 ? "Show less" : left.value > MORE_ROWS ? `Show ${MORE_ROWS} more of ${left.value}` : `Show all ${total.value}`))}
          <LineIcon name={computed(() => (left.value === 0 ? "chevron-up" as const : "chevron-down" as const))} size={15} />
        </button>
      )}</Show>
    </div>
  );
}

/** Starts a new Entry of one type, or of one list on the open page. Where the project takes none, it says why instead. */
export function AddEntryButton({ studio, type, onPage = false }: { studio: StudioState; type: ReadonlySignal<TypeInfo | undefined>; onPage?: boolean }): Child {
  const blocked = computed(() => (type.value ? studio.addBlocked(type.value) : null));
  const add = () => {
    const of = type.value;
    if (!of) return;
    if (blocked.value) studio.frame.notify(blocked.value);
    else studio.addEntry(of, onPage);
  };
  return (
    <Button {...(onPage ? { size: "sm" as const, class: "cms-quick-add" } : { variant: "primary" as const, class: "cms-create" })}
      aria-disabled={computed(() => (blocked.value ? "true" : undefined))} title={computed(() => blocked.value ?? `Add an entry to ${type.value?.name ?? ""}`)} on:click={add}>
      <LineIcon name="plus" size={16} /><span>Add entry</span><span class="cms-sr-only">{computed(() => ` to ${type.value?.name ?? ""}`)}</span>
    </Button>
  );
}
