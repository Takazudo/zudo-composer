import { computed, Show, type Child, type Scope } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import { layerOpen } from "../../components/overlay";
import { memo } from "../../components/reactive";
import { Button } from "../../components/ui";
import type { EntryForm } from "./entry-form";

/** One save for everything typed into an Entry, wherever its fields are edited. */
export function SaveBar({ form, published = "check", onCancel }: { form: EntryForm; published?: LineIconName; onCancel: () => void }): Child {
  const saving = computed(() => form.writing.value?.status === "saving");
  const failure = computed(() => { const state = form.writing.value; return state?.status === "failed" ? state.message : null; });
  return <>
    <Show when={computed(() => failure.value !== null)}>{() => (
      <p class="cms-save-error" role="alert"><LineIcon name="circle-alert" size={16} /><span>{computed(() => failure.value ?? "")}</span><Button size="sm" type="submit">Try again</Button></p>
    )}</Show>
    <div class="cms-save-bar">
      <SaveHint form={form} published={published} />
      <span class="cms-spacer" />
      <Button on:click={onCancel}>Cancel</Button>
      <Button type="submit" variant="primary" busy={saving} disabled={computed(() => !form.dirty.value)}><LineIcon name="check" size={17} />Save draft</Button>
    </div>
  </>;
}

function SaveHint({ form, published }: { form: EntryForm; published: LineIconName }): Child {
  const state = memo(() => (form.writing.value?.status === "saving" ? "saving" : form.dirty.value ? "unsaved" : form.info.value?.drafted || form.record.value?.lifecycle === "draft" ? "draft" : "published"));
  const text = { saving: "Saving…", unsaved: "Unsaved", draft: "Draft saved", published: "Published" } as const;
  return (
    <span class="cms-save-hint">
      <Show when={computed(() => state.value === "draft" || state.value === "published")} fallback={() => <i class="cms-draft-dot" />}>{() => <LineIcon name={computed(() => (state.value === "draft" ? "circle-check" : published))} size={15} />}</Show>
      {computed(() => text[state.value])}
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
