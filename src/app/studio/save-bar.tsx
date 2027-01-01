import { computed, Show, type Child, type Scope } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { layerOpen } from "../../components/overlay";
import { Button } from "../../components/ui";
import type { EditorLabels } from "../editor-locale";
import type { EntryForm } from "./entry-form";

/** One save for everything typed into an Entry, wherever its fields are edited. */
export function SaveBar({ form, labels, of = "entry", onCancel }: { form: EntryForm; labels: EditorLabels; of?: "entry" | "metadata"; onCancel: () => void }): Child {
  const saving = computed(() => form.writing.value?.status === "saving");
  const uncertain = computed(() => form.writing.value?.status === "unconfirmed");
  const failure = computed(() => { const state = form.writing.value; return state && state.status !== "saving" ? state.message : null; });
  return <>
    <Show when={computed(() => failure.value !== null)}>{() => (
      <p class="cms-save-error" role="alert"><LineIcon name="circle-alert" size={16} /><span>{computed(() => failure.value ?? "")}</span><Show when={computed(() => !uncertain.value)}>{() => <Button size="sm" type="submit">{labels.retry}</Button>}</Show></p>
    )}</Show>
    <div class="cms-save-bar">
      <SaveHint labels={labels} form={form} of={of} />
      <span class="cms-spacer" />
      <Button on:click={onCancel}>{labels.cancel}</Button>
      <Button type="submit" variant="primary" busy={saving} disabled={computed(() => !form.dirty.value || uncertain.value)}><LineIcon name="check" size={of === "entry" ? 17 : 16} />{labels.saveDraft}</Button>
    </div>
  </>;
}

function SaveHint({ form, labels, of }: { form: EntryForm; labels: EditorLabels; of: "entry" | "metadata" }): Child {
  const { stage } = form;
  const text = { saving: labels.saving, unsaved: labels.unsaved, unconfirmed: labels.unconfirmed, draft: labels.draftStatus, saved: labels.saved, published: labels.published, offline: labels.unpublished };
  return (
    <span class="cms-save-hint" role="status">
      <Show when={computed(() => stage.value !== "saving" && stage.value !== "unsaved" && stage.value !== "unconfirmed")} fallback={() => <i class="cms-draft-dot" />}>{() => <LineIcon name={computed(() => (stage.value === "offline" ? "cloud-off" : stage.value === "draft" || of === "metadata" ? "circle-check" : "check"))} size={15} />}</Show>
      {computed(() => text[stage.value])}
    </span>
  );
}

/** ⌘S or Ctrl+S saves the form on screen, unless a dialog is open over it. */
export function saveShortcut(scope: Scope, form: EntryForm, save: () => Promise<void>): void {
  scope.onActivate(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (form.dirty.value && form.stage.value !== "saving" && form.stage.value !== "unconfirmed" && !layerOpen()) void save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}
