import type { JsonObject, JsonValue } from "@zudo-composer/component-contract";
import { computed, For, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import { Button } from "../../../components/ui";
import type { ContentAssetCatalogItem } from "../../../features/content/field-services";
import { Keyed } from "../../../runtime";
import { IconButton } from "../../frame/controls";
import { formatIntent } from "../../route-intents";
import { pageIcon } from "../page-tree";
import { selects } from "../select-link";
import type { PageGroup, PageInfo } from "../site-index";
import type { StudioState } from "../studio-state";
import { typeIcon } from "../type-list";
import { pagesBelow } from "./map-state";
import { MarkdownView } from "./markdown-view";
import { findPage, type PageRequestOp } from "./page-requests";

const count = (amount: number, noun: string, many = `${noun}s`) => `${amount} ${amount === 1 ? noun : many}`;

function kindOf(page: PageInfo): string {
  if (page.home) return "Home page";
  if (page.system) return "System page";
  if (page.entry !== undefined) return "Made from an entry";
  return page.children.length > 0 ? "Section" : "Page";
}

export interface PageDetailsProps {
  studio: StudioState;
  /** The project's files, for the names of those the page shows. */
  readFiles: () => Promise<readonly ContentAssetCatalogItem[]>;
  onClose: () => void;
}

/** What is known about the open page beside the map, and what someone wants changed on it. */
export function PageDetails({ studio, readFiles, onClose }: PageDetailsProps): Child {
  const path = computed(() => studio.page.value?.pathname ?? "");
  return (
    <aside class="cms-inspector cms-page-details" aria-label="Page details">
      <div class="cms-inspector__head"><h2>Page details</h2><IconButton icon="x" label="Close page details" onClick={onClose} /></div>
      <div class="cms-scroll">
        <Keyed value={path} by={(value) => value}>{() => <Details studio={studio} readFiles={readFiles} />}</Keyed>
      </div>
    </aside>
  );
}

function Details({ studio, readFiles }: Omit<PageDetailsProps, "onClose">): Child {
  const { map, site } = studio;
  const first = studio.page.value;
  if (!first) return null;
  const { pathname } = first;
  const page = computed(() => site.index.value?.page(pathname) ?? first);
  const parent = computed(() => (page.value.parent === null ? undefined : site.index.value?.page(page.value.parent)));
  const below = computed(() => (site.index.value ? pagesBelow(site.index.value, pathname) : 0));
  const outline = memo(() => site.index.value?.outline(pathname), Object.is);
  const layout = computed(() => outline.value?.layout ?? "");
  const groups = memo(() => site.index.value?.groups(pathname) ?? [], Object.is);
  const node = computed(() => { const tree = map.notes.document.value; return tree ? findPage(tree, page.value.nodeId) : null; });
  const ask = (op: PageRequestOp) => { studio.dialog.value = { kind: "request", op, page: pathname }; };
  return <>
    <section class="cms-inspector__part">
      <p class="cms-page-details__kind"><LineIcon name={computed(() => pageIcon(page.value))} size={15} />{computed(() => kindOf(page.value))}</p>
      <h3>{computed(() => page.value.title)}</h3>
      <code>{computed(() => page.value.address)}</code>
      <Show when={computed(() => page.value.problem !== undefined)}>{() => <p class="cms-page-problem" role="status" title={computed(() => page.value.problemDetail ?? null)}><LineIcon name="circle-alert" size={15} /><span>{computed(() => page.value.problem ?? "")}</span></p>}</Show>
      <div class="cms-inspector__actions">
        <Button size="sm" variant="primary" on:click={() => studio.setView("content")}>Open page</Button>
        {first.entry === undefined ? null : <Button size="sm" on:click={() => studio.openEntry(first.entry!)}>Open entry</Button>}
      </div>
      <dl class="cms-facts">
        <Show when={computed(() => parent.value !== undefined)}>{() => <div><dt>Under</dt><dd>
          <button type="button" class="cms-text-link" on:click={() => studio.openPage(parent.value!.pathname, { view: "map" })}>{computed(() => parent.value?.title ?? "")}</button>
        </dd></div>}</Show>
        <div><dt>Pages below</dt><dd>{computed(() => (below.value === 0 ? "None" : below.value === page.value.children.length ? String(below.value) : `${page.value.children.length} · ${below.value} in all`))}</dd></div>
        <Show when={computed(() => layout.value !== "")}>{() => <div><dt>Layout</dt><dd><a class="cms-text-link cms-act" href={computed(() => studio.hrefForPage(pathname, { view: "structure" }))} on:click={selects(() => studio.openPage(pathname, { view: "structure" }))}>{layout}</a></dd></div>}</Show>
      </dl>
    </section>
    <section class="cms-inspector__part">
      <h3>Content</h3>
      <Show when={computed(() => groups.value.length > 0)} fallback={() => <p>This page has no content of its own.</p>}>{() => (
        <For each={groups} by={(group) => `${group.kind}/${group.type}/${group.shared}`}>{(group) => <GroupLink studio={studio} group={group} />}</For>
      )}</Show>
    </section>
    <Files studio={studio} pathname={pathname} readFiles={readFiles} />
    <Marks studio={studio} page={page} />
    <Show when={computed(() => Boolean(node.value?.notes))}>{() => (
      <section class="cms-inspector__part"><h3>Notes in source code</h3><Rebuild value={computed(() => node.value?.notes ?? "")}>{(text) => <MarkdownView text={text} />}</Rebuild></section>
    )}</Show>
    <section class="cms-inspector__part">
      <h3>Request a change</h3>
      <p>{first.entry === undefined ? "Pages are set in source code. A request goes on a list to hand to whoever maintains it." : "This page is made from an entry. Its title and address change with that entry; leave a note for anything else."}</p>
      <div class="cms-inspector__actions">
        {first.entry === undefined ? <>
          <Button size="sm" on:click={() => ask("add-page")}>Add a page under this…</Button>
          <Button size="sm" on:click={() => ask("rename-page")}>Rename…</Button>
          {first.parent === null ? null : <Button size="sm" on:click={() => ask("move-page")}>Move…</Button>}
        </> : null}
        <Button size="sm" on:click={() => ask("note")}>Leave a note…</Button>
      </div>
      <details class="cms-page-details__ids">
        <summary>For developers</summary>
        <dl class="cms-facts">
          <div><dt>Page ID</dt><dd><code>{first.nodeId}</code></dd></div>
          <div><dt>Slug</dt><dd><code>{computed(() => node.value?.slug ?? (first.home ? "(home)" : "(none)"))}</code></dd></div>
          <Show when={computed(() => node.value !== null && node.value.source.kind !== "unassigned")}>{() => <div><dt>Made by</dt><dd><code>{computed(() => { const source = node.value?.source; return source && source.kind !== "unassigned" ? `${source.kind} ${source.ref.recordId}` : ""; })}</code></dd></div>}</Show>
        </dl>
      </details>
    </section>
  </>;
}

/** One kind of content on the page, and the way to it. */
function GroupLink({ studio, group }: { studio: StudioState; group: ReadonlySignal<PageGroup> }): Child {
  const index = studio.site.index;
  const type = computed(() => index.value?.type(group.value.type));
  const drafts = computed(() => group.value.entries.filter((key) => index.value?.entry(key)?.drafted).length);
  const note = computed(() => [group.value.kind === "page-text" ? "Page text" : count(group.value.entries.length, "entry", "entries"), group.value.shared && "On every page", drafts.value > 0 && count(drafts.value, "draft")].filter(Boolean).join(" · "));
  const only = computed(() => (group.value.entries.length === 1 ? group.value.entries[0] : undefined));
  const open = () => { if (only.value !== undefined) studio.openEntry(only.value); else studio.openType(group.value.type); };
  const href = computed(() => {
    if (only.value !== undefined) return studio.hrefForEntry(only.value);
    return type.value ? formatIntent({ route: "content", providerId: type.value.providerId, modelId: type.value.modelId }) : "/content";
  });
  return (
    <a class="cms-inspector__row cms-act" href={href} on:click={selects(open)}>
      <LineIcon name={computed(() => typeIcon(type.value ?? { single: true }))} size={16} />
      <span><b>{computed(() => type.value?.name ?? "")}</b><span>{note}</span></span>
      <LineIcon name="chevron-right" size={15} />
    </a>
  );
}

function Marks({ studio, page }: { studio: StudioState; page: ReadonlySignal<PageInfo> }): Child {
  const { notes } = studio.map;
  const own = memo(() => notes.marksOn(page.value));
  return (
    <section class="cms-inspector__part">
      <h3>Marks</h3>
      <div class="cms-mark-chips" role="group" aria-label="Marks on this page">
        <For each={computed(() => notes.marks.value.legend)} by={(mark) => mark.color}>{(mark) => (
          <button type="button" class="cms-mark-chip" data-color={mark.value.color} aria-pressed={computed(() => own.value.includes(mark.value.color))} on:click={() => notes.toggleMark(page.value, mark.value.color)}>
            <i class="cms-mark" data-color={mark.value.color} />{computed(() => mark.value.label)}
          </button>
        )}</For>
      </div>
      <p>Marks stay in this browser and go along when you copy requests.</p>
    </section>
  );
}

/** Every file the page's own content names, in the order the page shows them. */
function filesOf(values: readonly JsonValue[]): { providerId: string; assetId: string }[] {
  const found = new Map<string, { providerId: string; assetId: string }>();
  const visit = (value: JsonValue | undefined): void => {
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    const { providerId, assetId } = ((value as JsonObject).asset ?? {}) as JsonObject;
    if (typeof providerId === "string" && typeof assetId === "string") {
      found.set(`${providerId}/${assetId}`, { providerId, assetId });
      return;
    }
    Object.values(value).forEach(visit);
  };
  values.forEach(visit);
  return [...found.values()];
}

function Files({ studio, pathname, readFiles }: { studio: StudioState; pathname: string; readFiles: PageDetailsProps["readFiles"] }): Child {
  const { index } = studio.site;
  const known = signal<readonly ContentAssetCatalogItem[]>([]);
  readFiles().then((files) => { known.value = files; }, () => { /* Without the list the files go by their ids. */ });
  const used = memo(() => {
    const at = index.value;
    if (!at) return [];
    const groups = at.groups(pathname);
    const shared = new Set(groups.flatMap((group) => (group.shared ? group.entries : [])));
    const own = new Set([...groups.flatMap((group) => group.entries), ...at.placementsOn(pathname).map(({ entry }) => entry)]);
    return filesOf([...own].filter((key) => !shared.has(key)).map((key) => at.entry(key)!.record.values as JsonValue));
  }, (left, right) => JSON.stringify(left) === JSON.stringify(right));
  return (
    <Show when={computed(() => used.value.length > 0)}>{() => (
      <section class="cms-inspector__part">
        <h3>Files</h3>
        <For each={used} by={(file) => `${file.providerId}/${file.assetId}`}>{(file) => {
          const asset = computed(() => known.value.find(({ providerId, assetId }) => providerId === file.value.providerId && assetId === file.value.assetId));
          return (
            <a class="cms-inspector__row cms-act" href={formatIntent({ route: "assets", providerId: file.value.providerId, assetId: file.value.assetId })}>
              <LineIcon name={computed(() => (asset.value?.mimeType.startsWith("image/") === false ? "file" as const : "image" as const))} size={16} /><span><b>{computed(() => asset.value?.fileName ?? file.value.assetId)}</b></span><LineIcon name="chevron-right" size={15} />
            </a>
          );
        }}</For>
      </section>
    )}</Show>
  );
}
