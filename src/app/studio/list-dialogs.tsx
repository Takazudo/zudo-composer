import { computed, For, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { formatMoment } from "../../components/format-moment";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { memo } from "../../components/reactive";
import { Button } from "../../components/ui";
import { createContentEntryRecord } from "../../content/library";
import type { ContentFieldDefinition } from "../../content/model";
import { FIELD_KIND_LABELS } from "../../features/content/field-kinds";
import type { TrashedEntry } from "./entry-actions";
import { describedPage, unseenMetadataFields } from "./entry-notes";
import { typeKey } from "./entry-refs";
import { EntryRow } from "./entry-row";
import { entryText, entryTextFields } from "./entry-text";
import { selects } from "./select-link";
import type { SiteIndex } from "./site-index";
import type { StudioState } from "./studio-state";
import { typeIcon } from "./type-list";
import "./dialogs.css";

interface TypeDialogProps {
  studio: StudioState;
  type: string;
  onClose: () => void;
}

/** How a list shows, and what its Entries are made of. */
export function ListOptionsDialog({ studio, type, onClose }: TypeDialogProps): Child {
  const info = studio.site.index.value?.type(type);
  const fields = info?.model.document.fields.length ?? 0;
  return (
    <Dialog open class="cms-ui" title="List options" onClose={onClose}>
      <button type="button" class="cms-result" aria-pressed={studio.showIds} on:click={() => { studio.showIds.value = !studio.showIds.value; onClose(); }}>
        <LineIcon name="tag" size={16} /><b>Show entry IDs</b><span>{computed(() => (studio.showIds.value ? "On" : "Off"))}</span>
      </button>
      <button type="button" class="cms-result" on:click={() => { studio.dialog.value = { kind: "fields", type }; }}>
        <LineIcon name="brackets" size={16} /><b>Field definitions</b><span>{`${fields} ${fields === 1 ? "field" : "fields"}`}</span>
      </button>
      {info && studio.actions.removable(info.providerId) ? (
        <button type="button" class="cms-result" on:click={() => { studio.dialog.value = { kind: "trash", type }; }}>
          <LineIcon name="archive" size={16} /><b>Trash</b><span>Restore entries</span>
        </button>
      ) : null}
    </Dialog>
  );
}

/** Entries of one Content type that were moved to the trash. */
export function TrashDialog({ studio, type, onClose }: TypeDialogProps): Child {
  const scope = getScope();
  const info = studio.site.index.value?.type(type);
  const rows = signal<readonly TrashedEntry[] | null>(null);
  const problem = signal<string | null>(null);
  const restoring = signal<string | null>(null);
  if (!info) return null;
  const textFields = entryTextFields(info.model, info.single, studio.presentation.entries);
  const read = async () => {
    try { const found = await studio.actions.trashed(info); if (!scope.abortSignal.aborted) rows.value = found; }
    catch (cause) { if (!scope.abortSignal.aborted) problem.value = cause instanceof Error ? cause.message : "The trash could not be read."; }
  };
  scope.onActivate(() => { void read(); });
  const restore = async (entry: TrashedEntry) => {
    restoring.value = entry.recordId;
    problem.value = await studio.actions.restore(info, entry);
    restoring.value = null;
    if (problem.value !== null) { void read(); return; }
    studio.frame.notify("Entry restored as a draft");
    rows.value = rows.value?.filter((row) => row.recordId !== entry.recordId) ?? null;
  };
  return (
    <Dialog open class="cms-ui" title={`Trash · ${info.name}`} onClose={onClose}>
      <p>Restoring brings an entry back as a draft with the values it had when it was trashed.</p>
      <Show when={computed(() => problem.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => problem.value ?? "")}</p>}</Show>
      <Show when={computed(() => (rows.value?.length ?? 0) > 0)} fallback={() => <p class="cms-none" role="status">{computed(() => (rows.value ? "The trash is empty." : problem.value === null ? "Reading the trash…" : ""))}</p>}>{() => (
        <ul class="cms-rows">
          <For each={computed(() => rows.value ?? [])} by={(row) => row.recordId}>{(row) => {
            const { title } = entryText(info.model, createContentEntryRecord(info.modelId, row.value.values, { id: row.value.recordId }), textFields);
            return (
              <li>
                <LineIcon name="archive" size={16} />
                <span class="cms-rows__text"><b>{title}</b><small>{`Edited ${formatMoment(row.value.editedAt)}`}</small></span>
                <Button size="sm" busy={computed(() => restoring.value === row.value.recordId)} disabled={computed(() => restoring.value !== null)} on:click={() => void restore(row.value)}><LineIcon name="rotate-ccw" size={14} />Restore <span class="cms-sr-only">{title}</span></Button>
              </li>
            );
          }}</For>
        </ul>
      )}</Show>
    </Dialog>
  );
}

