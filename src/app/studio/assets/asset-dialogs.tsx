import { computed, For, Show, signal, type Child, type ReadonlySignal, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import type { AssetFolder, AssetFolderPatch } from "../../../assets";
import { LineIcon } from "../../../components/icons/line-icon";
import { Dialog } from "../../../components/overlay";
import { memo } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import { Button, Field, Input, Select, Textarea } from "../../../components/ui";
import { createDomId } from "../../../components/use-dom-id";
import { isAssetImage } from "../../../features/assets/assets-format";
import { folderRows, subfolders, type ProjectFile } from "../../../features/assets/files";
import { ImageEditorDialog } from "../../../features/assets/image-editor-dialog";
import type { ActionResult } from "../entry-actions";
import { SearchField } from "../rail";
import { typeIcon } from "../type-list";
import type { AssetsState } from "./assets-state";
import { contentSlots, type ContentSlot } from "./content-slots";

interface FileDialogProps {
  assets: AssetsState;
  file: string;
  onClose: () => void;
}

const named = (assets: AssetsState, key: string) => assets.files.value.find((file) => file.key === key);
const owned = (assets: AssetsState, key: string) => { const file = named(assets, key); return file?.kind === "library" ? file : undefined; };
const attempt = (run: () => Promise<unknown>): ActionResult => run().then(() => null, (cause: unknown) => (cause instanceof Error ? cause.message : "It did not work. Try again."));

/** A dialog that writes something. It stays open, and says why, until that worked. */
function FormDialog({ title, action, first, onSubmit, onClose, children }: { title: string; action: string; first?: Ref<HTMLInputElement>; onSubmit: () => ActionResult; onClose: () => void; children: Child }): Child {
  const id = `cms-form-${createDomId()}`;
  const busy = signal(false);
  const refused = signal<string | null>(null);
  const leave = () => { if (!busy.value) onClose(); };
  const submit = async () => {
    if (busy.value) return;
    busy.value = true;
    refused.value = null;
    const reason = await onSubmit();
    busy.value = false;
    if (reason === null) onClose(); else refused.value = reason;
  };
  return (
    <Dialog open class="cms-ui" title={title} dismissOnBackdrop={false} onClose={leave} {...(first ? { initialFocusRef: first } : {})} footer={<>
      <Button on:click={leave}>Cancel</Button>
      <Button variant="primary" type="submit" form={id} busy={busy}>{action}</Button>
    </>}>
      <form class="cms-file-form" id={id} on:submit={(event) => { event.preventDefault(); void submit(); }}>
        {children}
        <Show when={computed(() => refused.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => refused.value ?? "")}</p>}</Show>
      </form>
    </Dialog>
  );
}

function FolderSelect({ label, none, folders, value, without }: { label: string; none: string; folders: readonly AssetFolder[]; value: Signal<string>; without?: string | undefined }): Child {
  const rows = folderRows(folders);
  const start = rows.findIndex(({ folder }) => folder.id === without);
  const end = start < 0 ? -1 : rows.findIndex(({ depth }, at) => at > start && depth <= rows[start]!.depth);
  // A folder cannot go into itself, nor into one it holds.
  const open = start < 0 ? rows : [...rows.slice(0, start), ...(end < 0 ? [] : rows.slice(end))];
  return (
    <Field label={label}>{(field) => (
      <Select field={field} modelValue={value}>
        <option value="">{none}</option>
        {open.map(({ folder, depth }) => <option key={folder.id} value={folder.id}>{`${"\u00a0\u00a0".repeat(depth)}${folder.name}`}</option>)}
      </Select>
    )}</Field>
  );
}

/** The name, the folder and the note of a file. */
export function FileDetailsDialog({ assets, file: key, onClose }: FileDialogProps): Child {
  const file = owned(assets, key);
  if (!file) return null;
  const { record } = file;
  const { folders } = assets;
  const first: Ref<HTMLInputElement> = { current: null };
  const name = signal(record.fileName), folder = signal(record.folderId ?? ""), note = signal(record.note);
  const save = () => {
    const patch = {
      ...(name.value.trim() === record.fileName ? {} : { fileName: name.value.trim() }),
      ...((folder.value || null) === record.folderId ? {} : { folderId: folder.value || null }),
      ...(note.value.trim() === record.note ? {} : { note: note.value.trim() }),
    };
    return attempt(async () => {
      if (Object.keys(patch).length === 0) return;
      // Someone else may have changed the file since the dialog opened; what was typed here goes on top.
      await assets.library.updateDetails(owned(assets, key)?.record ?? record, patch);
      if ("folderId" in patch) assets.reveal(key);
    });
  };
  return (
    <FormDialog title="Edit file details" action="Save details" first={first} onSubmit={save} onClose={onClose}>
      <Field label="File name">{(field) => <Input field={field} elementRef={first} modelValue={name} required maxlength={255} autocomplete="off" />}</Field>
      <FolderSelect label="Folder" none="Unfiled" folders={folders.value} value={folder} />
      <Field label="Internal note">{(field) => <Textarea field={field} modelValue={note} rows={2} maxlength={Math.max(600, record.note.length)} placeholder="Describe this file for other editors" />}</Field>
    </FormDialog>
  );
}

