import { computed, For, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { ASSET_MAX_BYTE_LENGTH, assetKindForMime } from "../../../assets";
import { LineIcon, type LineIconName } from "../../../components/icons/line-icon";
import { createMenu, Menu, MenuItem } from "../../../components/overlay";
import { memo } from "../../../components/reactive";
import { Button, CountBadge } from "../../../components/ui";
import { fileTypeLabel, formatBytes, formatPixelSize, isAssetImage } from "../../../features/assets/assets-format";
import { isTrashed, placeName, type FileVersion, type LibraryFile, type ProjectFile } from "../../../features/assets/files";
import { FileThumb } from "../../../features/assets/file-thumb";
import { assetMarkdown, isEditableImage } from "../../../features/assets/library";
import { checksumAt } from "../../../features/assets/transfer";
import { Keyed } from "../../../runtime";
import { IconButton } from "../../frame/controls";
import { selects } from "../select-link";
import type { AssetsState } from "./assets-state";
import type { FileUse } from "./file-uses";

interface DetailsProps {
  assets: AssetsState;
  file: ReadonlySignal<ProjectFile>;
}

/** The chosen file: what it is, where it shows and what it was before. */
export function FileDetails({ assets }: { assets: AssetsState }): Child {
  const { library, selected } = assets;
  return (
    <section class="cms-inspector" aria-label="Asset details">
      <Keyed value={selected} by={(file) => file?.key ?? ""}>{(file) => (file.value
        ? <Details assets={assets} file={file as ReadonlySignal<ProjectFile>} />
        : <div class="cms-no-hits"><p>{computed(() => (library.state.value.phase === "reading" ? "Reading the library…" : "Select a file to see its details"))}</p></div>
      )}</Keyed>
    </section>
  );
}

function Details({ assets, file }: DetailsProps): Child {
  const { studio, library, dimensions } = assets;
  const { key, kind } = file.value;
  const image = computed(() => isAssetImage(file.value));
  const viewable = computed(() => file.value.url !== "" && (image.value || file.value.mimeType === "application/pdf"));
  const facts = computed(() => {
    const size = image.value ? dimensions.get(file.value.url) : undefined;
    return [fileTypeLabel(file.value.mimeType, file.value.name), size && formatPixelSize(size), formatBytes(file.value.byteLength)].filter(Boolean).join(" · ");
  });
  const note = computed(() => (file.value.kind === "library" ? file.value.record.note : ""));
  const trashed = computed(() => isTrashed(file.value));
  return <>
    <div class="cms-inspector__head">
      <IconButton class="cms-asset-back" icon="chevron-left" label="Back to assets" onClick={assets.back} />
      <h2>File details</h2><span class="cms-spacer" />
      {kind === "site"
        ? <span class="cms-locked"><LineIcon name="lock-keyhole" size={13} />Site file</span>
        : <Show when={computed(() => !trashed.value)}>{() => <IconButton icon="pencil" label="Edit file details" disabled={computed(() => !library.can("metadata"))} onClick={() => { studio.dialog.value = { kind: "file-details", file: key }; }} />}</Show>}
    </div>
    <div class="cms-scroll">
      <div class="cms-inspector__part">
        <button type="button" class="cms-asset-hero" title="View file" aria-label={computed(() => `View ${file.value.name}`)} disabled={computed(() => !viewable.value)} on:click={() => { studio.dialog.value = { kind: "view-file", file: key }; }}>
          <FileThumb file={file} eager onDecoded={(decoded) => dimensions.record(file.value.url, decoded)} />
          <Show when={viewable}>{() => <LineIcon name="maximize-2" size={17} />}</Show>
        </button>
        <h3>{computed(() => file.value.name)}</h3>
        <p>{facts}</p>
        <p class="cms-asset-place"><LineIcon name="folder" size={14} />{computed(() => placeName(file.value, assets.folders.value))}</p>
        <Show when={computed(() => note.value !== "")}>{() => <p class="cms-asset-note">{note}</p>}</Show>
        <div class="cms-inspector__actions">
          <Button disabled={computed(() => file.value.url === "")} on:click={() => void assets.download(file.value)}><LineIcon name="save" size={15} />Download</Button>
          {kind === "site" ? null : <Show when={trashed} fallback={() => <Button disabled={computed(() => assets.busy.value || !library.can("replace"))} on:click={() => assets.askReplace(file.value as LibraryFile)}><LineIcon name="rotate-ccw" size={15} />Replace</Button>}>{() => (
            <Button disabled={computed(() => assets.busy.value || !library.can("restore"))} on:click={() => void assets.restore([file.value as LibraryFile])}>Restore</Button>
          )}</Show>}
          <Show when={computed(() => !trashed.value)}>{() => <MoreActions assets={assets} file={file} />}</Show>
        </div>
      </div>
      <Uses assets={assets} file={file} />
      <Versions assets={assets} file={file} />
    </div>
  </>;
}

const menuIcon = (name: LineIconName) => () => <LineIcon name={name} size={15} />;
const UseIcon = menuIcon("plus");
const EditIcon = menuIcon("image");
const CopyIcon = menuIcon("copy");
const PickIcon = menuIcon("check");

/** What few authors need for a file that is not in the Trash. */
function MoreActions({ assets, file }: DetailsProps): Child {
  const { studio, library, provider } = assets;
  const { key, kind } = file.value;
  const trigger: Ref<HTMLButtonElement> = { current: null };
  const menu = createMenu(trigger, { align: "end" });
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); studio.frame.notify(`${what} copied`); }
    catch { studio.frame.notify("The browser did not allow copying."); }
  };
  const own = () => (file.value as LibraryFile).record;
  const editable = kind === "library" && isEditableImage(own());
  // Content can only name files of the library, so a site file has to fit in there.
  const usable = computed(() => kind === "library" || (library.canUpload() && assetKindForMime(file.value.mimeType) !== undefined));
  return <>
    <Button iconOnly class="cms-asset-more-actions" aria-label="More file actions" title="More file actions" elementRef={trigger} {...menu.triggerProps}><LineIcon name="ellipsis" size={17} /></Button>
    <Menu controller={menu} label="More file actions">
      <MenuItem icon={UseIcon} disabled={computed(() => !usable.value)} onSelect={() => { studio.dialog.value = { kind: "use-file", file: key }; }}>Use in content…</MenuItem>
      {kind === "library" ? <>
        {isAssetImage(file.value) ? <MenuItem icon={EditIcon} disabled={computed(() => !editable || !library.can("replace") || file.value.url === "")} onSelect={() => { studio.dialog.value = { kind: "edit-image", file: key }; }}>{editable ? "Edit image…" : "GIF editing is not supported"}</MenuItem> : null}
        <MenuItem icon={CopyIcon} onSelect={() => void copy(own().authoringUrl, "Address")}>Copy address</MenuItem>
        <MenuItem icon={CopyIcon} onSelect={() => void copy(assetMarkdown(own(), provider.descriptor.id), "Markdown")}>Copy Markdown</MenuItem>
        <MenuItem icon={CopyIcon} onSelect={() => void copy(own().id, "File ID")}>Copy file ID</MenuItem>
        <MenuItem icon={PickIcon} onSelect={() => { assets.pick([file.value], true); if (studio.frame.singlePane.value) assets.back(); }}>Select several files</MenuItem>
      </> : <MenuItem icon={CopyIcon} onSelect={() => void copy(file.value.url, "Address")}>Copy address</MenuItem>}
    </Menu>
  </>;
}

