import { computed, For, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { SiteFile, SiteFileList } from "../../assets";
import { Banner, Button } from "../../components/ui";
import { DownloadIcon, FileIcon, LockIcon } from "../../components/icons";
import { formatBytes, assetTypeLabel } from "./assets-format";

export type SiteFilesState = { status: "loading" } | { status: "ready"; list: SiteFileList } | { status: "error"; message: string };

function fileName(file: SiteFile): string { return file.path.slice(file.path.lastIndexOf("/") + 1); }
function folderOf(file: SiteFile): string { const index = file.path.lastIndexOf("/"); return index < 0 ? "" : file.path.slice(0, index); }

function SiteFileArt({ file, detail = false }: { file: SiteFile; detail?: boolean }): Child {
  if (!file.mimeType.startsWith("image/")) return <span class={`sg-assets-file${detail ? " sg-assets-file--detail" : ""}`} aria-hidden="true"><FileIcon size={detail ? "lg" : "md"} /><span class="sg-assets-file__label">{assetTypeLabel(file.mimeType)}</span></span>;
  const failed = signal(false);
  return <Show when={failed} fallback={() => <img class="sg-assets-image" src={file.url} alt="" loading={detail ? undefined : "lazy"} on:error={() => { failed.value = true; }} />}>{() => <span role="status">Image preview unavailable</span>}</Show>;
}

/** The library column for the read-only Site files folder. */
export function SiteFilesPane({ state, search, active, onInspect, onReload }: { state: ReadonlySignal<SiteFilesState>; search: ReadonlySignal<string>; active: ReadonlySignal<string | null>; onInspect(path: string): void; onReload(): void }): Child {
  const files = computed(() => { const value = state.value; const text = search.value.toLowerCase(); return value.status === "ready" ? value.list.files.filter((file) => file.path.toLowerCase().includes(text)) : []; });
  const total = computed(() => (state.value.status === "ready" ? state.value.list.files.length : 0));
  return <>
    <Banner tone="info" icon={LockIcon} class="sg-assets-site-banner">Site files are part of the site's source code. They are read-only here; change them in the host repository.</Banner>
    <div class="sg-assets-assets">
      <Show when={computed(() => state.value.status === "loading")} fallback={() => (
        <Show when={computed(() => state.value.status === "error")} fallback={() => (
          <Show when={computed(() => files.value.length === 0)} fallback={() => <div class="sg-assets-grid"><For each={files} by={(file) => file.path}>{(item) => {
            const file = item.value;
            return <article class={computed(() => `sg-assets-tile sg-assets-tile--site${active.value === file.path ? " sg-assets-tile--selected" : ""}`)}><button class="sg-assets-tile-open" aria-label={`Inspect ${file.path}`} on:click={() => onInspect(file.path)}><span class="sg-assets-tile-art"><SiteFileArt file={file} /></span><strong>{fileName(file)}</strong><small>{assetTypeLabel(file.mimeType)} · {formatBytes(file.byteLength)}</small><small>{folderOf(file) || "Site root"}</small></button></article>;
          }}</For></div>}>{() => <p class="sg-assets-empty">{computed(() => (search.value ? "No site files match this search." : "This site has no committed images or PDFs."))}</p>}</Show>
        )}>{() => <Banner tone="err" action={<Button on:click={onReload}>Retry</Button>}>{computed(() => (state.value.status === "error" ? state.value.message : ""))}</Banner>}</Show>
      )}>{() => <p role="status">Loading site files…</p>}</Show>
    </div>
    <footer class="sg-assets-library-footer">{computed(() => `${files.value.length} visible · ${total.value} site ${total.value === 1 ? "file" : "files"}${state.value.status === "ready" && state.value.list.truncated ? " (first files only)" : ""} `)}<Button size="sm" on:click={onReload}>Refresh</Button></footer>
  </>;
}

/** Details for one site file: what it is, where the site serves it, and that it is source-owned. */
export function SiteFileInspector({ file, onClose }: { file: SiteFile; onClose(): void }): Child {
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
      <p class="sg-assets-kicker">Source</p>
      <p>Managed in source code. The site's components reference this file by its URL, so it has no Content uses or versions here.</p>
    </div>
  </aside>;
}

export function siteFileCount(state: SiteFilesState): string { return state.status === "ready" ? String(state.list.files.length) : ""; }
