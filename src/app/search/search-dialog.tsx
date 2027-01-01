import { computed, For, getScope, Show, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { composing } from "../../components/composing";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { memo } from "../../components/reactive";
import { entryMatches } from "../studio/entry-match";
import { EntryRow } from "../studio/entry-row";
import { pageIcon } from "../studio/page-tree";
import { createPauses } from "../studio/pauses";
import { contentRules, namedInWords, type ContentRule } from "../studio/rules/content-rules";
import { selects } from "../studio/select-link";
import type { SiteData } from "../studio/site-data";
import { contentHref, pageHref, ruleHref } from "../studio/studio-route";
import { commandMatches, paletteCommands } from "../command-registry";
import { DESTINATIONS, type Destination } from "../destinations";
import { formatIntent } from "../route-intents";
import "./search.css";

const MOST_ENTRIES = 45;
const FIRST_ENTRIES = 5;

export interface SearchDialogProps {
  site: SiteData;
  destinations?: readonly Destination[];
  /** Offers only pages, to change what the preview shows. */
  pagesOnly?: boolean;
  /** The page whose Entries are offered before anything is typed; the home page when none was open yet. */
  page?: string | null;
  navigate: (href: string) => void;
  /** Replaces the default address of a page or an Entry, for a host that opens it in place. */
  openPage?: (pathname: string) => void;
  openEntry?: (entry: string) => void;
  onClose: () => void;
}

/** Finds a page, an Entry or an action from anywhere in the editor. */
export function SearchDialog({ site, destinations = DESTINATIONS, pagesOnly = false, page = null, navigate, openPage, openEntry, onClose }: SearchDialogProps): Child {
  site.start();
  const input: Ref<HTMLInputElement> = { current: null };
  const listRef: Ref<HTMLDivElement> = { current: null };
  const query = signal("");
  const text = computed(() => query.value.trim().toLocaleLowerCase());
  const project = site.saved.value?.name ?? "this project";
  const index = site.index;
  const shownPage = memo(() => (page !== null && index.value?.page(page) ? page : index.value?.roots[0]));
  const pages = memo(() => (index.value?.pages ?? []).filter((candidate) => `${candidate.title} ${candidate.address}`.toLocaleLowerCase().includes(text.value)).map((candidate) => candidate.pathname));
  const entries = memo(() => {
    const at = index.value;
    if (pagesOnly || !at) return [];
    if (text.value === "") return (shownPage.value ? at.groups(shownPage.value).find(({ kind, entries }) => kind !== "page-text" && entries.length > 0)?.entries ?? [] : []).slice(0, FIRST_ENTRIES);
    return at.types.flatMap((type) => type.entries).filter((key) => entryMatches(at, key, text.value)).slice(0, MOST_ENTRIES);
  });
  const rules = signal<readonly ContentRule[] | null>(null);
  // Their names tell where they show, which takes a look at every page. That is done between keystrokes.
  getScope().effect(() => {
    const at = index.value, project = site.shown.value;
    if (pagesOnly || !at || !project) return;
    let wanted = true;
    const pause = createPauses();
    void (async () => {
      for (const { pathname } of at.pages) {
        at.outline(pathname);
        await pause();
        if (!wanted) return;
      }
      rules.value = contentRules(at, project);
    })();
    return () => { wanted = false; };
  });
  /** Everything else the editor can open, offered once something is typed. */
  const places = memo(() => {
    if (pagesOnly || text.value === "") return [];
    const at = index.value;
    const working = site.working.value;
    const views = (at?.types ?? []).flatMap((type) => (type.model.document.presentation?.views ?? []).map((view) => ({
      label: view.label, kind: type.name, href: formatIntent({ route: "content", providerId: type.providerId, modelId: type.modelId, viewId: view.id }),
    })));
    const compositions = (working?.providers.compositions ?? []).flatMap((provider) => provider.records.filter(namedInWords).map((record) => ({
      label: record.document.name, kind: "Composition", href: formatIntent({ route: "composer", providerId: provider.id, compositionId: record.id }),
    })));
    return [
      ...destinations.map(({ label, href }) => ({ label, href, kind: "Workspace" })),
      ...(at?.types ?? []).map((type) => ({ label: type.name, kind: "Content type", href: contentHref(type) })), ...views, ...compositions,
      ...(rules.value ?? []).map(({ key, name }) => ({ label: name, kind: "Content rule", href: ruleHref(key) })),
    ].filter((item) => `${item.label} ${item.kind}`.toLocaleLowerCase().includes(text.value));
  }, (left, right) => left.length === right.length && left.every((item, at) => item.href === right[at]!.href));
  const actions = computed(() => (pagesOnly ? [] : paletteCommands.value.filter((command) => commandMatches(command, query.value))));
  const heading = computed(() => (text.value === "" && shownPage.value ? index.value?.page(shownPage.value)?.title ?? "Content" : "Content"));
  const reading = computed(() => index.value === null || (!pagesOnly && rules.value === null));
  const nothing = computed(() => entries.value.length + pages.value.length + places.value.length + actions.value.length === 0);

  const leave = (run: () => void) => { onClose(); run(); };
  const goPage = (pathname: string) => leave(() => {
    if (openPage) { openPage(pathname); return; }
    const at = index.value, found = at?.page(pathname);
    if (at && found) navigate(pageHref("sitemap", at, found));
  });
  const entryHref = (key: string) => {
    const at = index.value, info = at?.entry(key), type = info && at!.type(info.type);
    return type ? contentHref(type, key) : "/content";
  };
  const goEntry = (key: string) => leave(() => { if (openEntry) openEntry(key); else navigate(entryHref(key)); });

  const keydown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const rows = [...listRef.current?.querySelectorAll<HTMLElement>("a, button:not(:disabled)") ?? []];
    if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      rows[0]?.click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const stops: (HTMLElement | null)[] = [input.current, ...rows];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[Math.min(stops.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };
  return (
    <Dialog open size="palette" class="cms-ui" title={pagesOnly ? "Go to page" : `Search ${project}`} initialFocusRef={input} onClose={onClose}>
      <div class="cms-palette" on:keydown={keydown}>
        <label class="cms-search"><LineIcon name="search" />
          <input ref={input} type="search" modelValue={query} aria-label={pagesOnly ? "Search pages" : `Search ${project}`} placeholder={pagesOnly ? "Page name or path" : "Page name, entry, or text…"} />
        </label>
        <div ref={listRef} class="cms-matches">
          <Show when={computed(() => entries.value.length > 0)}>{() => <>
            <h3>{heading}</h3>
            <For each={entries} by={(key) => key}>{(key) => <EntryRow site={site} entry={key.value} context href={computed(() => entryHref(key.value))} onOpen={() => goEntry(key.value)} />}</For>
          </>}</Show>
          <Show when={computed(() => pages.value.length > 0)}>{() => <>
            <h3>Pages</h3>
            <For each={pages} by={(path) => path}>{(path) => {
              const found = computed(() => index.value?.page(path.value));
              return (
                <a class="cms-result cms-act" href={computed(() => (found.value && index.value ? pageHref("sitemap", index.value, found.value) : "/sitemapper"))} on:click={selects(() => goPage(path.value))}>
                  <LineIcon name={found.value ? pageIcon(found.value) : "file"} /><b>{computed(() => found.value?.title ?? "")}</b><code>{computed(() => found.value?.address ?? path.value)}</code>
                </a>
              );
            }}</For>
          </>}</Show>
          <Show when={computed(() => places.value.length > 0)}>{() => <>
            <h3>Go to</h3>
            <For each={places} by={(item) => item.href}>{(item) => (
              <a class="cms-result cms-act" href={item.value.href} on:click={selects(() => leave(() => navigate(item.value.href)))}><b>{item.value.label}</b><span>{item.value.kind}</span></a>
            )}</For>
          </>}</Show>
          <Show when={computed(() => actions.value.length > 0)}>{() => <>
            <h3>Actions</h3>
            <For each={actions} by={(command) => command.id}>{(command) => {
              const reason = computed(() => command.value.disabledReason?.() ?? null);
              return (
                <button type="button" class="cms-result" disabled={computed(() => reason.value !== null)} on:click={() => leave(command.value.run)}><b>{command.value.label}</b><span>{computed(() => reason.value ?? command.value.group)}</span></button>
              );
            }}</For>
          </>}</Show>
          <Show when={computed(() => nothing.value && !reading.value)}>{() => <p class="cms-none" role="status">{pagesOnly ? "No pages found" : "No pages or entries found"}</p>}</Show>
          <Show when={computed(() => index.value === null || (nothing.value && reading.value))}>{() => <p class="cms-none" role="status">{computed(() => site.error.value ?? "Reading the project…")}</p>}</Show>
        </div>
      </div>
    </Dialog>
  );
}
