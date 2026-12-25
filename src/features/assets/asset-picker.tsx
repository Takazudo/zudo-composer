import { batch, computed, For, getScope, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import {
  ASSET_ACCEPT, ASSET_MAX_BYTE_LENGTH, ASSET_TYPES, ASSET_UPLOAD_HINT, assetFolderPath, assetKindForMime, compareAssetSummariesNewestFirst,
  type AssetFolder, type AssetProvider, type AssetSummary,
} from "../../assets";
import { ASSET_KIND_LABELS } from "../../assets/model/presentation";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { Rebuild } from "../../components/rebuild";
import { Button, Select } from "../../components/ui";
import type { ContentAssetUse } from "../../content";
import type { ContentAssetPickerRequest } from "../content/asset-use-card";
import { assetTypeLabel, formatBytes, isAssetImage } from "./assets-format";
import { readSelectedAsset, versionedAssetStore } from "./controller";
import { normalizedFilesFromTransfer } from "./upload-input";
import "./asset-picker.css";

const IMAGE_TYPES = ASSET_TYPES.filter((mimeType) => mimeType.startsWith("image/"));
const ORDERS: Readonly<Record<string, { readonly label: string; compare(left: AssetSummary, right: AssetSummary): number }>> = {
  name: { label: "Name", compare: (left, right) => left.fileName.localeCompare(right.fileName) },
  newest: { label: "Newest", compare: compareAssetSummariesNewestFirst },
  size: { label: "File size", compare: (left, right) => right.byteLength - left.byteLength },
};
const EVERYWHERE = "all";
const UNFILED = "unfiled";

const failure = (cause: unknown, otherwise: string) => (cause instanceof Error ? cause.message : otherwise);

/** A fresh use of the file, before the place that shows it says anything about it. */
function freshUse(kind: ContentAssetUse["kind"], providerId: string, file: AssetSummary): ContentAssetUse {
  const asset = { providerId, assetId: file.id, versionId: file.versionId };
  switch (kind) {
    case "image": return { kind, asset, alt: "", decorative: false, caption: "" };
    case "link": return { kind, asset, label: file.fileName };
    case "download": return { kind, asset, label: file.fileName, showSize: true, showType: true };
    case "card": return { kind, asset, title: file.fileName, description: "" };
  }
}

export interface AssetPickerProps extends ContentAssetPickerRequest {
  provider: AssetProvider;
}

/** Chooses one file, or takes a new one from the author's computer. One press uses it. */
export function AssetPicker({ provider, kind, current, intent, title, siteDefault, onSelect, onClose }: AssetPickerProps): Child {
  const scope = getScope();
  const images = kind === "image";
  const things = images ? "images" : "files";
  const store = versionedAssetStore(provider);
  const canUpload = store?.capabilities.replace === true && typeof store.upload === "function";
  const files = signal<readonly AssetSummary[] | null>(null);
  const folders = signal<readonly AssetFolder[]>([]);
  const query = signal("");
  const folder = signal(EVERYWHERE);
  const type = signal(EVERYWHERE);
  const order = signal("name");
  const problem = signal<string | null>(null);
  const busy = signal(false);
  const dropping = signal(false);
  const search: Ref<HTMLInputElement> = { current: null };
  const upload: Ref<HTMLInputElement> = { current: null };
  const gone = () => scope.abortSignal.aborted;

  const readFiles = async () => {
    const [listed, snapshot] = await Promise.all([provider.store.list(), store?.snapshot()]);
    if (gone()) return;
    batch(() => {
      files.value = listed.filter((file) => file.state === "active" && (!images || isAssetImage(file))).map((file) => ({ ...file, url: provider.previewUrl?.(file.url) ?? file.url }));
      folders.value = snapshot?.folders ?? [];
    });
  };
  scope.onActivate(() => {
    void readFiles().catch((cause: unknown) => { if (!gone()) batch(() => { files.value = []; problem.value = failure(cause, "The library could not be read."); }); });
    if (intent === "upload" && canUpload) upload.current?.click();
  });

  /** Tells pictures of the same name apart; without folders, their type and size do. */
  const folderName = (id: string | null) => (images && folders.value.length ? folders.value.find((item) => item.id === id)?.name ?? "Unfiled" : undefined);
  const shown = computed(() => {
    const text = query.value.trim().toLocaleLowerCase();
    const inFolder = (file: AssetSummary) => folder.value === EVERYWHERE || (folder.value === UNFILED ? file.folderId === null : file.folderId === folder.value);
    return (files.value ?? []).filter((file) => inFolder(file)
      && (type.value === EVERYWHERE || assetKindForMime(file.mimeType)?.kind === type.value)
      && `${file.fileName} ${file.note} ${assetTypeLabel(file.mimeType)}`.toLocaleLowerCase().includes(text)).sort(ORDERS[order.value]!.compare);
  });
  const narrowed = computed(() => query.value.trim() !== "" || folder.value !== EVERYWHERE || type.value !== EVERYWHERE);

  const once = async (run: () => Promise<void>, otherwise: string) => {
    if (busy.value) return;
    batch(() => { busy.value = true; problem.value = null; });
    try { await run(); }
    catch (cause) { if (!gone()) problem.value = failure(cause, otherwise); }
    finally { if (!gone()) busy.value = false; }
  };
  const take = async (file: Pick<AssetSummary, "id" | "versionId" | "checksum">) => {
    const latest = await readSelectedAsset(provider, file.id);
    if (gone()) return;
    if (!latest) { await readFiles(); throw new Error("This file is no longer in the library. Choose another one."); }
    if (images && !isAssetImage(latest)) { await readFiles(); throw new Error("This file is no longer an image. Choose another one."); }
    if (latest.versionId !== file.versionId || latest.checksum !== file.checksum) { await readFiles(); throw new Error("This file was replaced just now. Look at the new version, then choose it again."); }
    batch(() => { onSelect(freshUse(kind, provider.descriptor.id, latest)); onClose(); });
  };
  const choose = (file: AssetSummary) => once(() => take(file), "This file could not be used. Try again.");
  const add = (file: File | undefined) => {
    if (!file || !store || !canUpload) return;
    const declared = assetKindForMime(file.type.split(";", 1)[0]!.trim().toLowerCase());
    if (file.size > ASSET_MAX_BYTE_LENGTH) { problem.value = `This file is larger than ${formatBytes(ASSET_MAX_BYTE_LENGTH)}. Choose a smaller one.`; return; }
    if (images && declared && declared.kind !== "image") { problem.value = `Choose an image: ${IMAGE_TYPES.map(assetTypeLabel).join(", ")}.`; return; }
    void once(async () => {
      const target = folder.value === EVERYWHERE || folder.value === UNFILED ? null : folder.value;
      const added = await store.upload(file, { folderId: target });
      if (gone()) return;
      const saved = await readSelectedAsset(provider, added.id);
      if (!gone() && saved) await take(saved);
    }, "This file could not be uploaded. Try again.");
  };

  const carriesFiles = (event: DragEvent) => canUpload && (event.dataTransfer?.types.includes("Files") ?? false);
  return (
    <Dialog open size="picker" class="cms-ui" title={title ?? (images ? "Choose an image" : "Choose a file")} initialFocusRef={search} onClose={onClose}>
      <div class={computed(() => (dropping.value ? "cms-picker cms-picker--drop" : "cms-picker"))}
        on:dragover={(event) => {
          if (!carriesFiles(event)) return;
          event.preventDefault();
          event.dataTransfer!.dropEffect = "copy";
          dropping.value = true;
        }}
        on:dragleave={(event) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) dropping.value = false; }}
        on:drop={(event) => {
          if (!carriesFiles(event)) return;
          event.preventDefault();
          dropping.value = false;
          add(normalizedFilesFromTransfer(event.dataTransfer!)[0]);
        }}
        on:paste={(event) => {
          const pasted = event.clipboardData ? normalizedFilesFromTransfer(event.clipboardData)[0] : undefined;
          if (!pasted || !canUpload) return;
          event.preventDefault();
          add(pasted);
        }}>
        <div class="cms-picker-bar">
          <label class="cms-search">
            <LineIcon name="search" size={16} />
            <input ref={search} type="search" placeholder={`Search ${things}…`} aria-label={`Search ${things}`} autocomplete="off" modelValue={query} />
          </label>
          <Rebuild value={folders}>{(list) => {
            const open = list.filter((item) => item.state === "active").map((item) => ({ id: item.id, name: assetFolderPath(list, item.id).join(" / ") }));
            return open.length ? (
              <Select aria-label="Folder" modelValue={folder}>
                <option value={EVERYWHERE}>All folders</option>
                <option value={UNFILED}>Unfiled</option>
                {open.sort((left, right) => left.name.localeCompare(right.name)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </Select>
            ) : null;
          }}</Rebuild>
          {images ? null : (
            <Select aria-label="File type" modelValue={type}>
              <option value={EVERYWHERE}>All types</option>
              {Object.entries(ASSET_KIND_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select>
          )}
          <Select aria-label="Order" modelValue={order}>{Object.entries(ORDERS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}</Select>
          {canUpload ? (
            <Button variant="primary" disabled={busy} on:click={() => upload.current?.click()}><LineIcon name="upload" size={16} />{computed(() => (busy.value ? "Saving…" : "Upload"))}</Button>
          ) : null}
        </div>
        <Show when={computed(() => problem.value !== null)}>{() => <p class="cms-picker-issue" role="alert">{computed(() => problem.value ?? "")}</p>}</Show>
        <div class="cms-picker-results" role="group" aria-label={images ? "Images" : "Files"}>
          <Show when={computed(() => siteDefault !== undefined && !narrowed.value)}>{() => (
            <button type="button" class="cms-picker-choice" aria-pressed={siteDefault!.chosen} disabled={busy} on:click={() => batch(() => { siteDefault!.onSelect(); onClose(); })}>
              <span class="cms-picker-cover">{siteDefault!.cover()}</span><b>Use site default</b><span>{siteDefault!.name}</span>
              {siteDefault!.chosen ? <LineIcon name="check" size={17} /> : null}
            </button>
          )}</Show>
          <For each={shown} by={(file) => file.id}>{(file) => (
            <Choice file={file} folder={computed(() => folderName(file.value.folderId))} busy={busy}
              chosen={current?.providerId === provider.descriptor.id && current.assetId === file.value.id} onChoose={() => void choose(file.value)} />
          )}</For>
          <Show when={computed(() => shown.value.length === 0 && (narrowed.value || siteDefault === undefined || files.value === null))}>{() => (
            <p role="status">
              {computed(() => (files.value === null ? "Reading the library…" : narrowed.value ? `No matching ${things}.` : `There are no ${things} yet.`))}
              <Show when={narrowed}>{() => (
                <button type="button" class="cms-text-link" on:click={() => { batch(() => { query.value = ""; folder.value = EVERYWHERE; type.value = EVERYWHERE; }); search.current?.focus(); }}>Clear filters</button>
              )}</Show>
            </p>
          )}</Show>
        </div>
        {canUpload ? <>
          <p class="cms-picker-hint"><LineIcon name="upload" size={14} />{`You can also drop or paste ${images ? "an image" : "a file"} here.`}<span>{`${images ? IMAGE_TYPES.map(assetTypeLabel).join(", ") : ASSET_UPLOAD_HINT} · ${formatBytes(ASSET_MAX_BYTE_LENGTH)} per file`}</span></p>
          <input ref={upload} type="file" hidden aria-label="Upload a file" accept={images ? IMAGE_TYPES.join(",") : ASSET_ACCEPT} on:change={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            input.value = "";
            add(file);
          }} />
        </> : null}
      </div>
    </Dialog>
  );
}

function Choice({ file, folder, busy, chosen, onChoose }: {
  file: ReadonlySignal<AssetSummary>; folder: ReadonlySignal<string | undefined>; busy: ReadonlySignal<boolean>; chosen: boolean; onChoose: () => void;
}): Child {
  const facts = computed(() => `${assetTypeLabel(file.value.mimeType)} · ${formatBytes(file.value.byteLength)}`);
  const failed = signal("");
  return (
    <button type="button" class="cms-picker-choice" aria-pressed={chosen} disabled={busy} title={computed(() => `${file.value.fileName} · ${facts.value}`)} on:click={onChoose}>
      <span class="cms-picker-cover">
        <Rebuild value={computed(() => (isAssetImage(file.value) && failed.value !== file.value.url ? file.value.url : ""))}>{(url) => (url
          ? <img src={url} alt="" loading="lazy" on:error={() => { failed.value = url; }} />
          : <span class="cms-picker-symbol"><LineIcon name="file-text" size={32} /><b>{computed(() => assetTypeLabel(file.value.mimeType))}</b></span>
        )}</Rebuild>
      </span>
      <b>{computed(() => file.value.fileName)}</b>
      <span>{computed(() => folder.value ?? facts.value)}</span>
      {chosen ? <LineIcon name="check" size={17} /> : null}
    </button>
  );
}
