import { computed, For, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { SiteFile, SiteFileList } from "../../assets";
import { Banner, Button } from "../../components/ui";
import { Rebuild } from "../../components/rebuild";
import { DownloadIcon, FileIcon, LinkIcon, LockIcon } from "../../components/icons";
import { formatBytes, assetTypeLabel } from "./assets-format";

export type SiteFilesState = { status: "loading" } | { status: "ready"; list: SiteFileList } | { status: "error"; message: string };
export interface SiteFilePageUse { readonly pathname: string; readonly title: string }
/** Pages whose saved render references each site file, keyed by decoded URL pathname. */
export type SiteFileUsesState = { status: "unavailable" } | { status: "loading" } | { status: "ready"; byPath: ReadonlyMap<string, readonly SiteFilePageUse[]> } | { status: "error"; message: string };

export function siteFileUsesFromRoutes(routes: readonly { pathname: string; title: string; references: readonly string[] }[]): ReadonlyMap<string, readonly SiteFilePageUse[]> {
  const byPath = new Map<string, SiteFilePageUse[]>();
  for (const route of routes) for (const reference of route.references) {
    const uses = byPath.get(reference) ?? [];
    if (!uses.some((use) => use.pathname === route.pathname)) uses.push({ pathname: route.pathname, title: route.title });
    byPath.set(reference, uses);
  }
  return byPath;
}

function decodedUrl(file: SiteFile): string { try { return decodeURIComponent(file.url); } catch { return file.url; } }
export function siteFilePageUses(state: SiteFileUsesState, file: SiteFile): readonly SiteFilePageUse[] | null {
  return state.status === "ready" ? state.byPath.get(decodedUrl(file)) ?? [] : null;
}
const pageCount = (count: number) => `${count} ${count === 1 ? "page" : "pages"}`;

function fileName(file: SiteFile): string { return file.path.slice(file.path.lastIndexOf("/") + 1); }
function folderOf(file: SiteFile): string { const index = file.path.lastIndexOf("/"); return index < 0 ? "" : file.path.slice(0, index); }

function SiteFileArt({ file, detail = false }: { file: SiteFile; detail?: boolean }): Child {
  if (!file.mimeType.startsWith("image/")) return <span class={`sg-assets-file${detail ? " sg-assets-file--detail" : ""}`} aria-hidden="true"><FileIcon size={detail ? "lg" : "md"} /><span class="sg-assets-file__label">{assetTypeLabel(file.mimeType)}</span></span>;
  const failed = signal(false);
  return <Show when={failed} fallback={() => <img class="sg-assets-image" src={file.url} alt="" loading={detail ? undefined : "lazy"} on:error={() => { failed.value = true; }} />}>{() => <span role="status">Image preview unavailable</span>}</Show>;
}

/** The library column for the read-only Site files folder. */
export function SiteFilesPane({ state, uses, search, active, onInspect, onReload }: { state: ReadonlySignal<SiteFilesState>; uses: ReadonlySignal<SiteFileUsesState>; search: ReadonlySignal<string>; active: ReadonlySignal<string | null>; onInspect(path: string): void; onReload(): void }): Child {
  const files = computed(() => { const value = state.value; const text = search.value.toLowerCase(); return value.status === "ready" ? value.list.files.filter((file) => file.path.toLowerCase().includes(text)) : []; });
  const total = computed(() => (state.value.status === "ready" ? state.value.list.files.length : 0));
  return <>
    <Banner tone="info" icon={LockIcon} class="sg-assets-site-banner">Site files are part of the site's source code. They are read-only here; change them in the host repository.</Banner>
    <div class="sg-assets-assets">
      <Show when={computed(() => state.value.status === "loading")} fallback={() => (
        <Show when={computed(() => state.value.status === "error")} fallback={() => (
          <Show when={computed(() => files.value.length === 0)} fallback={() => <div class="sg-assets-grid"><For each={files} by={(file) => file.path}>{(item) => {
            const file = item.value;
            return <article class={computed(() => `sg-assets-tile sg-assets-tile--site${active.value === file.path ? " sg-assets-tile--selected" : ""}`)}><button class="sg-assets-tile-open" aria-label={`Inspect ${file.path}`} on:click={() => onInspect(file.path)}><span class="sg-assets-tile-art"><SiteFileArt file={file} /></span><strong>{fileName(file)}</strong><small>{assetTypeLabel(file.mimeType)} · {formatBytes(file.byteLength)}</small><small>{folderOf(file) || "Site root"}</small><SiteFileUsage uses={uses} file={file} /></button></article>;
          }}</For></div>}>{() => <p class="sg-assets-empty">{computed(() => (search.value ? "No site files match this search." : "This site has no committed images or PDFs."))}</p>}</Show>
        )}>{() => <Banner tone="err" action={<Button on:click={onReload}>Retry</Button>}>{computed(() => (state.value.status === "error" ? state.value.message : ""))}</Banner>}</Show>
      )}>{() => <p role="status">Loading site files…</p>}</Show>
    </div>
    <footer class="sg-assets-library-footer">{computed(() => `${files.value.length} visible · ${total.value} site ${total.value === 1 ? "file" : "files"}${state.value.status === "ready" && state.value.list.truncated ? " (first files only)" : ""} `)}<Button size="sm" on:click={onReload}>Refresh</Button></footer>
  </>;
}

function SiteFileUsage({ uses, file }: { uses: ReadonlySignal<SiteFileUsesState>; file: SiteFile }): Child {
  const count = computed(() => siteFilePageUses(uses.value, file)?.length);
  return <Rebuild value={count}>{(value) => value === undefined ? null : value
    ? <span class="sg-assets-site-usage" title={`Used on ${pageCount(value)}`}><LinkIcon size="sm" /> {pageCount(value)}</span>
    : <span class="sg-assets-site-usage sg-assets-site-usage--none" title="No saved page's HTML references this file. Stylesheets and scripts are not checked.">Not in pages</span>}</Rebuild>;
}

/** Details for one site file: what it is, where the site serves it, which pages use it, and that it is source-owned. */
export function SiteFileInspector({ file, uses, onClose }: { file: SiteFile; uses: ReadonlySignal<SiteFileUsesState>; onClose(): void }): Child {
  const pages = computed(() => siteFilePageUses(uses.value, file));
  return <aside class="sg-assets-inspector" aria-label="Asset details">
    <header><strong>File details</strong><span class="sg-assets-site-lock"><LockIcon size="sm" /> Site file</span><Button size="sm" on:click={onClose}>Close</Button></header>
    <a class="sg-assets-inspector-preview" href={file.url} target="_blank" rel="noreferrer" aria-label={`Open ${fileName(file)}`}><SiteFileArt file={file} detail /></a>
    <div class="sg-assets-inspector-body">
      <h2>{fileName(file)}</h2>
      <p>{assetTypeLabel(file.mimeType)} · {formatBytes(file.byteLength)}</p>
      <p class="sg-assets-kicker">Location</p>
      <p>Site files{folderOf(file) ? ` / ${folderOf(file)}` : ""}</p>
      <code>{file.url}</code>
      <div class="sg-assets-actions"><a class="cms-btn cms-btn--sm" href={file.url} download={fileName(file)}><DownloadIcon size="sm" /> Download</a></div>
      <p class="sg-assets-kicker">{computed(() => pages.value ? `Used in ${pageCount(pages.value.length)}` : "Used in")}</p>
      <Rebuild value={uses}>{(state) => {
        const list = siteFilePageUses(state, file);
        if (state.status === "unavailable") return <p>Page uses are available while the site's saved pages can be rendered.</p>;
        if (state.status === "loading") return <p role="status">Finding pages that show this file…</p>;
        if (state.status === "error") return <p role="alert">{state.message}</p>;
        if (!list?.length) return <p>No saved page shows this file. Only page HTML is checked, so a stylesheet or script may still use it.</p>;
        return <ul class="sg-assets-site-pages">{list.map((use) => <li><strong>{use.title || use.pathname}</strong><code>{use.pathname}</code></li>)}</ul>;
      }}</Rebuild>
      <p class="sg-assets-kicker">Source</p>
      <p>Managed in source code. The site's components reference this file by its URL, so it has no versions here.</p>
    </div>
  </aside>;
}

export function siteFileCount(state: SiteFilesState): string { return state.status === "ready" ? String(state.list.files.length) : ""; }
