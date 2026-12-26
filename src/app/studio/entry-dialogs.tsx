// What opens from an Entry's editor: what it links to, its stored values,
// where it shows, its versions, help with its text, and the one question a
// save may have to ask.

import { computed, For, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { formatMoment } from "../../components/format-moment";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { memo } from "../../components/reactive";
import { Button, SegmentedControl } from "../../components/ui";
import type { ContentEntryRef, ContentFieldDefinition, ContentValueSchema } from "../../content/model";
import { createEntryAi } from "../../features/content/ai-session";
import { ArticleAiPanel } from "../../features/content/article-ai-panel";
import { EntryHistory } from "../../features/content/entry-history";
import type { ContentAssetCatalogItem } from "../../features/content/field-services";
import type { ProductionProviderIntegration } from "../provider-integration";
import type { EntryValues } from "./entry-drafts";
import { createEntryForm } from "./entry-form";
import { entryReferences, entryReferrers } from "./entry-links";
import { entryKey, projectEntry } from "./entry-refs";
import { EntryRow } from "./entry-row";
import { valueText, type ValueNames } from "./entry-text";
import { InverseLinks } from "./inverse-links";
import type { Placement } from "./site-index";
import type { StudioDialog, StudioState } from "./studio-state";
import "./dialogs.css";

interface EntryDialogProps {
  studio: StudioState;
  entry: string;
  onClose: () => void;
}

const samePlace = (left: Placement, right: Placement) => left.pathname === right.pathname && left.label === right.label;

/** What the Entry names, what names it, and the pages it is on. */
export function RelationsDialog({ studio, entry, onClose }: EntryDialogProps): Child {
  const { index } = studio.site;
  const form = createEntryForm(studio, entry);
  if (!form) return null;
  const pages = memo(() => [...new Set((form.info.value?.placements ?? []).map((place) => place.pathname))].map((pathname) => index.value!.mainPlacement(entry, pathname)!));
  const leave = (run: () => void) => { onClose(); run(); };
  const links = (title: string, find: () => readonly string[]) => {
    const entries = memo(find);
    return <>
      <h3>{computed(() => `${title} · ${entries.value.length}`)}</h3>
      <Show when={computed(() => entries.value.length > 0)} fallback={() => <p>No linked entries</p>}>{() => (
        <For each={entries} by={(key) => key}>{(key) => <EntryRow site={studio.site} entry={key.value} context href={computed(() => studio.hrefForEntry(key.value))} onOpen={() => leave(() => studio.openEntry(key.value))} />}</For>
      )}</Show>
    </>;
  };
  return (
    <Dialog open class="cms-ui" title="Relationships" onClose={onClose}>
      <div class="cms-relations">
        {links("References", () => (index.value ? entryReferences(index.value, entry) : []))}
        {links("Referenced by", () => (index.value ? entryReferrers(index.value, entry) : []))}
        {(form.type.model.document.presentation?.inverses ?? []).map((inverse) => <InverseLinks key={inverse.id} studio={studio} entry={form.ref} inverse={inverse} />)}
        <h3>{computed(() => `Pages · ${pages.value.length}`)}</h3>
        <For each={pages} by={(place) => place.pathname}>{(place) => (
          <button type="button" class="cms-result" on:click={() => leave(() => studio.locate(entry, place.value))}>
            <LineIcon name="file" size={16} /><b>{computed(() => index.value?.page(place.value.pathname)?.title ?? place.value.pathname)}</b><code>{computed(() => index.value?.page(place.value.pathname)?.address ?? place.value.pathname)}</code>
          </button>
        )}</For>
      </div>
    </Dialog>
  );
}

/** Values under the keys the components read them by, instead of the ids they are stored under. */
function keyedValue(schema: ContentValueSchema, value: JsonValue | undefined): JsonValue | undefined {
  if (value === undefined) return undefined;
  if (schema.kind === "object" && value && typeof value === "object" && !Array.isArray(value)) return keyedValues(schema.fields, value as EntryValues);
  if (schema.kind === "list" && Array.isArray(value)) return value.map((item) => keyedValue(schema.item, item) ?? null);
  return value;
}
function keyedValues(fields: readonly ContentFieldDefinition[], values: EntryValues): Readonly<Record<string, JsonValue>> {
  return Object.fromEntries(fields.flatMap((field) => { const value = keyedValue(field, values[field.id]); return value === undefined ? [] : [[field.key, value]]; }));
}

/** The Entry's values as data, including what is typed and not saved yet. */
export function ValuesDialog({ studio, entry, onClose }: EntryDialogProps): Child {
  const form = createEntryForm(studio, entry);
  if (!form) return null;
  const { ref, type } = form;
  const view = signal<"keys" | "record">("keys");
  const text = computed(() => JSON.stringify(view.value === "record" ? form.record.value ?? null : { model: ref.modelId, id: ref.recordId, values: keyedValues(type.model.document.fields, form.values.value) }, null, 2));
  return (
    <Dialog open class="cms-ui" title="Entry values" onClose={onClose}>
      <div class="cms-meta-line">
        <LineIcon name="lock-keyhole" size={14} />{computed(() => `Read only · ${view.value === "record" ? "Saved record" : "Local projection"}`)}<span class="cms-spacer" />
        <Show when={computed(() => form.record.value !== undefined)}>{() => <SegmentedControl label="Values shown" size="sm" mode="pressed" value={view} onChange={(next) => { view.value = next; }} options={[{ value: "keys", label: "Field keys" }, { value: "record", label: "Field IDs" }]} />}</Show>
      </div>
      <pre class="cms-json" tabindex={0} aria-label="Entry values">{text}</pre>
      <Show when={computed(() => form.record.value !== undefined)}>{() => (
        <p class="cms-meta-line cms-meta-line--after"><LineIcon name="clock" size={14} /><span>{computed(() => { const record = form.record.value; return record ? `Created ${formatMoment(record.createdAt)} · Updated ${formatMoment(record.updatedAt)}` : ""; })}</span></p>
      )}</Show>
    </Dialog>
  );
}

/** Every place the Entry shows, page by page. */
export function PlacesDialog({ studio, entry, onClose }: EntryDialogProps): Child {
  const { index } = studio.site;
  const form = createEntryForm(studio, entry);
  if (!form) return null;
  const places = memo(() => form.info.value?.placements ?? []);
  const paths = memo(() => [...new Set(places.value.map((place) => place.pathname))]);
  const label = (fieldId: string) => form.type.model.document.fields.find((field) => field.id === fieldId)?.label ?? fieldId;
  return (
    <Dialog open class="cms-ui" title="Where this appears" onClose={onClose}>
      <p>{form.title} · {form.type.name}</p>
      <div class="cms-location-list">
        <For each={paths} by={(path) => path}>{(path) => <>
          <h3>{computed(() => index.value?.page(path.value)?.title ?? path.value)} <code>{computed(() => index.value?.page(path.value)?.address ?? path.value)}</code></h3>
          <For each={computed(() => places.value.filter((place) => place.pathname === path.value))} by={(place) => place.label}>{(place) => (
            <button type="button" class={computed(() => (form.affected.value.some((other) => samePlace(other, place.value)) ? "cms-result" : "cms-result cms-result--unaffected"))}
              on:click={() => { onClose(); studio.locate(entry, place.value); }}>
              <LineIcon name="scan" size={16} /><b>{computed(() => place.value.label)}</b><span>{computed(() => place.value.fields.map(label).join(" · "))}</span>
            </button>
          )}</For>
        </>}</For>
      </div>
    </Dialog>
  );
}

interface NamedValuesProps {
  /** The files that values may name. */
  readFiles: () => Promise<readonly ContentAssetCatalogItem[]>;
}

/** Names for values shown as text; a file has its name once the library has answered. */
function valueNames(studio: StudioState, readFiles: NamedValuesProps["readFiles"]): ValueNames {
  const files = signal<readonly ContentAssetCatalogItem[] | null>(null);
  void readFiles().then((listed) => { files.value = listed; }, () => { files.value = []; });
  return {
    entry: (reference) => {
      const ref = reference as unknown as ContentEntryRef;
      return studio.site.index.value?.entry(entryKey(ref))?.title ?? "Missing entry";
    },
    file: ({ providerId, assetId, versionId }) => {
      const file = files.value?.find((listed) => listed.providerId === providerId && listed.assetId === assetId);
      if (!file) return files.value ? "Missing file" : "…";
      return versionId !== undefined && file.versionId !== undefined && versionId !== file.versionId ? `${file.fileName} (earlier version)` : file.fileName;
    },
  };
}

const UNSAVED = "Save or cancel your changes first.";

export function HistoryDialog({ studio, entry, readFiles, onClose }: EntryDialogProps & NamedValuesProps): Child {
  const form = createEntryForm(studio, entry);
  const editorial = form && studio.actions.store(form.ref.providerId)?.editorial;
  if (!form) return null;
  const names = valueNames(studio, readFiles);
  return (
    <Dialog open size="wide" class="cms-ui" title="History" onClose={onClose}>
      <p class="cms-dialog-lead">{form.title} · {form.type.name}</p>
      {editorial ? (
        <EntryHistory editorial={editorial} entry={form.ref} fields={form.type.model.document.fields} say={(field, value) => valueText(field, value, names)} refreshKey={computed(() => form.record.value?.generation ?? 0)}
          blocked={computed(() => (form.dirty.value ? UNSAVED : null))} onRestored={() => studio.site.refresh()} />
      ) : <p>This project keeps no versions of its entries.</p>}
    </Dialog>
  );
}

export function AiDialog({ studio, entry, integration, onClose }: EntryDialogProps & { integration: ProductionProviderIntegration }): Child {
  const form = createEntryForm(studio, entry);
  const contentAi = form && studio.actions.store(form.ref.providerId)?.contentAi;
  if (!form || !contentAi) return null;
  const ai = createEntryAi({ contentAi, ref: form.ref, entry: () => form.record.value, reload: () => studio.site.refresh() });
  return (
    <Dialog open size="wide" class="cms-ui" title="AI proposal" lightDismiss={false} onClose={onClose}>
      <p class="cms-dialog-lead">{form.title} · {form.type.name}</p>
      <ArticleAiPanel ai={ai} entry={form.record} fields={form.type.model.document.fields} integration={integration} blocked={computed(() => (form.dirty.value ? UNSAVED : null))} />
    </Dialog>
  );
}

type Side = "mine" | "theirs";

/** Fields saved elsewhere while they were edited here: the author picks one value for each. */
export function ClashDialog({ studio, dialog, readFiles, onClose }: NamedValuesProps & { studio: StudioState; dialog: Extract<StudioDialog, { kind: "clash" }>; onClose: () => void }): Child {
  const { entry, fields, saved } = dialog;
  const { site } = studio;
  const form = createEntryForm(studio, entry);
  if (!form) return null;
  const keep = new Map(fields.map((id) => [id, signal<string | null>("mine" satisfies Side)]));
  const names = valueNames(studio, readFiles);
  const say = (field: ContentFieldDefinition | undefined, value: JsonValue | undefined) => (field && valueText(field, value, names)) || "Empty";
  const save = () => {
    const draft = site.drafts.get(entry);
    if (!draft) { onClose(); return; }
    const mine = new Set(fields.filter((id) => keep.get(id)?.value === "mine"));
    const values: Record<string, JsonValue> = { ...draft.values };
    for (const id of fields) {
      if (mine.has(id)) continue;
      if (Object.hasOwn(saved, id)) values[id] = saved[id]!; else delete values[id];
    }
    site.drafts.edit(draft.ref, projectEntry(site.saved.value, draft.ref)?.values ?? draft.base, values);
    onClose();
    void studio.actions.save(entry, mine).then((result) => {
      const [refused] = result === "refused" ? studio.actions.refusals.value.get(entry)?.fields ?? [] : [];
      if (!refused) return;
      studio.frame.notify(refused.message);
      studio.openEntry(entry, { fieldId: refused.fieldId });
    });
  };
  const option = (id: string, side: Side, title: string, text: ReadonlySignal<string>) => (
    <label class="cms-clash__side">
      <input type="radio" name={`clash-${id}`} value={side} modelValue={keep.get(id)!} />
      <span><b>{title}</b><span class="cms-clash__value">{text}</span></span>
    </label>
  );
  return (
    <Dialog open size="picker" class="cms-ui" title="Changed in two places" lightDismiss={false} onClose={onClose} footer={<>
      <Button on:click={onClose}>Keep editing</Button>
      <Button variant="primary" on:click={save}><LineIcon name="check" size={17} />Save draft</Button>
    </>}>
      <p>{fields.length === 1 ? "This field was saved elsewhere while you were editing it. Choose the value to keep." : "These fields were saved elsewhere while you were editing them. Choose the values to keep."}</p>
      {fields.map((id) => {
        const field = form.type.model.document.fields.find((candidate) => candidate.id === id);
        return (
          <fieldset key={id} class="cms-clash">
            <legend>{field?.label ?? id}</legend>
            {option(id, "mine", "Your text", computed(() => say(field, form.values.value[id])))}
            {option(id, "theirs", "Saved elsewhere", computed(() => say(field, saved[id])))}
          </fieldset>
        );
      })}
    </Dialog>
  );
}
