import { computed, Show, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { defaultEditorLabels, type EditorLabels } from "../editor-locale";
import { selects } from "./select-link";
import type { SiteData } from "./site-data";
import type { EntryState } from "./site-index";
import "./lists.css";

/** Visitors see it, only drafts hold it, or something about it is unfinished. */
export function LifeState({ state, labels = defaultEditorLabels }: { state: ReadonlySignal<EntryState>; labels?: EditorLabels }): Child {
  const title = computed(() => labels[state.value]);
  return (
    <span class={computed(() => (state.value === "published" ? "cms-life" : `cms-life cms-life--${state.value}`))} role="img" aria-label={title}>
      <i /><span aria-hidden="true">{title}</span>
    </span>
  );
}

export interface EntryRowProps {
  labels?: EditorLabels;
  site: SiteData;
  entry: string;
  href: ReadonlySignal<string>;
  onOpen: () => void;
  /** Told while the pointer or the focus is on the row, to point at its place in the preview. */
  onPoint?: (on: boolean) => void;
  /** Replace the Entry's own words, for a row that stands for a page's text. */
  title?: string;
  subtitle?: ReadonlySignal<string>;
  /** Drops the position and tightens the row. */
  simple?: boolean;
  /** Whether to say that it is published: only when it is not, unless this says otherwise. */
  states?: "always" | "never";
  /** Names the Content type at the end of the row. */
  context?: boolean;
  showId?: ReadonlySignal<boolean>;
}

/** One Entry in a list. */
export function EntryRow({ site, labels = defaultEditorLabels, entry, href, onOpen, onPoint, title, subtitle, simple = false, states, context = false, showId }: EntryRowProps): Child {
  const info = memo(() => site.index.value?.entry(entry));
  const type = computed(() => (info.value ? site.index.value?.type(info.value.type) : undefined));
  const state = computed(() => info.value?.state ?? "published");
  const position = computed(() => (simple || type.value?.single ? "" : info.value?.index ?? ""));
  const shownTitle = computed(() => title ?? info.value?.title ?? "");
  const shownSubtitle = computed(() => subtitle?.value ?? info.value?.subtitle ?? "");
  const summary = computed(() => {
    const at = info.value;
    if (!at) return "";
    const pages = [...new Set(at.placements.map((place) => site.index.value?.page(place.pathname)?.title ?? place.pathname))];
    return `${at.ref.recordId} · ${labels[at.state]} · ${pages.join(" / ") || labels.unplaced}`;
  });
  return (
    <a class={simple ? "cms-entry cms-entry--simple cms-act" : "cms-entry cms-act"} href={href} title={summary} data-entry={entry} on:click={selects(onOpen)}
      {...(onPoint ? { "on:pointerenter": () => onPoint(true), "on:pointerleave": () => onPoint(false), "on:focus": () => onPoint(true), "on:blur": () => onPoint(false) } : {})}>
      <Show when={computed(() => position.value !== "")} fallback={() => <span class="cms-entry__tile"><LineIcon name="file-text" size={17} /></span>}>{() => <span class="cms-entry__index">{position}</span>}</Show>
      <span class="cms-entry__text">
        <span class="cms-entry__title">{shownTitle}</span>
        <Show when={computed(() => shownSubtitle.value !== "")}>{() => <span class="cms-entry__sub">{shownSubtitle}</span>}</Show>
        {showId ? <Show when={showId}>{() => <code>{computed(() => info.value?.ref.recordId ?? "")}</code>}</Show> : null}
      </span>
      {context ? <small class="cms-entry__source">{computed(() => type.value?.name ?? "")}</small> : null}
      <Show when={computed(() => states === "always" || (states !== "never" && state.value !== "published"))}>{() => <LifeState labels={labels} state={state} />}</Show>
      <span class="cms-entry__edit"><LineIcon name="pencil" size={15} /></span>
    </a>
  );
}