/** A new folder, or the name and the place of one there is. */
export function FolderDialog({ assets, folder: id, parent, onClose }: { assets: AssetsState; folder?: string | undefined; parent?: string | undefined; onClose: () => void }): Child {
  const { library } = assets;
  const folders = assets.folders.value;
  const folder = folders.find((candidate) => candidate.id === id);
  if (id !== undefined && !folder) return null;
  const first: Ref<HTMLInputElement> = { current: null };
  const name = signal(folder?.name ?? "");
  const inside = signal(folder ? folder.parentId ?? "" : parent ?? "");
  const beside = (all: readonly AssetFolder[], parentId: string) => subfolders(all, parentId || null).filter((candidate) => candidate.id !== id);
  /** The folder this one comes after inside `parentId`, or nothing where it is the first. */
  const previous = (parentId: string) => {
    const others = beside(folders, parentId);
    const at = folder && parentId === (folder.parentId ?? "") ? subfolders(folders, folder.parentId).indexOf(folder) : others.length;
    return others[at - 1]?.id ?? "";
  };
  const position = signal(previous(inside.value));
  const save = () => attempt(async () => {
    const parentId = inside.value || null;
    if (!folder) { assets.openScope(`folder:${(await library.createFolder(name.value.trim(), parentId)).id}`); return; }
    // Someone else may have changed the folders since the dialog opened; what was chosen here goes on top.
    const now = assets.folders.value;
    const patch: AssetFolderPatch = {
      ...(name.value.trim() === folder.name ? {} : { name: name.value.trim() }),
      ...(parentId === folder.parentId ? {} : { parentId }),
      ...(parentId === folder.parentId && position.value === previous(inside.value) ? {} : { index: beside(now, inside.value).findIndex((candidate) => candidate.id === position.value) + 1 }),
    };
    if (Object.keys(patch).length > 0) await library.updateFolder(now.find((candidate) => candidate.id === id) ?? folder, patch);
  });
  return (
    <FormDialog title={folder ? "Edit folder" : "New folder"} action={folder ? "Save folder" : "Create folder"} first={first} onSubmit={save} onClose={onClose}>
      <Field label="Folder name">{(field) => <Input field={field} elementRef={first} modelValue={name} required maxlength={Math.max(64, name.value.length)} autocomplete="off" />}</Field>
      {folders.some((candidate) => candidate.state === "active" && candidate.id !== id) ? <FolderSelect label="Inside" none="No other folder" folders={folders} value={inside} without={id} /> : null}
      {folder ? <Rebuild value={memo(() => inside.value)}>{(parentId) => {
        const others = beside(folders, parentId);
        position.value = previous(parentId);
        return others.length === 0 ? null : (
          <Field label="Position">{(field) => (
            <Select field={field} modelValue={position}>
              <option value="">First</option>
              {others.map((other) => <option key={other.id} value={other.id}>{`After ${other.name}`}</option>)}
            </Select>
          )}</Field>
        );
      }}</Rebuild> : null}
    </FormDialog>
  );
}

export function MoveFilesDialog({ assets, files: keys, onClose }: { assets: AssetsState; files: readonly string[]; onClose: () => void }): Child {
  const files = keys.flatMap((key) => owned(assets, key) ?? []);
  if (files.length === 0) return null;
  const folder = signal(files[0]!.record.folderId ?? "");
  const save = () => attempt(async () => {
    const target = folder.value || null;
    // An earlier try may have moved some of them already.
    const left = files.map(({ key, record }) => owned(assets, key)?.record ?? record).filter(({ folderId }) => folderId !== target);
    if (left.length > 0) await assets.library.move(left, target);
    assets.reveal(files[0]!.key);
  });
  return (
    <FormDialog title={files.length === 1 ? "Move file" : `Move ${files.length} files`} action="Move" onSubmit={save} onClose={onClose}>
      <FolderSelect label="Folder" none="Unfiled" folders={assets.folders.value} value={folder} />
    </FormDialog>
  );
}

