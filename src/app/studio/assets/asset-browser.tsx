import { computed, For, getScope, Show, signal, type Child, type ReadonlySignal, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import { ASSET_ACCEPT, assetFolderPath, type AssetFolder } from "../../../assets";
import { LineIcon, type LineIconName } from "../../../components/icons/line-icon";
import { createMenu, layerOpen, Menu, MenuItem } from "../../../components/overlay";
import { memo, type MaybeSignal } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import { Button, Checkbox, CountBadge, SegmentedControl, Select } from "../../../components/ui";
import { FILE_LIMIT, fileTypeLabel, formatBytes } from "../../../features/assets/assets-format";
import { FILE_ORDERS, subfolders, type FileKind, type FileOrder, type ProjectFile } from "../../../features/assets/files";
import { FileThumb } from "../../../features/assets/file-thumb";
import { normalizedClipboardFiles, normalizedFilesFromTransfer } from "../../../features/assets/upload-input";
import { SearchField } from "../rail";
import type { AssetsState, FileView } from "./assets-state";
import { FileDetails } from "./file-details";
import "./assets.css";

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;
const KINDS: readonly (readonly [FileKind, string])[] = [["all", "All"], ["images", "Images"], ["files", "Files"]];
const VIEWS: readonly { value: FileView; ariaLabel: string; icon: () => Child }[] = [
  { value: "grid", ariaLabel: "Grid view", icon: () => <LineIcon name="grip" size={17} /> },
  { value: "list", ariaLabel: "List view", icon: () => <LineIcon name="list" size={17} /> },
];

/** The open list of files and, beside it, the one chosen from it. */
export function AssetBrowser({ assets }: { assets: AssetsState }): Child {
  const { frame } = assets.studio;
  const scope = getScope();
  const receiving = signal(false);
  const screen: Ref<HTMLDivElement> = { current: null };
  const list: Ref<HTMLDivElement> = { current: null };
  scope.onActivate(() => receiveFiles(assets, receiving));

  let where = assets.where.value;
  let inspecting = assets.details.value;
  scope.onActivate(() => { list.current!.scrollTop = assets.scrolled.current; });
  scope.effect(() => {
    if (assets.where.value === where) return;
    where = assets.where.value;
    if (list.current) list.current.scrollTop = 0;
  });
  // One pane at a time: the focus goes along with the pane.
  scope.effect(() => {
    if (assets.details.value === inspecting) return;
    inspecting = assets.details.value;
    if (!frame.singlePane.value) return;
    const target = inspecting ? ".cms-asset-back" : '.cms-asset-tile[aria-pressed="true"]';
    requestAnimationFrame(() => {
      if (!inspecting && list.current) list.current.scrollTop = assets.scrolled.current;
      screen.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    });
  });

  return (
    <div class="cms-asset-screen" ref={screen}>
      <Notices assets={assets} />
      <div class={computed(() => (assets.details.value ? "cms-asset-view cms-asset-view--inspect" : "cms-asset-view"))}>
        <section class={computed(() => ["cms-media", receiving.value && "cms-media--receiving", assets.picking.value && "cms-media--picking"].filter(Boolean).join(" "))} aria-label="Files">
          <div class="cms-asset-bar">
            <SearchField value={assets.query} label="Search assets" placeholder="Search assets…" clearLabel="Clear search" />
            <Select aria-label="Sort assets" modelValue={assets.order as Signal<string>}>
              {(Object.entries(FILE_ORDERS) as [FileOrder, string][]).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select>
            <SegmentedControl label="View" mode="pressed" class="cms-seg--devices" options={VIEWS} value={assets.view} onChange={(view) => { assets.view.value = view; }} />
          </div>
          <div class="cms-asset-body cms-scroll" ref={list} on:scroll={(event) => { assets.scrolled.current = event.currentTarget.scrollTop; }}>
            <div class="cms-asset-head">
              <h2>{assets.title}</h2><CountBadge count={computed(() => assets.rows.value.length)} />
              <FolderActions assets={assets} />
              <span class="cms-spacer" />
              <div class="cms-asset-kinds" role="group" aria-label="Kind of file">
                {KINDS.map(([kind, label]) => <button key={kind} type="button" aria-pressed={computed(() => assets.kind.value === kind)} on:click={() => { assets.kind.value = kind; }}>{label}</button>)}
              </div>
            </div>
            <div class={computed(() => `cms-media-files cms-media-files--${assets.view.value}`)}>
              <For each={assets.rows} by={(file) => file.key}>{(file) => <Tile assets={assets} file={file} />}</For>
              <NoFiles assets={assets} />
            </div>
            <TrashedFolders assets={assets} />
            <Show when={computed(() => assets.where.value === "site" && assets.siteFiles.value.truncated)}>{() => <p class="cms-asset-more">Only the first files of the site are listed.</p>}</Show>
          </div>
          <Foot assets={assets} />
        </section>
        <FileDetails assets={assets} />
      </div>
      <input ref={assets.uploadInput} type="file" hidden multiple accept={ASSET_ACCEPT} aria-label="Upload files" on:change={(event) => assets.add(taken(event.currentTarget))} />
      <input ref={assets.replaceInput} type="file" hidden aria-label="Replacement file" on:change={(event) => { const [file] = taken(event.currentTarget); if (file) void assets.replace(file); }} />
    </div>
  );
}

/** Empties the control too, so the same file can be chosen again. */
function taken(input: HTMLInputElement): readonly File[] {
  const files = Array.from(input.files ?? []);
  input.value = "";
  return files;
}

/** Files dropped or pasted anywhere join the open folder, unless a dialog is open. */
function receiveFiles(assets: AssetsState, receiving: Signal<boolean>): () => void {
  const onDrag = (event: DragEvent) => {
    const { dataTransfer } = event;
    if (event.defaultPrevented || !dataTransfer?.types.includes("Files")) return;
    // Left alone, the browser would open the file in place of the editor.
    event.preventDefault();
    const welcome = !layerOpen() && assets.library.canUpload();
    dataTransfer.dropEffect = welcome ? "copy" : "none";
    receiving.value = welcome && event.type === "dragover";
    if (welcome && event.type === "drop") assets.add(normalizedFilesFromTransfer(dataTransfer));
  };
  const onLeave = (event: DragEvent) => { if (event.relatedTarget === null) receiving.value = false; };
  const onPaste = (event: ClipboardEvent) => {
    if (event.defaultPrevented || layerOpen() || !event.clipboardData) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]")) return;
    const files = normalizedClipboardFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    assets.add(files);
  };
  window.addEventListener("dragover", onDrag);
  window.addEventListener("drop", onDrag);
  window.addEventListener("dragleave", onLeave);
  window.addEventListener("paste", onPaste);
  return () => {
    window.removeEventListener("dragover", onDrag);
    window.removeEventListener("drop", onDrag);
    window.removeEventListener("dragleave", onLeave);
    window.removeEventListener("paste", onPaste);
  };
}

function Tile({ assets, file }: { assets: AssetsState; file: ReadonlySignal<ProjectFile> }): Child {
  const { key, kind } = file.value;
  const name = computed(() => file.value.name);
  const marked = computed(() => assets.picked.value.some((candidate) => candidate.key === key));
  return (
    <div class="cms-asset-cell">
      <button type="button" class="cms-asset-tile" title={name}
        aria-pressed={computed(() => (assets.picking.value ? marked.value : assets.selected.value?.key === key))}
        on:click={() => { if (assets.picking.value) assets.pick([file.value], !marked.value); else assets.select(key); }}>
        <span class="cms-asset-thumb"><FileThumb file={file} onDecoded={(image) => assets.dimensions.record(file.value.url, image)} /></span>
        <span class="cms-asset-desc"><b>{name}</b><span>{computed(() => `${fileTypeLabel(file.value.mimeType, file.value.name)} · ${formatBytes(file.value.byteLength)}`)}</span></span>
        <Usage assets={assets} file={file} />
      </button>
      {kind === "library" ? <Checkbox class="cms-asset-tick" aria-label={computed(() => `Select ${name.value}`)} checked={marked} onCheckedChange={(on) => assets.pick([file.value], on)} /> : null}
    </div>
  );
}

/** How many places show the file. Nothing until that is known. */
function Usage({ assets, file }: { assets: AssetsState; file: ReadonlySignal<ProjectFile> }): Child {
  const amount = memo(() => assets.usesOf(file.value)?.length);
  const label = computed(() => (amount.value ? String(amount.value) : file.value.kind === "site" ? "Site file" : amount.value === 0 ? "Unused" : ""));
  return (
    <Show when={computed(() => label.value !== "")}>{() => (
      <span class="cms-asset-usage" title={computed(() => (amount.value === undefined ? null : count(amount.value, "use")))}>
        <Show when={computed(() => Boolean(amount.value))}>{() => <LineIcon name="link-2" size={14} />}</Show>
        {label}
        <Show when={computed(() => Boolean(amount.value))}>{() => <span class="cms-sr-only">{computed(() => (amount.value === 1 ? " use" : " uses"))}</span>}</Show>
      </span>
    )}</Show>
  );
}

function NoFiles({ assets }: { assets: AssetsState }): Child {
  const { rows, narrowed, where, library } = assets;
  const text = computed(() => {
    if (library.state.value.phase === "reading") return "Reading the library…";
    if (where.value === "trash" && !narrowed.value) return "Trash is empty";
    return narrowed.value || where.value === "used" || where.value === "unused" ? "No matching assets" : "No files here yet";
  });
  const empty = computed(() => rows.value.length === 0 && (where.value !== "trash" || narrowed.value || trashed(assets).length === 0));
  return (
    <Show when={empty}>{() => (
      <div class="cms-no-hits" role="status">
        <p>{text}</p>
        <Show when={narrowed}>{() => <button type="button" class="cms-text-link" on:click={assets.clearFilters}>Clear filters</button>}</Show>
      </div>
    )}</Show>
  );
}

const trashed = (assets: AssetsState) => assets.folders.value.filter((folder) => folder.state === "trash");

function TrashedFolders({ assets }: { assets: AssetsState }): Child {
  const folders = memo(() => (assets.where.value === "trash" && !assets.narrowed.value ? trashed(assets) : []));
  return (
    <Show when={computed(() => folders.value.length > 0)}>{() => (
      <section class="cms-trashed-folders">
        <h3>Folders</h3>
        <For each={folders} by={(folder) => folder.id}>{(folder) => (
          <div class="cms-trashed-folder">
            <LineIcon name="folder" size={16} /><span>{computed(() => assetFolderPath(assets.folders.value, folder.value.id).join(" / ") || folder.value.name)}</span>
            <Button size="sm" disabled={computed(() => assets.busy.value || !assets.library.can("restore"))} on:click={() => void assets.restoreFolder(folder.value)}>Restore <span class="cms-sr-only">{computed(() => folder.value.name)}</span></Button>
          </div>
        )}</For>
      </section>
    )}</Show>
  );
}

const menuIcon = (name: LineIconName) => () => <LineIcon name={name} size={15} />;
const RenameIcon = menuIcon("pencil");
const InsideIcon = menuIcon("plus");
const TrashIcon = menuIcon("archive");

/** What can be done with the folder whose files are listed. */
function FolderActions({ assets }: { assets: AssetsState }): Child {
  const { studio, library, where } = assets;
  const folder = memo((): AssetFolder | null => (where.value.startsWith("folder:") && library.can("folders") ? assets.folders.value.find(({ id }) => id === where.value.slice(7)) ?? null : null));
  const holds = computed(() => folder.value !== null && (assets.files.value.some((file) => file.kind === "library" && file.record.folderId === folder.value!.id && file.record.state === "active") || subfolders(assets.folders.value, folder.value.id).length > 0));
  const trigger: Ref<HTMLButtonElement> = { current: null };
  const menu = createMenu(trigger, { align: "start" });
  return (
    <Show when={computed(() => folder.value !== null)}>{() => <>
      <button type="button" class="cms-icon-btn" aria-label="Folder actions" title="Folder actions" ref={trigger} {...menu.triggerProps}><LineIcon name="ellipsis" size={17} /></button>
      <Menu controller={menu} label="Folder actions">
        <MenuItem icon={RenameIcon} onSelect={() => { studio.dialog.value = { kind: "folder", folder: folder.value!.id }; }}>Rename or move…</MenuItem>
        <MenuItem icon={InsideIcon} onSelect={() => { studio.dialog.value = { kind: "folder", parent: folder.value!.id }; }}>New folder inside…</MenuItem>
        <MenuItem icon={TrashIcon} tone="danger" disabled={holds} onSelect={() => assets.askTrashFolder(folder.value!)}>{computed(() => (holds.value ? "Move to Trash (empty it first)" : "Move folder to Trash"))}</MenuItem>
      </Menu>
    </>}</Show>
  );
}

/** The row under the files: how to add some, how far they are, or what to do with those picked. */
function Foot({ assets }: { assets: AssetsState }): Child {
  const { studio, library, uploads } = assets;
  const saving = computed(() => { const now = uploads.progress.value; return now ? `Saving ${now.at} of ${count(now.of, "file")}…` : ""; });
  const open = computed(() => library.canUpload() || library.state.value.phase !== "ready" || library.state.value.busy);
  return (
    <div class={computed(() => (assets.picking.value ? "cms-upload-hint cms-upload-hint--picking" : "cms-upload-hint"))}>
      <Show when={assets.picking} fallback={() => <>
        <LineIcon name={computed((): LineIconName => (open.value ? "upload" : "lock-keyhole"))} size={16} />
        <Show when={open} fallback={() => <span>Files can only be looked at here.</span>}>{() => <>
          <span role="status">{saving}</span>
          <Show when={computed(() => saving.value === "")}>{() => <><span>Drop files here or</span><button type="button" class="cms-text-link" on:click={assets.browse}>browse</button></>}</Show>
          <span class="cms-spacer" />
          <span title={studio.hostedDemo ? "Files you add stay in this browser." : "Files you add are saved in this project."}>{`Local · ${FILE_LIMIT} per file`}</span>
        </>}</Show>
      </>}>{() => <Picked assets={assets} />}</Show>
    </div>
  );
}

function Picked({ assets }: { assets: AssetsState }): Child {
  const { studio, library, picked, rows } = assets;
  const own = computed(() => rows.value.filter((file) => file.kind === "library"));
  const idle = (change: "metadata" | "trash" | "restore") => computed(() => assets.busy.value || !library.can(change));
  const used = computed(() => picked.value.some((file) => assets.usesOf(file)?.length !== 0));
  const inTrash = computed(() => assets.where.value === "trash");
  const [noMove, noTrash, noRestore] = [idle("metadata"), idle("trash"), idle("restore")];
  const none = computed(() => picked.value.length === 0);
  return <>
    <span role="status">{computed(() => (none.value ? "Choose files" : `${picked.value.length} selected`))}</span>
    <Show when={inTrash} fallback={() => <>
      <Button size="sm" disabled={computed(() => none.value || noMove.value)} on:click={() => { studio.dialog.value = { kind: "move-files", files: picked.value.map(({ key }) => key) }; }}><LineIcon name="folder" size={14} />Move to…</Button>
      <Button size="sm" variant="danger" disabled={computed(() => none.value || used.value || noTrash.value)} title={computed(() => (used.value ? "Some of these files are in use." : null))} on:click={() => assets.askTrash(picked.value)}>Move to Trash</Button>
    </>}>{() => <Button size="sm" disabled={computed(() => none.value || noRestore.value)} on:click={() => void assets.restore(picked.value)}>Restore</Button>}</Show>
    <span class="cms-spacer" />
    <Show when={computed(() => picked.value.length < own.value.length)}>{() => <button type="button" class="cms-text-link" on:click={() => assets.pick(own.value, true)}>Select all</button>}</Show>
    <button type="button" class="cms-text-link" on:click={assets.stopPicking}>Clear</button>
  </>;
}

function NoticeRow({ text, detail, children }: { text: MaybeSignal<string>; detail?: string | undefined; children: Child }): Child {
  return <div class="cms-app__alert cms-asset-notice" role="alert"><LineIcon name="circle-alert" size={16} /><p>{text}{detail ? <code>{detail}</code> : null}</p>{children}</div>;
}

const Answer = ({ label, run }: { label: string; run: () => void }): Child => <button type="button" class="cms-text-link" on:click={run}>{label}</button>;

/** What went wrong and what helps, above everything it concerns. */
function Notices({ assets }: { assets: AssetsState }): Child {
  const { library, uploads, siteFiles, problem } = assets;
  const trouble = memo((): { readonly text: string; readonly detail?: string; readonly unsure?: boolean } | null => {
    const { phase, problem: reason, uncertain, busy } = library.state.value;
    if (phase === "recovery") return { text: "The library needs a repair before anything in it can change. No file was lost.", ...(reason ? { detail: reason } : {}) };
    if (uncertain && !busy) return { text: "It is not certain whether the last change was saved.", unsure: true };
    return reason !== null && phase !== "reading" ? { text: reason } : null;
  });
  const check = () => { library.check().catch(() => { /* The reason shows in the library's own state. */ }); };
  return <>
    <Rebuild value={trouble}>{(now) => (now ? <NoticeRow text={now.text} detail={now.detail}>{now.unsure ? <Answer label="Check again" run={check} /> : <Answer label="Try again" run={assets.refresh} />}</NoticeRow> : null)}</Rebuild>
    <Show when={computed(() => siteFiles.value.status === "failed")}>{() => <NoticeRow text="The site's own files could not be read."><Answer label="Try again" run={assets.refresh} /></NoticeRow>}</Show>
    <Show when={computed(() => problem.value !== null)}>{() => <NoticeRow text={computed(() => problem.value ?? "")}><Answer label="Dismiss" run={() => { problem.value = null; }} /></NoticeRow>}</Show>
    <For each={uploads.failed} by={(item) => item.id}>{({ value: { id, name, reason, again } }) => (
      <NoticeRow text={`${name}: ${reason}`}>
        {again ? <Answer label="Try again" run={() => uploads.retry(id)} /> : null}
        <Answer label="Dismiss" run={() => uploads.dismiss(id)} />
      </NoticeRow>
    )}</For>
  </>;
}
