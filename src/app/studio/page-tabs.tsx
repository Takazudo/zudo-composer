import { computed, For, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import type { StudioState } from "./studio-state";
import type { PageView } from "./studio-route";

const LABELS = { content: "Content", metadata: "Metadata", structure: "Structure" } as const;
type PageTab = keyof typeof LABELS;

export const PAGE_PANEL = "cms-page-panel";

/** What of the open page the middle pane shows. Metadata is offered where the page has any. */
export function PageTabs({ studio, children }: { studio: StudioState; children?: Child }): Child {
  const list: Ref<HTMLDivElement> = { current: null };
  const tabs = memo((): readonly PageTab[] => (studio.page.value?.metadata ? ["content", "metadata", "structure"] : ["content", "structure"]));
  const keydown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const at = tabs.value.indexOf(studio.view.value as PageTab);
    studio.setView(tabs.value[(at + step + tabs.value.length) % tabs.value.length] as PageView);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div class="cms-tabs cms-tabs--page">
      <div ref={list} role="tablist" aria-label="Page" on:keydown={keydown}>
        <For each={tabs} by={(tab) => tab}>{(tab) => {
          const selected = computed(() => studio.view.value === tab.value);
          return (
            <button type="button" role="tab" id={`cms-tab-${tab.value}`} aria-controls={PAGE_PANEL} aria-selected={selected} tabindex={computed(() => (selected.value ? 0 : -1))} on:click={() => studio.setView(tab.value)}>
              {LABELS[tab.value]}{tab.value === "structure" ? <LineIcon name="lock-keyhole" size={13} /> : null}
            </button>
          );
        }}</For>
      </div>
      <span class="cms-spacer" />
      {children}
    </div>
  );
}
