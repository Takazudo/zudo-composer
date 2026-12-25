import { computed, For, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { Button, Checkbox } from "../../components/ui";
import type { ContentEntryRecord, ContentEntryRef, ContentInverseDefinition } from "../../content/model";
import { changedFields } from "./entry-drafts";
import { choiceNames } from "./entry-links";
import { entryKey, parseEntryKey, projectEntry, typeKey } from "./entry-refs";
import type { StudioState } from "./studio-state";

function linked(values: ContentEntryRecord["values"], fieldId: string): readonly ContentEntryRef[] {
  const value = values[fieldId];
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]) as unknown as readonly ContentEntryRef[];
}

/** Links that other Entries hold to this one, edited from this side. Each Entry that changes gets a revision of its own. */
export function InverseLinks({ studio, entry, inverse }: { studio: StudioState; entry: ContentEntryRef; inverse: ContentInverseDefinition }): Child {
  const { site, actions } = studio;
  const { fieldId, source } = inverse;
  const target = entryKey(entry);
  const type = computed(() => site.index.value?.type(typeKey(source.providerId, source.recordId)));
  const owners = memo(() => type.value?.entries ?? []);
  const choices = computed(() => (site.index.value ? choiceNames(site.index.value, owners.value) : new Map<string, string>()));
  const titleOf = (key: string) => choices.value.get(key) ?? "";
  const names = (values: ContentEntryRecord["values"]) => linked(values, fieldId).some((ref) => entryKey(ref) === target);
  const now = memo(() => owners.value.filter((key) => names(site.index.value!.entry(key)!.record.values)));
  /** The boxes the author changed, by owner. */
  const picked = signal<ReadonlyMap<string, boolean>>(new Map());
  const chosen = (key: string) => picked.value.get(key) ?? now.value.includes(key);
  const changed = memo(() => [...picked.value].filter(([key, on]) => owners.value.includes(key) && on !== now.value.includes(key)));
  const busy = signal(false);
  const refused = signal<string | null>(null);

  const write = async (key: string, on: boolean): Promise<string | null> => {
    const record = projectEntry(site.saved.value, parseEntryKey(key)!);
    const draft = site.drafts.get(key);
    if (!record) return `Save "${titleOf(key)}" first.`;
    if (draft && changedFields(draft.base, draft.values).includes(fieldId)) return `"${titleOf(key)}" has unsaved changes to these links. Save or discard them first.`;
    if (names(record.values) === on) return null;
    const others = linked(record.values, fieldId).filter((ref) => entryKey(ref) !== target);
    const single = type.value?.model.document.fields.find((field) => field.id === fieldId)?.kind === "reference";
    const next = !on ? others : single ? [entry] : [...others, entry];
    const answer = await actions.saveField(key, fieldId, (single ? next[0] : next) as unknown as JsonValue | undefined);
    return answer && `"${titleOf(key)}" was not changed. ${answer}`;
  };
  const save = async () => {
    busy.value = true;
    refused.value = null;
    for (const [key, on] of changed.value) {
      const answer = await write(key, on);
      if (answer !== null) refused.value ??= answer;
      else { const left = new Map(picked.value); left.delete(key); picked.value = left; }
    }
    await site.indexed();
    busy.value = false;
    if (refused.value === null) studio.frame.notify("Links saved");
  };
  return (
    <section class="cms-inverse">
      <h3>{inverse.label}</h3>
      <For each={owners} by={(key) => key}>{(key) => (
        <Checkbox label={computed(() => titleOf(key.value))} checked={computed(() => chosen(key.value))} onCheckedChange={(on) => { picked.value = new Map(picked.value).set(key.value, on); }} />
      )}</For>
      <Show when={computed(() => refused.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => refused.value ?? "")}</p>}</Show>
      <Button size="sm" busy={busy} disabled={computed(() => changed.value.length === 0)} on:click={() => void save()}>Save links</Button>
    </section>
  );
}
