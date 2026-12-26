import { computed, For, getScope, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { IconButton } from "../frame/controls";
import { DraftDot } from "./draft-dot";
import { keepInSight } from "./keep-in-sight";
import { pageMatches } from "./map/map-state";
import type { PageInfo } from "./site-index";
import { selects } from "./select-link";
import type { StudioState } from "./studio-state";

/** Generated pages can number in the hundreds; a branch shows them in steps. */
const STEP = 50;

export function pageIcon(page: PageInfo): LineIconName {
  if (page.home) return "house";
  if (page.children.length > 0) return "folder";
  return page.parent !== null && page.entry !== undefined ? "file-text" : "file";
}

/** The project's pages as the Sitemap nests them, or the matching ones as one list while the rail is filtered. */
export function PageTree({ studio }: { studio: StudioState }): Child {
  const list: Ref<HTMLDivElement> = { current: null };
  const index = studio.site.index;
  const query = computed(() => studio.railFilter.value.trim());
  const pages = computed(() => index.value?.pages ?? []);
  const branch = computed(() => studio.map.branch.value?.pathname);
  const matches = memo(() => query.value === "" ? [] : pages.value.filter((page) => pageMatches(page, query.value)).map((page) => page.pathname));
  const roots = memo(() => (branch.value === undefined ? (index.value?.roots ?? []).filter((path) => !index.value?.page(path)?.system) : [branch.value]));
  const system = memo(() => (branch.value === undefined ? pages.value.filter((page) => page.system).map((page) => page.pathname) : []));
  keepInSight(getScope(), list, () => [studio.page.value?.pathname, ...roots.value, ...matches.value].join("\n"));
  return (
    <div ref={list} class="cms-rail-tree">
      <Show when={computed(() => query.value !== "")} fallback={() => <>
        <For each={roots} by={(path) => path}>{(path) => <Branch studio={studio} path={path.value} depth={0} />}</For>
        <Show when={computed(() => system.value.length > 0)}>{() => <>
          <div class="cms-rail-caption">System</div>
          <For each={system} by={(path) => path}>{(path) => <PageRow studio={studio} path={path.value} />}</For>
        </>}</Show>
      </>}>{() => (
        <Show when={computed(() => matches.value.length > 0)} fallback={() => <p class="cms-none">No matching pages</p>}>{() => (
          <For each={matches} by={(path) => path}>{(path) => <PageRow studio={studio} path={path.value} />}</For>
        )}</Show>
      )}</Show>
    </div>
  );
}

/** One page and, while it is open, the pages under it. */
function Branch({ studio, path, depth }: { studio: StudioState; path: string; depth: number }): Child {
  const shown = signal(STEP);
  // Pages nobody links to have a place of their own under the tree.
  const children = memo(() => (studio.site.index.value?.page(path)?.children ?? []).filter((child) => !studio.site.index.value?.page(child)?.system));
  const open = computed(() => children.value.length > 0 && studio.openBranches.value.has(path));
  const visible = memo(() => children.value.slice(0, shown.value));
  const more = computed(() => children.value.length - visible.value.length);
  return <>
    <PageRow studio={studio} path={path} toggle={computed(() => (children.value.length > 0 ? open.value : undefined))} />
    <Show when={open}>{() => (
      <ul class={depth > 0 ? "cms-branch cms-branch--inner" : "cms-branch"}>
        <For each={visible} by={(child) => child}>{(child) => <li class="cms-twig"><Branch studio={studio} path={child.value} depth={depth + 1} /></li>}</For>
        <Show when={computed(() => more.value > 0)}>{() => (
          <li class="cms-twig"><button type="button" class="cms-text-link cms-branch__more" on:click={() => { shown.value += STEP; }}>{computed(() => `Show ${Math.min(STEP, more.value)} more of ${more.value}`)}</button></li>
        )}</Show>
      </ul>
    )}</Show>
  </>;
}

interface PageRowProps {
  studio: StudioState;
  path: string;
  /** Whether the branch under the page is open; undefined where there is nothing to open. */
  toggle?: ReadonlySignal<boolean | undefined>;
}

function PageRow({ studio, path, toggle }: PageRowProps): Child {
  const page = computed(() => studio.site.index.value?.page(path));
  const home = page.value?.home ?? false;
  const selected = computed(() => studio.page.value?.pathname === path);
  const drafted = computed(() => studio.site.index.value?.draftPages.has(path) ?? false);
  const count = computed(() => page.value?.children.length ?? 0);
  const flip = () => {
    const next = new Set(studio.openBranches.value);
    if (!next.delete(path)) next.add(path);
    studio.openBranches.value = next;
  };
  const title = computed(() => page.value?.title ?? path);
  const chevron = toggle && (
    <Show when={computed(() => toggle.value !== undefined)}>{() => (
      <IconButton icon={computed(() => (toggle.value ? "chevron-down" as const : "chevron-right" as const))} label={computed(() => `Toggle ${title.value} pages`)}
        expanded={computed(() => toggle.value === true)} onClick={flip} />
    )}</Show>
  );
  return (
    <div class={computed(() => ["cms-page-row", home && "cms-page-row--home", selected.value && "cms-page-row--selected"].filter(Boolean).join(" "))}>
      {home ? chevron : null}
      <a class="cms-page-row__main cms-act" href={computed(() => studio.hrefForPage(path))} title={computed(() => `${title.value}  ${page.value?.address ?? path}`)}
        aria-current={computed(() => (selected.value ? "page" as const : undefined))} on:click={selects(() => studio.openPage(path))}>
        <LineIcon size={16} name={computed(() => {
          if (studio.mode.value === "compositions") return "layers-2";
          return page.value ? pageIcon(page.value) : "file";
        })} />
        <span>{title}</span>
        <Show when={drafted}>{() => <DraftDot studio={studio} />}</Show>
        <Show when={computed(() => !home && count.value > 0)}>{() => <small>{count}</small>}</Show>
      </a>
      {home ? null : chevron}
    </div>
  );
}
