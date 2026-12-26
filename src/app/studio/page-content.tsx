import { computed, For, getScope, Show, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { CountBadge } from "../../components/ui";
import { DraftDot } from "./draft-dot";
import { AddEntryButton, EntryList, ListScroll, type EntryListProps } from "./entry-list";
import { entryMatches } from "./entry-match";
import { LifeState } from "./entry-row";
import { SearchField } from "./rail";
import { selects } from "./select-link";
import type { PageGroup } from "./site-index";
import { FIRST_ROWS, type StudioState } from "./studio-state";
import { typeIcon } from "./type-list";

/** A page's main list opens with more rows once there are too many to take in at a glance. */
const LONG_LIST = 50;
const LONG_FIRST_ROWS = 12;

const groupKey = (group: PageGroup) => `${group.kind}/${group.type}/${group.shared}`;
const sameGroups = (left: readonly PageGroup[], right: readonly PageGroup[]) =>
  left.length === right.length && left.every((group, at) => group === right[at]);

/** Everything the open page is made of: its own lists and single Entries, its text, and what it shares with other pages. */
export function PageContent({ studio }: { studio: StudioState }): Child {
  const index = studio.site.index;
  const groups = memo(() => index.value?.groups(studio.page.value?.pathname ?? "") ?? [], sameGroups);
  const own = memo(() => groups.value.filter((group) => group.kind !== "page-text" && !group.shared), sameGroups);
  const text = memo(() => groups.value.filter((group) => group.kind === "page-text"), sameGroups);
  const shared = memo(() => groups.value.filter((group) => group.shared && group.kind !== "page-text"), sameGroups);
  const problem = computed(() => studio.page.value?.problem);
  const heading = computed(() => (studio.page.value ? index.value?.heading(studio.page.value.pathname) ?? studio.page.value.address : ""));
  return (
    <ListScroll studio={studio}>
      <Show when={studio.searching} fallback={() => <>
        <Show when={computed(() => problem.value !== undefined)}>{() => <p class="cms-page-problem" role="status" title={computed(() => studio.page.value?.problemDetail ?? null)}><LineIcon name="circle-alert" size={15} /><span>{computed(() => problem.value ?? "")}</span></p>}</Show>
        <For each={own} by={(group) => `${studio.page.value?.pathname} ${groupKey(group)}`}>{(group, at) => (group.value.kind === "single" ? <SingleLink studio={studio} group={group} /> : (
          <Show when={computed(() => at.value === 0)} fallback={() => <FoldedList studio={studio} group={group} />}>{() => <LeadList studio={studio} group={group} />}</Show>
        ))}</For>
        <Show when={computed(() => text.value.length > 0)}>{() => (
          <section class="cms-page-text">
            <div class="cms-group-title"><h3>Page text</h3></div>
            <For each={text} by={groupKey}>{(group) => (
              <EntryList studio={studio} type={`text:${group.value.type}`} first={FIRST_ROWS} entries={computed(() => group.value.entries)} row={{ simple: true, title: index.value?.type(group.value.type)?.name ?? "Page text", subtitle: heading }} />
            )}</For>
          </section>
        )}</Show>
        <Show when={computed(() => shared.value.length > 0)}>{() => <>
          <div class="cms-group-title"><h3>Shared content</h3></div>
          <For each={shared} by={groupKey}>{(group) => (group.value.kind === "single" ? <SingleLink studio={studio} group={group} /> : <FoldedList studio={studio} group={group} />)}</For>
        </>}</Show>
        <Show when={computed(() => groups.value.length === 0 && problem.value === undefined)}>{() => <p class="cms-none">Everything on this page is written in source code. There is no content to edit.</p>}</Show>
      </>}>{() => <PageSearch studio={studio} groups={groups} />}</Show>
    </ListScroll>
  );
}

interface GroupProps {
  studio: StudioState;
  group: ReadonlySignal<PageGroup>;
}

function Rows(props: EntryListProps): Child {
  return <Show when={computed(() => props.entries.value.length > 0)} fallback={() => <p class="cms-none">No entries yet.</p>}>{() => <EntryList {...props} />}</Show>;
}

/** The list a page is mostly about: always open. */
function LeadList({ studio, group }: GroupProps): Child {
  const type = computed(() => studio.site.index.value?.type(group.value.type));
  const entries = computed(() => group.value.entries);
  return (
    <section>
      <div class="cms-group-title">
        <LineIcon name="list" size={17} /><h3>{computed(() => type.value?.name ?? "")}</h3><CountBadge count={computed(() => entries.value.length)} /><span class="cms-spacer" />
        <AddEntryButton studio={studio} type={type} onPage />
      </div>
      <Rows studio={studio} type={group.value.type} first={entries.value.length > LONG_LIST ? LONG_FIRST_ROWS : FIRST_ROWS} entries={entries} />
    </section>
  );
}

/** Any further list: one line until it is opened. */
function FoldedList({ studio, group }: GroupProps): Child {
  const type = computed(() => studio.site.index.value?.type(group.value.type));
  const entries = computed(() => group.value.entries);
  const key = group.value.type;
  const open = computed(() => studio.rows.value.has(key));
  const toggle = () => {
    const next = new Map(studio.rows.value);
    if (!next.delete(key)) next.set(key, 0);
    studio.rows.value = next;
  };
  return (
    <section class="cms-fold">
      <div class="cms-fold__head">
        <button type="button" class="cms-fold__toggle" aria-expanded={open} on:click={toggle}>
          <LineIcon name={computed(() => (open.value ? "chevron-down" as const : "chevron-right" as const))} size={16} /><LineIcon name="list" size={16} />
          <b title={computed(() => type.value?.name ?? null)}>{computed(() => type.value?.name ?? "")}</b><CountBadge count={computed(() => entries.value.length)} />
        </button>
        <AddEntryButton studio={studio} type={type} onPage />
      </div>
      <Show when={open}>{() => <Rows studio={studio} type={key} first={FIRST_ROWS} entries={entries} />}</Show>
    </section>
  );
}

/** A type with exactly one Entry: its row opens the Entry itself. */
function SingleLink({ studio, group }: GroupProps): Child {
  const key = computed(() => group.value.entries[0] ?? "");
  const type = computed(() => studio.site.index.value?.type(group.value.type));
  const info = computed(() => studio.site.index.value?.entry(key.value));
  const state = computed(() => info.value?.state ?? "published");
  const point = (on: boolean) => { studio.hovered.value = on ? key.value : null; };
  return (
    <section class="cms-single-link">
      <a class="cms-act" data-entry={key} href={computed(() => studio.hrefForEntry(key.value))} on:click={selects(() => studio.openEntry(key.value))}
        on:pointerenter={() => point(true)} on:pointerleave={() => point(false)} on:focus={() => point(true)} on:blur={() => point(false)}>
        <LineIcon name={typeIcon({ single: true })} size={17} /><b>{computed(() => type.value?.name ?? "")}</b>
        <Show when={computed(() => info.value?.drafted === true)}>{() => <DraftDot studio={studio} />}</Show>
        <span class="cms-spacer" />
        <Show when={computed(() => state.value === "attention")}>{() => <LifeState state={state} />}</Show>
        <LineIcon name="pencil" size={15} />
      </a>
    </section>
  );
}

/** The page's own search: matching Entries from every group as one list. */
function PageSearch({ studio, groups }: { studio: StudioState; groups: ReadonlySignal<readonly PageGroup[]> }): Child {
  const index = studio.site.index;
  const input: Ref<HTMLInputElement> = { current: null };
  const found = memo(() => {
    const at = index.value;
    return at ? [...new Set(groups.value.flatMap((group) => group.entries))].filter((key) => entryMatches(at, key, studio.query.value)) : [];
  });
  getScope().onActivate(() => { if (studio.lastEntry.current === null) input.current?.focus(); });
  return <>
    <div class="cms-collection-tools">
      <SearchField inputRef={input} value={studio.query} label="Search this page" placeholder="Search this page…" clearLabel="Close search" onClear={() => { studio.searching.value = false; studio.query.value = ""; }} />
    </div>
    <div class="cms-list-body">
      <Show when={computed(() => found.value.length > 0)} fallback={() => <p class="cms-none" role="status">No matching content on this page</p>}>{() => (
        <EntryList studio={studio} type="search" first={LONG_LIST} entries={found} row={{ context: true }} />
      )}</Show>
    </div>
  </>;
}
