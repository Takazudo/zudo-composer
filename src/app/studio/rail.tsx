import { computed, Show, type Child, type ReadonlySignal, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import { composing } from "../../components/composing";
import { LineIcon } from "../../components/icons/line-icon";
import { memo, read, type MaybeSignal } from "../../components/reactive";
import { Button, CountBadge } from "../../components/ui";
import { Keyed } from "../../runtime";
import { IconButton } from "../frame/controls";
import { AssetsRail } from "./assets/assets-rail";
import type { AssetsState } from "./assets/assets-state";
import { BranchChip } from "./map/branch-chip";
import { PageTree } from "./page-tree";
import { RuleList } from "./rules/rule-view";
import type { StudioState } from "./studio-state";
import { TypeList } from "./type-list";
import "./rail.css";

interface RailHeadProps {
  title: string;
  count: ReadonlySignal<number>;
  children?: Child;
}

function RailHead({ title, count, children }: RailHeadProps): Child {
  return <div class="cms-rail-top"><h2>{title}</h2><CountBadge count={count} /><span class="cms-spacer" />{children}</div>;
}

export interface SearchFieldProps {
  value: Signal<string>;
  label: string;
  placeholder: string;
  clearLabel: string;
  /** Runs instead of clearing, for a field that can be put away. */
  onClear?: () => void;
  class?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/** The search field of a list: a magnifier, the text and a way to empty it. */
export function SearchField({ value, label, placeholder, clearLabel, onClear, class: className, inputRef = { current: null } }: SearchFieldProps): Child {
  const clear = () => {
    if (onClear) { onClear(); return; }
    value.value = "";
    inputRef.current?.focus();
  };
  return (
    <label class={className ? `cms-search ${className}` : "cms-search"}>
      <LineIcon name="search" size={16} />
      <input ref={inputRef} type="search" placeholder={placeholder} aria-label={label} modelValue={value}
        on:keydown={(event) => {
          if (event.key !== "Escape" || composing(event) || (value.value === "" && !onClear)) return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }} />
      <Show when={computed(() => onClear !== undefined || value.value !== "")}>{() => <IconButton icon="x" label={clearLabel} onClick={(event) => { event.preventDefault(); clear(); }} />}</Show>
    </label>
  );
}

/** The last row of the rail: the work that only this browser or this project's drafts hold. */
export function DraftsRow({ count, label = "Local drafts", onOpen }: { count: MaybeSignal<number>; label?: string; onOpen: () => void }): Child {
  return (
    <button type="button" class="cms-rail-foot" on:click={onOpen}>
      <LineIcon name="history" size={17} /><span>{label}</span><span class="cms-spacer" /><CountBadge count={computed(() => read(count))} />
    </button>
  );
}

/** Pages in Sitemap and Compositions, Content types in Content, rules among the Content rules, folders in Assets. */
export function StudioRail({ studio, assets }: { studio: StudioState; assets: AssetsState | null }): Child {
  const { labels } = studio.frame;
  const lists = memo(() => (studio.mode.value === "sitemap" || studio.mode.value === "compositions" ? "pages" : studio.mode.value));
  return <>
    <Keyed value={lists} by={(kind) => kind}>{(kind) => {
      switch (kind.value) {
        case "content": return <>
          <RailHead title={labels.contentTypes} count={computed(() => studio.types.value.length)}>
            <IconButton icon="settings-2" label={labels.sidebarOrder} onClick={() => { studio.dialog.value = { kind: "type-order" }; }} />
          </RailHead>
          <SearchField value={studio.railFilter} label={labels.filterContentTypes} placeholder={`${labels.filterContentTypes}…`} clearLabel={labels.clearFilter} />
          <TypeList studio={studio} />
        </>;
        case "rules": return <>
          <RailHead title="Content rules" count={computed(() => studio.rules.value.length)}><LineIcon name="lock-keyhole" size={15} /></RailHead>
          <SearchField value={studio.railFilter} label="Filter content rules" placeholder="Filter content rules…" clearLabel="Clear filter" />
          <RuleList studio={studio} />
        </>;
        case "assets": return assets ? <AssetsRail assets={assets} /> : <span class="cms-spacer" />;
        default: return <PageRail studio={studio} />;
      }
    }}</Keyed>
    <DraftsRow count={studio.draftCount} {...(studio.publishing ? { label: labels.drafts } : {})} onOpen={() => { studio.dialog.value = { kind: "drafts" }; }} />
  </>;
}

function PageRail({ studio }: { studio: StudioState }): Child {
  const index = studio.site.index;
  const compositions = computed(() => studio.mode.value === "compositions");
  const map = computed(() => studio.view.value === "map");
  const pages = computed(() => index.value?.pages.length ?? 0);
  return <>
    <Show when={compositions} fallback={() => (
      <RailHead title="Pages" count={pages}>
        <Button size="sm" title="Toggle visual sitemap" aria-pressed={map} on:click={() => studio.setView(map.value ? "content" : "map")}>
          <LineIcon size={15} name={computed(() => (map.value ? "list-tree" as const : "network" as const))} />{computed(() => (map.value ? "Tree" : "Map"))}
        </Button>
      </RailHead>
    )}>{() => <RailHead title="Compositions" count={pages}><LineIcon name="lock-keyhole" size={15} /></RailHead>}</Show>
    <SearchField value={studio.railFilter} label="Filter pages" placeholder="Filter pages…" clearLabel="Clear filter" />
    <BranchChip studio={studio} />
    <PageTree studio={studio} />
  </>;
}