/** Which list on the previewed page a new Entry joins. */
export function AddEntryDialog({ studio, onClose }: { studio: StudioState; onClose: () => void }): Child {
  const index = studio.site.index.value;
  const page = studio.page.value;
  if (!index || !page) return null;
  const current = studio.type.value?.key;
  const lists = index.groups(page.pathname).flatMap((group) => {
    const type = index.type(group.type);
    return type && !type.single && group.kind === "list" ? [{ type, shown: group.entries.length }] : [];
  }).sort((left, right) => Number(right.type.key === current) - Number(left.type.key === current));
  return (
    <Dialog open class="cms-ui" title="Add entry" onClose={onClose}>
      <p>{lists.length ? `${page.title} · Choose a collection` : `${page.title} has no lists to add to.`}</p>
      <div class="cms-relations">
        {lists.map(({ type, shown }) => {
          const blocked = studio.addBlocked(type);
          return (
            <button key={type.key} type="button" class="cms-result" aria-disabled={blocked ? "true" : undefined} title={blocked ?? undefined}
              on:click={() => { if (blocked) { studio.frame.notify(blocked); return; } onClose(); studio.addEntry(type, true); }}>
              <LineIcon name={typeIcon(type)} /><b>{type.name}</b><span>{`${shown} on page`}</span><LineIcon name="plus" size={16} />
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}

/** What a field points at or chooses from, in words. */
function fieldTarget(index: SiteIndex | null, field: ContentFieldDefinition): string | null {
  const item = field.kind === "list" ? field.item : field;
  return item.kind === "reference" || item.kind === "reference-list" ? index?.type(typeKey(item.target.providerId, item.target.recordId))?.name ?? item.target.recordId : null;
}

/** The fields of a Content type. They are part of the source code, so nothing here can be changed. */
export function FieldsDialog({ studio, type, onClose }: TypeDialogProps): Child {
  const index = studio.site.index.value;
  const info = index?.type(type);
  if (!info) return null;
  const { fields, description } = info.model.document;
  return (
    <Dialog open class="cms-ui" title={info.name} onClose={onClose}>
      <div class="cms-meta-line">
        <LineIcon name={typeIcon(info)} size={16} />{info.single ? "Single entry" : "Collection"}<code>{info.modelId}</code><span class="cms-spacer" /><LineIcon name="lock-keyhole" size={14} />Read only
      </div>
      {description ? <p>{description}</p> : null}
      <div class="cms-info-list" role="group" aria-label="Fields" tabindex={0}>
        {fields.map((field) => {
          const target = fieldTarget(index!, field);
          return (
            <div key={field.id}>
              <b>{field.label}{field.required ? <i class="cms-field__required" aria-label="required">*</i> : null}</b><span>{FIELD_KIND_LABELS[field.kind]}</span><code>{field.key}</code>
              {target ? <span>{`→ ${target}`}</span> : null}
              {field.kind === "choice" ? <small>{field.options.map((option) => option.label).join(" / ")}</small> : null}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

/** Every Entry whose saved or unsaved values visitors do not see yet. */
export function DraftsDialog({ studio, onClose, onReset }: { studio: StudioState; onClose: () => void; onReset?: () => void }): Child {
  const { site } = studio;
  const index = site.index;
  /** An Entry that describes a page is listed by that page for what only its metadata uses, and by itself for anything else that changed. */
  const drafts = memo((): readonly { readonly entry: string; readonly page?: string }[] => {
    const at = index.value, project = site.working.value;
    return (at?.types ?? []).flatMap((type) => type.entries.flatMap((entry) => {
      const info = at!.entry(entry);
      if (!info || !(info.drafted || site.drafts.drafts.value.has(entry))) return [];
      const page = describedPage(at!, entry);
      const own = page?.metadata && project ? unseenMetadataFields(project, page.metadata) : [];
      return [
        ...(info.changed.some((id) => own.includes(id)) ? [{ entry, page: page!.pathname }] : []),
        ...(info.changed.length === 0 || info.changed.some((id) => !own.includes(id)) ? [{ entry }] : []),
      ];
    }));
  }, (left, right) => JSON.stringify(left) === JSON.stringify(right));
  const removed = memo(() => index.value?.removed ?? [], (left, right) => JSON.stringify(left) === JSON.stringify(right));
  const some = computed(() => drafts.value.length + removed.value.length > 0);
  const leave = (run: () => void) => { onClose(); run(); };
  const { publishing, frame: { labels } } = studio;
  const mayReset = onReset !== undefined && publishing?.canPublish !== false;
  const explanation = publishing ? labels.draftsHelp(publishing.canPublish)
    : studio.hostedDemo ? `Drafts are saved in this browser only. ${site.saved.value?.name ?? "The site"} stays unchanged.` : "Visitors do not see these changes until the next release.";
  return (
    <Dialog open class="cms-ui" title={publishing ? labels.drafts : "Local drafts"} closeLabel={labels.close} onClose={onClose} footer={<>
      <Show when={computed(() => mayReset && some.value)}>{() => <Button variant="danger" on:click={() => onReset?.()}>{labels.resetAll}</Button>}</Show>
      {publishing ? (
        <Button variant="primary" disabled={!publishing.canPublish} title={publishing.canPublish ? null : labels.adminOnly} on:click={() => { studio.dialog.value = { kind: "publish" }; }}>{labels.reviewPublish}</Button>
      ) : null}
    </>}>
      <p>{explanation}</p>
      <div class="cms-draft-list">
        <Show when={some} fallback={() => <p class="cms-none">{labels.noDrafts}</p>}>{() => <>
          <For each={drafts} by={({ entry, page }) => `${entry}\n${page ?? ""}`}>{(draft) => {
            const { entry, page } = draft.value;
            return page !== undefined ? (
              <a class="cms-result cms-act" href={studio.hrefForPage(page, { view: "metadata" })} on:click={selects(() => leave(() => studio.openPage(page, { view: "metadata" })))}>
                <LineIcon name="globe" size={16} /><b>{computed(() => index.value?.page(page)?.title ?? page)}</b><span>{labels.pageMetadata}</span>
              </a>
            ) : <EntryRow labels={labels} site={site} entry={entry} context href={computed(() => studio.hrefForEntry(entry))} onOpen={() => leave(() => studio.openEntry(entry))} />;
          }}</For>
          <For each={removed} by={({ key }) => key}>{(row) => {
            const { type, title } = row.value;
            return (
              <button type="button" class="cms-result cms-act" on:click={() => leave(() => { studio.dialog.value = { kind: "trash", type }; })}>
                <LineIcon name="archive" size={16} /><b>{title}</b><span>{computed(() => `${index.value?.type(type)?.name ?? type} · ${labels.removed}`)}</span>
              </button>
            );
          }}</For>
        </>}</Show>
      </div>
    </Dialog>
  );
}

/** Why something cannot be done here. */
export function NoticeDialog({ title, message, onClose }: { title: string; message: string; onClose: () => void }): Child {
  return <Dialog open class="cms-ui" title={title} onClose={onClose} footer={<Button on:click={onClose}>Close</Button>}><p>{message}</p></Dialog>;
}

/**
 * One question with one destructive answer; the way out is always the first
 * button. When the answer cannot be carried out the question stays open and
 * says why.
 */
export function ConfirmStep({ title, message, action, keep = "Keep editing", closeLabel, onConfirm, onClose }: { title: string; message: string; action: string; keep?: string; closeLabel?: string; onConfirm: () => void | Promise<string | null>; onClose: () => void }): Child {
  const stay = { current: null as HTMLButtonElement | null };
  const busy = signal(false);
  const refused = signal<string | null>(null);
  const leave = () => { if (!busy.value) onClose(); };
  const confirm = async () => {
    busy.value = true;
    refused.value = null;
    const answer = await onConfirm();
    busy.value = false;
    if (typeof answer === "string") refused.value = answer; else onClose();
  };
  return (
    <Dialog open class="cms-ui" role="alertdialog" title={title} closeLabel={closeLabel} initialFocusRef={stay} onClose={leave} footer={<>
      <Button elementRef={stay} on:click={leave}>{keep}</Button>
      <Button variant="danger" busy={busy} on:click={() => void confirm()}>{action}</Button>
    </>}>
      <p>{message}</p>
      <Show when={computed(() => refused.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => refused.value ?? "")}</p>}</Show>
    </Dialog>
  );
}
