import { computed, Show, type Child, type Scope } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { layerOpen } from "../../components/overlay";
import { Button } from "../../components/ui";
import type { EntryForm } from "./entry-form";

/** One save for everything typed into an Entry, wherever its fields are edited. */
export function SaveBar({ form, of = "entry", onCancel }: { form: EntryForm; of?: "entry" | "metadata"; onCancel: () => void }): Child {
  const saving = computed(() => form.writing.value?.status === "saving");
  const failure = computed(() => { const state = form.writing.value; return state?.status === "failed" ? state.message : null; });
  return <>
    <Show when={computed(() => failure.value !== null)}>{() => (
      <p class="cms-save-error" role="alert"><LineIcon name="circle-alert" size={16} /><span>{computed(() => failure.value ?? "")}</span><Button size="sm" type="submit">Try again</Button></p>
    )}</Show>
    <div class="cms-save-bar">
      <SaveHint form={form} of={of} />
      <span class="cms-spacer" />
      <Button on:click={onCancel}>Cancel</Button>
      <Button type="submit" variant="primary" busy={saving} disabled={computed(() => !form.dirty.value)}><LineIcon name="check" size={of === "entry" ? 17 : 16} />Save draft</Button>
    </div>
  </>;
}

function SaveHint({ form, of }: { form: EntryForm; of: "entry" | "metadata" }): Child {
  const { stage } = form;
  const text = { saving: "Saving…", unsaved: "Unsaved", draft: "Draft saved", saved: "Saved", published: "Published", offline: "Unpublished" } as const;
  return (
    <span class="cms-save-hint">
      <Show when={computed(() => stage.value !== "saving" && stage.value !== "unsaved")} fallback={() => <i class="cms-draft-dot" />}>{() => <LineIcon name={computed(() => (stage.value === "offline" ? "cloud-off" : stage.value === "draft" || of === "metadata" ? "circle-check" : "check"))} size={15} />}</Show>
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
      if (form.dirty.value && !layerOpen()) void save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}