function Uses({ assets, file }: DetailsProps): Child {
  const uses = memo(() => assets.usesOf(file.value), Object.is);
  const known = computed(() => uses.value ?? []);
  const none = computed(() => {
    if (uses.value) return file.value.kind === "site" ? "No page shows this file. A stylesheet or script may still use it." : "Nothing on the site uses this file.";
    return assets.studio.site.index.value === null ? "Looking for the places that show this file…" : "The site's code may show this file; this editor cannot tell where.";
  });
  return (
    <div class="cms-inspector__part">
      <h3 class="cms-asset-heading">Used in <Show when={computed(() => uses.value !== undefined)}>{() => <CountBadge count={computed(() => known.value.length)} />}</Show></h3>
      <For each={known} by={(use) => use.id}>{(use) => <Use assets={assets} file={file} use={use} />}</For>
      <Show when={computed(() => known.value.length === 0)}>{() => <p>{none}</p>}</Show>
    </div>
  );
}

function Use({ assets, file, use }: DetailsProps & { use: ReadonlySignal<FileUse> }): Child {
  const { studio } = assets;
  const { target } = use.value;
  const href = computed(() => {
    void studio.site.index.value;
    return target.kind === "entry" ? studio.hrefForEntry(target.entry, { fieldId: target.fieldId }) : studio.hrefForPage(target.pathname, { view: target.kind === "metadata" ? "metadata" : "content" });
  });
  /** Only a version that is no longer current is worth a word. */
  const detail = computed(() => {
    const number = use.value.versionId === undefined ? undefined : assets.versionsOf(file.value).find(({ id, current }) => id === use.value.versionId && !current)?.number;
    return number === undefined ? use.value.detail : `${use.value.detail} · Version ${number}`;
  });
  return (
    <a class="cms-inspector__row cms-act" href={href} on:click={selects(() => assets.openUse(file.value, use.value))}>
      <LineIcon name="file" size={16} /><span><b>{computed(() => use.value.title)}</b><span>{detail}</span></span><LineIcon name="chevron-right" size={15} />
    </a>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

function Versions({ assets, file }: DetailsProps): Child {
  const { library } = assets;
  const versions = memo(() => assets.versionsOf(file.value), (left, right) => JSON.stringify(left) === JSON.stringify(right));
  const uses = computed(() => assets.usesOf(file.value));
  const rule = computed(() => {
    if (file.value.kind === "site") return "Managed in source code. You can also select this image for social sharing.";
    if (isTrashed(file.value)) return "Restoring keeps the same file ID and version history.";
    return uses.value?.length ? "Remove all references before moving this file to Trash." : "Replacing a file keeps its ID and previous versions.";
  });
  return (
    <div class="cms-inspector__part">
      <h3 class="cms-asset-heading">Versions <CountBadge count={computed(() => versions.value.length)} /></h3>
      <For each={versions} by={(version) => version.id}>{(version) => <Version assets={assets} file={file} version={version} />}</For>
      <p>{rule}</p>
      {file.value.kind === "site" ? null : (
        <Show when={computed(() => !isTrashed(file.value))}>{() => (
          <Button variant="danger" class="cms-asset-trash" disabled={computed(() => assets.busy.value || uses.value?.length !== 0 || !library.can("trash"))} on:click={() => assets.askTrash([file.value as LibraryFile])}>Move to Trash</Button>
        )}</Show>
      )}
    </div>
  );
}

function Version({ assets, file, version }: DetailsProps & { version: ReadonlySignal<FileVersion> }): Child {
  const { studio } = assets;
  const counted = signal<string | undefined>(undefined);
  const first = version.value;
  // The library knows its checksums; a site file's is worked out from its bytes.
  if (first.checksum === undefined && first.url !== "" && first.byteLength <= ASSET_MAX_BYTE_LENGTH) checksumAt(first.url).then((sum) => { counted.value = sum; }, () => { /* The row does without it. */ });
  const checksum = computed(() => version.value.checksum ?? counted.value);
  const name = computed(() => file.value.name);
  const label = computed(() => (version.value.current ? "current file" : `version ${version.value.number}`));
  const viewable = computed(() => version.value.url !== "" && (isAssetImage(version.value) || version.value.mimeType === "application/pdf"));
  return (
    <div class="cms-asset-version" title={computed(() => `Added ${day.format(new Date(version.value.createdAt))}`)}>
      <button type="button" class="cms-asset-version__thumb" aria-label={computed(() => `View ${label.value}`)} disabled={computed(() => !viewable.value)}
        on:click={() => { studio.dialog.value = { kind: "view-file", file: file.value.key, ...(version.value.current ? {} : { version: version.value.id }) }; }}>
        <FileThumb file={computed(() => ({ name: name.value, mimeType: version.value.mimeType, url: version.value.url }))} />
      </button>
      <div>
        <b>{computed(() => `${version.value.current ? "Current" : "Previous"} · ${formatBytes(version.value.byteLength)}`)}</b>
        <Show when={computed(() => checksum.value !== undefined)}>{() => <code title={computed(() => checksum.value ?? "")}>{computed(() => `SHA-256 · ${checksum.value?.slice(0, 10) ?? ""}`)}</code>}</Show>
      </div>
      <span class="cms-spacer" />
      <IconButton icon="save" label={computed(() => `Download ${label.value}`)} disabled={computed(() => version.value.url === "")} onClick={() => void assets.download(file.value, { url: version.value.url, name: name.value, mimeType: version.value.mimeType })} />
    </div>
  );
}
