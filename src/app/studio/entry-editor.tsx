// The Entry editor: where the Entry shows, its fields, and one save. It sits
// beside the page, or floats over it while the preview fills the window.

import { computed, For, getScope, Show, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import { createMenu, Menu, MenuItem } from "../../components/overlay";
import { memo } from "../../components/reactive";
import { Button } from "../../components/ui";
import type { ValueControlContext } from "../../features/content/value-control";
import { Keyed } from "../../runtime";
import { IconButton } from "../frame/controls";
import { EntryFields } from "./entry-fields";
import { createEntryForm, type EntryForm } from "./entry-form";
import { describedPage, metadataOnlyFields } from "./entry-notes";
import { SaveBar, saveShortcut } from "./save-bar";
import type { Placement } from "./site-index";
import type { StudioDialog, StudioState } from "./studio-state";
import { selects } from "./select-link";
import "./editor.css";

/** What the header needs to be dragged by. */
export interface EditorGrip {
  readonly press: (event: PointerEvent) => void;
  readonly nudge: (event: KeyboardEvent) => void;
}

export interface EntryEditorProps {
  studio: StudioState;
  context: ValueControlContext;
  /** Present while the editor floats over the page. */
  grip?: EditorGrip;
}

export function EntryEditor({ studio, ...rest }: EntryEditorProps): Child {
  return <Keyed value={studio.entryKey} by={(key) => key ?? ""}>{(key) => {
    const open = key.value;
    if (open === null) return null;
    const form = createEntryForm(studio, open);
    return form ? <OpenEntry studio={studio} form={form} {...rest} /> : <MissingEntry studio={studio} />;
  }}</Keyed>;
}

function MissingEntry({ studio }: { studio: StudioState }): Child {
  return (
    <div class="cms-no-hits" role="alert">
      <p>This entry does not exist any more.</p>
      <Button on:click={() => studio.closeEntry()}>{studio.frame.labels.backToContent}</Button>
    </div>
  );
}

function OpenEntry({ studio, form, context, grip }: EntryEditorProps & { form: EntryForm }): Child {
  const { frame, site } = studio;
  const { key, type } = form;
  const heading: Ref<HTMLHeadingElement> = { current: null };
  const page = memo(() => site.index.value && describedPage(site.index.value, key));

  const save = async () => {
    const problem = await form.submit();
    if (!problem) return;
    frame.notify(problem.message);
    const { fieldId } = problem;
    if (site.working.value && site.index.value && metadataOnlyFields(site.working.value, site.index.value, key).includes(fieldId)) studio.openEntry(key, { fieldId });
    else studio.focus.value = { entry: key, fieldId };
  };
  const cancel = () => {
    if (!form.dirty.value) { studio.closeEntry(); return; }
    studio.dialog.value = {
      kind: "confirm", title: frame.labels.discardQuestion, action: frame.labels.discardChanges,
      message: form.fresh.value ? frame.labels.unsavedEntry : frame.labels.savedUnaffected,
      run: () => { site.drafts.discard(key); studio.closeEntry(); },
    };
  };
  const scope = getScope();
  saveShortcut(scope, form, save);
  form.askRules(scope);

  return (
    <Show when={computed(() => !form.missing.value)} fallback={() => <MissingEntry studio={studio} />}>{() => <>
      <div class="cms-edit-top" {...(grip ? { "on:pointerdown": grip.press } : {})}>
        {grip ? <button type="button" class="cms-float__grip" aria-label="Move editor" title="Drag to move, or press the arrow keys" on:keydown={grip.nudge}><LineIcon name="grip-vertical" size={18} /></button> : <IconButton icon="chevron-left" label={frame.labels.backToContent} onClick={() => studio.closeEntry()} />}
        <div class="cms-heading-pair"><span>{type.name}</span><h2 ref={heading} tabindex={-1} title={form.title}>{form.title}</h2></div>
        <span class="cms-spacer" />
        {grip ? <>
          <IconButton icon="panel-left" label="Edit beside page" onClick={() => studio.setFull(false)} />
          <IconButton icon="x" label="Close editor" onClick={() => studio.closeEntry()} />
        </> : <IconButton icon="maximize-2" label="Edit on site" onClick={() => studio.setFull(true)} />}
      </div>
      <form class="cms-edit-form" novalidate on:submit={(event) => { event.preventDefault(); void save(); }}>
        <div class="cms-edit-scroll cms-scroll">
          <Places studio={studio} form={form} floating={grip !== undefined} />
          <div class="cms-edit-notes" role="status"><For each={form.notes} by={(note) => note}>{(note) => <p><LineIcon name="circle-alert" size={15} /><span>{note}</span></p>}</For></div>
          {grip ? null : <Show when={computed(() => page.value !== undefined)}>{() => (
            <a class="cms-meta-shortcut cms-act" href={computed(() => (page.value ? studio.hrefForPage(page.value.pathname, { view: "metadata" }) : ""))}
              on:click={selects(() => { if (page.value) studio.openPage(page.value.pathname, { view: "metadata" }); })}>
              <LineIcon name="globe" size={15} />{frame.labels.pageMetadata}<span class="cms-spacer" /><code title={computed(() => page.value?.address ?? null)}>{computed(() => page.value?.address ?? "")}</code><LineIcon name="chevron-right" size={14} />
            </a>
          )}</Show>}
          <EntryFields studio={studio} form={form} context={context} heading={heading} />
          <div class="cms-origin"><LineIcon name="database" size={14} /><span>{`${type.modelId} / ${form.ref.recordId}`}</span></div>
          <EditorOptions studio={studio} form={form} />
        </div>
        <SaveBar labels={frame.labels} form={form} onCancel={cancel} />
      </form>
    </>}</Show>
  );
}

/** The Entry behind the form: its definition, what it links to, its stored values and versions. */
function EditorOptions({ studio, form }: { studio: StudioState; form: EntryForm }): Child {
  const { key, type } = form;
  const reset = memo(() => studio.actions.discardable(key));
  const option = (icon: LineIconName, label: string, dialog: StudioDialog) => <button type="button" class="cms-text-link" on:click={() => { studio.dialog.value = dialog; }}><LineIcon name={icon} size={15} />{label}</button>;
  return <>
    <div class="cms-editor-options">
      {option("brackets", "Fields", { kind: "fields", type: type.key })}
      {option("git-fork", "Relationships", { kind: "relations", entry: key })}
      {option("code-2", "Raw", { kind: "values", entry: key })}
      <Show when={computed(() => !form.fresh.value)}>{() => <>
        {option("history", studio.frame.labels.history, { kind: "history", entry: key })}
        <MoreActions studio={studio} form={form} />
      </>}</Show>
    </div>
    <Show when={computed(() => reset.value !== null)}>{() => (
      <button type="button" class="cms-text-link cms-text-link--danger cms-reset-one" on:click={() => studio.actions.askDiscard(key)}><LineIcon name="rotate-ccw" size={15} />{computed(() => `${reset.value === "remove" ? "Delete" : "Discard"} ${studio.publishing ? "" : "local "}${reset.value === "remove" ? "entry" : "draft"}`)}</button>
    )}</Show>
  </>;
}


/** What few authors need: help with the text, taking the Entry offline, or away. */
function MoreActions({ studio, form }: { studio: StudioState; form: EntryForm }): Child {
  const { actions } = studio;
  const { key, ref } = form;
  const trigger: Ref<HTMLButtonElement> = { current: null };
  const menu = createMenu(trigger, { align: "end", side: "top" });
  const assisted = signal(false);
  const removable = actions.removable(ref.providerId);
  const online = memo(() => form.record.value?.lifecycle === "published");
  const offline = memo(() => actions.offline(key));
  const scope = getScope();
  scope.onActivate(() => { void actions.assisted(ref).then((answer) => { if (!scope.abortSignal.aborted) assisted.value = answer; }); });
  return <Show when={computed(() => removable || assisted.value)}>{() => <>
    <button type="button" class="cms-text-link" ref={trigger} {...menu.triggerProps}><LineIcon name="ellipsis" size={15} />More</button>
    <Menu controller={menu} label="More actions">
      <Show when={assisted}>{() => <MenuItem icon="lightbulb" onSelect={() => { studio.dialog.value = { kind: "ai", entry: key }; }}>AI proposal</MenuItem>}</Show>
      {removable ? <>
        <Show when={offline} fallback={() => <MenuItem icon="cloud-off" disabled={computed(() => !online.value)} onSelect={() => actions.askUnpublish(key)}>Unpublish…</MenuItem>}>{() =>
          <MenuItem icon="cloud-upload" onSelect={() => { void actions.republish(key); }}>Publish again</MenuItem>}</Show>
        <MenuItem icon="archive" tone="danger" onSelect={() => actions.askTrash(key)}>Move to trash…</MenuItem>
      </> : null}
    </Menu>
  </>}</Show>;
}

const samePlace = (left: Pick<Placement, "pathname" | "label"> | null, right: Placement) => left !== null && left.pathname === right.pathname && left.label === right.label;
const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

/** Where the Entry shows, or what an edit of it changes. A place turns the preview to it. */
function Places({ studio, form, floating }: { studio: StudioState; form: EntryForm; floating: boolean }): Child {
  const { index } = studio.site;
  const all = memo(() => form.info.value?.placements ?? []);
  const here = memo(() => all.value.filter((place) => place.pathname === studio.page.value?.pathname));
  const chosen = memo(() => { const place = studio.place.value; return place?.entry === form.key ? place : null; });
  const summary = computed(() => `${count(new Set(form.affected.value.map((place) => place.pathname)).size, "page")} · ${count(form.affected.value.length, "location")}`);
  const more = computed(() => new Set(all.value.map((place) => place.pathname)).size > 1 || here.value.length > 4);
  const shown = memo(() => {
    if (here.value.length <= 4) return here.value;
    const current = here.value.find((place) => samePlace(chosen.value, place));
    return [...new Set([...(current ? [current] : []), ...here.value])].slice(0, 2);
  });
  const labelOf = (fieldId: string) => form.type.model.document.fields.find((field) => field.id === fieldId)?.label ?? fieldId;
  const inContent = computed(() => studio.mode.value === "content" && !floating);
  return (
    <div class="cms-placements" data-empty={computed(() => all.value.length === 0 || undefined)}>
      <Show when={computed(() => all.value.length > 0)}>{() => <>
        <div class="cms-usage-heading">
          <span>{computed(() => (form.edited.value ? "Affected" : "Appears in"))} <b>{summary}</b></span>
          <Show when={more}>{() => <button type="button" class="cms-text-link" on:click={() => { studio.dialog.value = { kind: "places", entry: form.key }; }}>All locations<LineIcon name="chevron-down" size={14} /></button>}</Show>
        </div>
        <Show when={inContent}>{() => <div class="cms-current-route"><LineIcon name="file" size={14} /><span>{computed(() => studio.page.value?.title ?? "")}</span><code>{computed(() => studio.page.value?.address ?? "")}</code></div>}</Show>
        <div class="cms-use-row">
          <For each={shown} by={(place) => JSON.stringify([place.pathname, place.label])}>{(place) => (
            <button type="button" class={computed(() => (form.affected.value.some((other) => samePlace(other, place.value)) ? "cms-occurrence" : "cms-occurrence cms-occurrence--unaffected"))}
              title={computed(() => `${index.value?.page(place.value.pathname)?.address ?? place.value.pathname} ${place.value.fields.map(labelOf).join(" · ")}`)} aria-pressed={computed(() => samePlace(chosen.value, place.value))}
              on:click={() => studio.locate(form.key, place.value)}>
              <LineIcon name="scan" size={15} />{computed(() => place.value.label)}
            </button>
          )}</For>
          <Show when={computed(() => here.value.length === 0)}>{() => <span>{computed(() => (index.value ? "Select a location to view it." : ""))}</span>}</Show>
        </div>
      </>}</Show>
    </div>
  );
}
