import { batch, computed, For, getScope, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { ASSET_ACCEPT, ASSET_TYPES, assetFolderPath, assetKindForMime, summarizeAsset, type AssetFolder, type AssetSummary } from "../../assets";
import { ASSET_KIND_LABELS } from "../../assets/model/presentation";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { Rebuild } from "../../components/rebuild";
import { Button, Select } from "../../components/ui";
import type { ContentAssetPickerRequest } from "../content/asset-use-card";
import { freshUse } from "./asset-use";
import { FILE_LIMIT, FILE_TYPES, fileTypeLabel, formatBytes, IMAGE_TYPES, isAssetImage } from "./assets-format";
import { FileThumb } from "./file-thumb";
import { FILE_ORDERS, listFiles, SCOPE_NAMES, type FileOrder, type FileScope, type ProjectFile } from "./files";
import { readSelectedAsset, takesFiles, type AssetLibrary } from "./library";
import { adoptSiteFile } from "./transfer";
import { normalizedFilesFromTransfer } from "./upload-input";
import "./asset-picker.css";

const NO_FOLDERS: readonly AssetFolder[] = [];
const IMAGE_ACCEPT = ASSET_TYPES.filter((mimeType) => mimeType.startsWith("image/")).join(",");
const ORDERS: readonly FileOrder[] = ["name", "updated", "size"];
const EVERY_TYPE = "all";

export interface AssetPickerProps extends ContentAssetPickerRequest {
  library: AssetLibrary;
  /** Everything the project has; the picker shows what fits. */
  files: ReadonlySignal<readonly ProjectFile[]>;
  /** Reads what changed since the files were last looked at. */
  refresh: () => void;
}

/** Chooses one file, or takes a new one from the author's computer. One press uses it. */
export function AssetPicker({ library, files, refresh, kind, current, intent, title, siteDefault, onSelect, onClose }: AssetPickerProps): Child {
  const scope = getScope();
  const { provider, state } = library;
  const images = kind === "image";
  const things = images ? "images" : "files";
  const uploads = takesFiles(provider);
  const query = signal("");
  const folder = signal<string>("all");
  const type = signal(EVERY_TYPE);
  const order = signal<string>("name");
  const problem = signal<string | null>(null);
  const busy = signal(false);
  const dropping = signal(false);
  const search: Ref<HTMLInputElement> = { current: null };
  const upload: Ref<HTMLInputElement> = { current: null };
  const gone = () => scope.abortSignal.aborted;
  scope.onActivate(() => {
    refresh();
    if (intent === "upload" && uploads) upload.current?.click();
  });

  // A file of the site joins the library when it is chosen, so only what the library takes now is offered.
  const fits = (file: ProjectFile) => (!images || isAssetImage(file)) && (file.kind === "library" || (library.canUpload() && assetKindForMime(file.mimeType) !== undefined));
  const offered = computed(() => files.value.filter(fits));
  const folders = computed(() => state.value.snapshot?.folders ?? NO_FOLDERS);
  const places = computed(() => {
    const own = folders.value.filter((item) => item.state === "active").map(({ id }) => ({ id: `folder:${id}`, name: assetFolderPath(folders.value, id).join(" / ") }));
    const site = offered.value.some((file) => file.kind === "site") ? [{ id: "site", name: SCOPE_NAMES.site! }] : [];
    return [...site, ...own.sort((left, right) => left.name.localeCompare(right.name))];
  });
  /** Tells pictures of the same name apart; without folders, their type and size do. */
  const placeOf = (file: ProjectFile) => {
    if (!images || places.value.length === 0) return undefined;
    return file.kind === "site" ? SCOPE_NAMES.site! : folders.value.find(({ id }) => id === file.record.folderId)?.name ?? SCOPE_NAMES.uploads!;
  };
  const shown = computed(() => listFiles(offered.value, folders.value, { scope: folder.value as FileScope, query: query.value, kind: "all", order: order.value as FileOrder }, () => undefined)
    .filter((file) => type.value === EVERY_TYPE || assetKindForMime(file.mimeType)?.kind === type.value));
  const narrowed = computed(() => query.value.trim() !== "" || folder.value !== "all" || type.value !== EVERY_TYPE);
  const reading = computed(() => state.value.phase === "reading");
  const issue = computed(() => problem.value ?? state.value.problem);

  const once = async (run: () => Promise<Pick<AssetSummary, "id" | "versionId" | "fileName">>) => {
    if (busy.value) return;
    batch(() => { busy.value = true; problem.value = null; });
    try {
      const file = await run();
      if (!gone()) batch(() => { onSelect(freshUse(kind, provider.descriptor.id, file)); onClose(); });
    } catch (cause) { if (!gone()) problem.value = cause instanceof Error ? cause.message : "It did not work. Try again."; }
    finally { if (!gone()) busy.value = false; }
  };
  /** The file, if it is still what the author sees here. */
  const asShown = async (file: AssetSummary) => {
    const latest = await readSelectedAsset(provider, file.id);
    if (latest?.versionId === file.versionId) return latest;
    await library.refresh();
    if (!latest) throw new Error("This file is no longer in the library. Choose another one.");
    throw new Error(images && !isAssetImage(latest) ? "This file is no longer an image. Choose another one." : "This file was replaced just now. Look at the new version, then choose it again.");
  };
  const choose = (file: ProjectFile) => once(() => (file.kind === "library" ? asShown(file.record) : adoptSiteFile({ list: async () => state.value.records, upload: library.upload }, file)));
  const add = (file: File | undefined) => {
    if (!file || !uploads) return;
    const declared = assetKindForMime(file.type.split(";", 1)[0]!.trim().toLowerCase());
    if (images && declared && declared.kind !== "image") { problem.value = `Choose an image: ${IMAGE_TYPES}.`; return; }
    void once(async () => {
      const added = summarizeAsset(await library.upload(file, folder.value.startsWith("folder:") ? folder.value.slice(7) : null));
      if (images && !isAssetImage(added)) throw new Error(`This file is in the library now, but it is no image. Choose an image: ${IMAGE_TYPES}.`);
      return added;
    });
  };

  const carriesFiles = (event: DragEvent) => uploads && (event.dataTransfer?.types.includes("Files") ?? false);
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
          if (!pasted || !uploads) return;
          event.preventDefault();
          add(pasted);
        }}>
        <div class="cms-picker-bar">
          <label class="cms-search">
            <LineIcon name="search" size={16} />
            <input ref={search} type="search" placeholder={`Search ${things}…`} aria-label={`Search ${things}`} autocomplete="off" modelValue={query} />
          </label>
          <Rebuild value={places}>{(list) => (list.length ? (
            <Select aria-label="Folder" modelValue={folder}>
              <option value="all">All folders</option>
              <option value="uploads">{SCOPE_NAMES.uploads}</option>
              {list.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </Select>
          ) : null)}</Rebuild>
          {images ? null : (
            <Select aria-label="File type" modelValue={type}>
              <option value={EVERY_TYPE}>All types</option>
              {Object.entries(ASSET_KIND_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select>
          )}
          <Select aria-label="Order" modelValue={order}>{ORDERS.map((id) => <option key={id} value={id}>{FILE_ORDERS[id]}</option>)}</Select>
          {uploads ? (
            <Button variant="primary" disabled={computed(() => busy.value || !library.canUpload())} on:click={() => upload.current?.click()}><LineIcon name="upload" size={16} />{computed(() => (busy.value ? "Saving…" : "Upload"))}</Button>
          ) : null}
        </div>
        <Show when={computed(() => issue.value !== null)}>{() => <p class="cms-picker-issue" role="alert">{computed(() => issue.value ?? "")}</p>}</Show>
        <div class="cms-picker-results" role="group" aria-label={images ? "Images" : "Files"}>
          <Show when={computed(() => siteDefault !== undefined && !narrowed.value)}>{() => (
            <button type="button" class="cms-picker-choice" aria-pressed={siteDefault!.chosen} disabled={busy} on:click={() => batch(() => { siteDefault!.onSelect(); onClose(); })}>
              <span class="cms-picker-cover">{siteDefault!.cover()}</span><b>{siteDefault!.label ?? "Use site default"}</b><span>{siteDefault!.name}</span>
              {siteDefault!.chosen ? <LineIcon name="check" size={17} /> : null}
            </button>
          )}</Show>
          <For each={shown} by={(file) => file.key}>{(file) => (
            <Choice file={file} place={computed(() => placeOf(file.value))} busy={busy}
              chosen={file.value.kind === "library" && current?.providerId === provider.descriptor.id && current.assetId === file.value.record.id} onChoose={() => void choose(file.value)} />
          )}</For>
          <Show when={computed(() => shown.value.length === 0 && (narrowed.value || siteDefault === undefined || reading.value))}>{() => (
            <p role="status">
              {computed(() => (reading.value ? "Reading the library…" : narrowed.value ? `No matching ${things}.` : `There are no ${things} yet.`))}
              <Show when={narrowed}>{() => (
                <button type="button" class="cms-text-link" on:click={() => { batch(() => { query.value = ""; folder.value = "all"; type.value = EVERY_TYPE; }); search.current?.focus(); }}>Clear filters</button>
              )}</Show>
            </p>
          )}</Show>
        </div>
        {uploads ? <>
          <p class="cms-picker-hint"><LineIcon name="upload" size={14} />{`You can also drop or paste ${images ? "an image" : "a file"} here.`}<span>{`${images ? IMAGE_TYPES : FILE_TYPES} · ${FILE_LIMIT} per file`}</span></p>
          <input ref={upload} type="file" hidden aria-label="Upload a file" accept={images ? IMAGE_ACCEPT : ASSET_ACCEPT} on:change={(event) => {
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

function Choice({ file, place, busy, chosen, onChoose }: {
  file: ReadonlySignal<ProjectFile>; place: ReadonlySignal<string | undefined>; busy: ReadonlySignal<boolean>; chosen: boolean; onChoose: () => void;
}): Child {
  const facts = computed(() => `${fileTypeLabel(file.value.mimeType, file.value.name)} · ${formatBytes(file.value.byteLength)}`);
  return (
    <button type="button" class="cms-picker-choice" aria-pressed={chosen} disabled={busy} title={computed(() => `${file.value.name} · ${facts.value}`)} on:click={onChoose}>
      <span class="cms-picker-cover"><FileThumb file={file} /></span>
      <b>{computed(() => file.value.name)}</b>
      <span>{computed(() => place.value ?? facts.value)}</span>
      {chosen ? <LineIcon name="check" size={17} /> : null}
    </button>
  );
}