/** The file at the size of the window, or one of its earlier versions. */
export function ViewFileDialog({ assets, file: key, version: id, onClose }: FileDialogProps & { version?: string | undefined }): Child {
  const file = named(assets, key);
  const version = file && assets.versionsOf(file).find((candidate) => (id === undefined ? candidate.current : candidate.id === id));
  if (!version) return null;
  const image = isAssetImage(version);
  return (
    <Dialog open size="zoom" class="cms-ui" title={version.current ? file.name : `${file.name} · Version ${version.number}`} onClose={onClose}
      {...(image && version.current ? {} : { footer: <a class="cms-act cms-btn" href={version.url} target="_blank" rel="noreferrer"><LineIcon name="external-link" size={15} />Open in a new tab</a> })}>
      {image ? <img src={version.url} alt={file.name} /> : <iframe class="cms-document-view" src={version.url} title={file.name} />}
    </Dialog>
  );
}

export function EditImageDialog({ assets, file: key, onClose }: FileDialogProps): Child {
  const file = owned(assets, key);
  if (!file) return null;
  const { previewUrl } = assets.provider;
  return <ImageEditorDialog record={file.record} dimensions={assets.dimensions} {...(previewUrl ? { previewUrl } : {})} canSaveCopy onSave={(image, mode) => assets.saveEdited(file, image, mode)} onClose={onClose} />;
}

/** The places in Content that can show the file. The one picked opens with the file in it, not saved yet. */
export function UseFileDialog({ assets, file: key, onClose }: FileDialogProps): Child {
  const { site } = assets.studio;
  const file = named(assets, key);
  if (!file) return null;
  const search: Ref<HTMLInputElement> = { current: null };
  const query = signal("");
  const busy = signal(false);
  const refused = signal<string | null>(null);
  const slots = memo(() => (site.index.value ? contentSlots(site.index.value, isAssetImage(file)) : []), Object.is);
  const shown = computed(() => { const text = query.value.trim().toLocaleLowerCase(); return slots.value.filter(({ title, detail }) => `${title} ${detail}`.toLocaleLowerCase().includes(text)); });
  const put = async (slot: ContentSlot) => {
    if (busy.value) return;
    busy.value = true;
    refused.value = null;
    refused.value = await assets.use(file, slot);
    busy.value = false;
    if (refused.value === null) onClose();
  };
  return (
    <Dialog open class="cms-ui" title="Use in content" initialFocusRef={search} onClose={onClose}>
      <p>{`${file.name} goes into the place you choose. ${file.kind === "site" ? "The library gets a copy of it. " : ""}Nothing is saved until you save the entry.`}</p>
      <SearchField class="cms-slot-search" value={query} label="Search places" placeholder="Search places…" clearLabel="Clear search" inputRef={search} />
      <Show when={computed(() => refused.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => refused.value ?? "")}</p>}</Show>
      <div class="cms-slot-list">
        <For each={shown} by={(slot) => slot.id}>{(slot) => <Slot assets={assets} file={file} slot={slot} busy={busy} onPick={() => void put(slot.value)} />}</For>
        <Show when={computed(() => shown.value.length === 0)}>{() => <p class="cms-none">{computed(() => (slots.value.length > 0 ? "No matching places." : site.index.value ? `No content takes ${isAssetImage(file) ? "an image" : "a file"}.` : "Reading the project…"))}</p>}</Show>
      </div>
    </Dialog>
  );
}

function Slot({ assets, file, slot, busy, onPick }: { assets: AssetsState; file: ProjectFile; slot: ReadonlySignal<ContentSlot>; busy: ReadonlySignal<boolean>; onPick: () => void }): Child {
  const { index } = assets.studio.site;
  const here = computed(() => slot.value.current !== undefined && slot.value.current.providerId === assets.provider.descriptor.id && file.kind === "library" && slot.value.current.assetId === file.record.id);
  const state = computed(() => {
    const { current, append } = slot.value;
    if (append) return "adds to the list";
    if (!current) return "empty";
    return here.value ? "shows this file" : `shows ${assets.files.value.find((candidate) => candidate.kind === "library" && candidate.record.id === current.assetId)?.name ?? "another file"}`;
  });
  return (
    <button type="button" class="cms-result" disabled={computed(() => busy.value || here.value)} on:click={onPick}>
      <LineIcon name={computed(() => typeIcon(index.value?.type(index.value.entry(slot.value.entry)?.type ?? "") ?? { single: false }))} size={16} />
      <b>{computed(() => slot.value.title)}</b><span>{computed(() => `${slot.value.detail} · ${state.value}`)}</span>
    </button>
  );
}
