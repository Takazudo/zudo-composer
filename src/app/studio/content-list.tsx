import { computed, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { keyedBy, memo } from "../../components/reactive";
import { IconButton } from "../frame/controls";
import { AddEntryButton, EntryList, ListScroll } from "./entry-list";
import { entryMatches } from "./entry-match";
import { SearchField } from "./rail";
import type { EntryFilter, StudioState } from "./studio-state";

const FILTERS: readonly { readonly value: EntryFilter; readonly label: string }[] = [
  { value: "all", label: "All" }, { value: "published", label: "Published" }, { value: "draft", label: "Draft" }, { value: "attention", label: "Needs attention" },
];
const FIRST_LISTED = 200;

/** Every Entry of one Content type, with its search and its state filter. */
export function ContentList({ studio }: { studio: StudioState }): Child {
  const single = computed(() => studio.type.value?.single ?? false);
  return <Show when={single} fallback={() => <Entries studio={studio} />}>{() => <SingleEntry studio={studio} />}</Show>;
}

function Entries({ studio }: { studio: StudioState }): Child {
  const index = studio.site.index;
  const type = studio.type;
  const found = memo(() => {
    const at = index.value;
    const keys = type.value?.entries ?? [];
    return !at || studio.query.value.trim() === "" ? keys : keys.filter((key) => entryMatches(at, key, studio.query.value));
  });
  const inState = (filter: EntryFilter) => (filter === "all" ? found.value : found.value.filter((key) => index.value?.entry(key)?.state === filter));
  const listed = memo(() => inState(studio.status.value));
  const empty = computed(() => (studio.query.value.trim() ? "No matching entries" : studio.status.value === "attention" ? "All entries are complete" : studio.status.value === "draft" ? studio.publishing ? "No drafts" : "No local drafts" : "No entries in this view"));
  const narrowed = computed(() => studio.query.value.trim() !== "" || studio.status.value !== "all");
  return (
    <ListScroll studio={studio}>
      <div class="cms-collection-tools">
        <SearchField value={studio.query} label="Search entries" placeholder="Search entries…" clearLabel="Clear search" />
        <AddEntryButton studio={studio} type={type} />
      </div>
      <div class="cms-list-body">
        <div class="cms-list-filters">
          <div class="cms-filter-tabs" role="group" aria-label="Filter by state">
            {FILTERS.map(({ value, label }) => {
              const count = computed(() => (value === "published" ? 0 : inState(value).length));
              return (
                <button key={value} type="button" aria-pressed={computed(() => studio.status.value === value)} on:click={() => { studio.status.value = value; }}>
                  {label}<Show when={computed(() => value === "all" || count.value > 0)}>{() => <small>{count}</small>}</Show>
                </button>
              );
            })}
          </div>
          <span class="cms-spacer" />
          <ListOptions studio={studio} />
        </div>
        <Show when={computed(() => listed.value.length > 0)} fallback={() => (
          <div class="cms-no-hits">
            <LineIcon name="list-filter" size={21} /><p role="status">{empty}</p>
            <Show when={narrowed}>{() => <button type="button" class="cms-text-link" on:click={() => { studio.query.value = ""; studio.status.value = "all"; }}>Show all entries</button>}</Show>
          </div>
        )}>{() => <EntryList studio={studio} type={type.value?.key ?? ""} first={FIRST_LISTED} entries={listed} row={{ states: "always", showId: studio.showIds }} />}</Show>
      </div>
    </ListScroll>
  );
}

function ListOptions({ studio: { type, dialog } }: { studio: StudioState }): Child {
  return <IconButton icon="settings-2" label="List options and field definitions" onClick={() => { if (type.value) dialog.value = { kind: "list-options", type: type.value.key }; }} />;
}

/** A type with exactly one Entry opens in the editor; this is where closing it leads. */
function SingleEntry({ studio }: { studio: StudioState }): Child {
  const { type, dialog, actions } = studio;
  /** A list that came down to one Entry has the others in the trash, and the way there is with its options. */
  const trashed = signal(false);
  const opened = keyedBy(() => type.value, (value) => value?.key ?? "");
  getScope().effect(() => {
    const info = opened.value;
    trashed.value = false;
    if (!info || info.model.document.kind === "single" || !actions.removable(info.providerId)) return undefined;
    let current = true;
    void actions.trashed(info).then((rows) => { if (current) trashed.value = rows.length > 0; }, () => {});
    return () => { current = false; };
  });
  return (
    <ListScroll studio={studio}>
      <div class="cms-group-title">
        <h3>Single entry</h3><span class="cms-spacer" />
        <Show when={trashed} fallback={() => <IconButton icon="brackets" label="View field definitions" onClick={() => { if (type.value) dialog.value = { kind: "fields", type: type.value.key }; }} />}>{() => <ListOptions studio={studio} />}</Show>
      </div>
      <EntryList studio={studio} type={type.value?.key ?? ""} first={FIRST_LISTED} entries={memo(() => type.value?.entries ?? [])} row={{ states: "always", showId: studio.showIds }} />
    </ListScroll>
  );
}
