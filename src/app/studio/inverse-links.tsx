import { computed, For, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { Button, Checkbox } from "../../components/ui";
import { applyContentInverseMutation, readContentGraph, type ContentInverseEdit, type ContentStore } from "../../content/library";
import type { ContentEntryRecord, ContentEntryRef, ContentInverseDefinition } from "../../content/model";
import { entryKey, parseEntryKey, typeKey } from "./entry-refs";
import type { StudioState } from "./studio-state";

function linked(entry: Pick<ContentEntryRecord, "values">, fieldId: string): readonly ContentEntryRef[] {
  const value = entry.values[fieldId] as JsonValue | undefined;
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]) as unknown as readonly ContentEntryRef[];
}

/** Links that other Entries hold to this one, edited from this side. All of them change in one write. */
export function InverseLinks({ studio, entry, inverse }: { studio: StudioState; entry: ContentEntryRef; inverse: ContentInverseDefinition }): Child {
  const { site } = studio;
  const target = entryKey(entry);
  const { providerId, recordId: modelId } = inverse.source;
  const owners = memo(() => site.index.value?.type(typeKey(providerId, modelId))?.entries ?? []);
  const now = memo(() => owners.value.filter((key) => linked(site.index.value!.entry(key)!.record, inverse.fieldId).some((ref) => entryKey(ref) === target)));
  const picked = signal<ReadonlySet<string> | null>(null);
  const chosen = computed(() => picked.value ?? new Set(now.value));
  const changed = computed(() => owners.value.some((key) => chosen.value.has(key) !== now.value.includes(key)));
  const busy = signal(false);
  const refused = signal<string | null>(null);

  const write = async () => {
    const stores = [...new Set((site.index.value?.types ?? []).map((type) => type.providerId))].map((id) => studio.actions.store(id) as unknown as ContentStore);
    const read = await readContentGraph(stores);
    if (read.status !== "ready") throw new Error(read.message);
    const field = read.snapshots.find((snapshot) => snapshot.providerId === providerId)?.models.find((model) => model.id === modelId)?.document.fields.find((candidate) => candidate.id === inverse.fieldId);
    if (field?.kind !== "reference" && field?.kind !== "reference-list") throw new Error("These links cannot be changed from here.");
    const edits = owners.value.flatMap((key): ContentInverseEdit[] => {
      const owner = parseEntryKey(key)!;
      const record = read.snapshots.find((snapshot) => snapshot.providerId === providerId)?.entries.find((candidate) => candidate.modelId === modelId && candidate.id === owner.recordId);
      const wanted = chosen.value.has(key);
      const current = record ? linked(record, inverse.fieldId) : [];
      if (!record || current.some((ref) => entryKey(ref) === target) === wanted) return [];
      const others = current.filter((ref) => entryKey(ref) !== target);
      return [{ owner, fieldId: inverse.fieldId, targets: !wanted ? others : field.kind === "reference" ? [entry] : [...others, entry] }];
    });
    if (edits.length) await applyContentInverseMutation(stores.find((store) => store.provider.id === providerId)!, read.snapshots, edits);
    await site.refresh();
  };
  const save = async () => {
    busy.value = true;
    refused.value = null;
    try { await write(); picked.value = null; studio.frame.notify("Links saved"); }
    catch (cause) { refused.value = cause instanceof Error ? cause.message : "It did not work. Try again."; }
    finally { busy.value = false; }
  };
  return (
    <section class="cms-inverse">
      <h3>{inverse.label}</h3>
      <For each={owners} by={(key) => key}>{(key) => (
        <Checkbox label={computed(() => site.index.value?.entry(key.value)?.title ?? "")} checked={computed(() => chosen.value.has(key.value))}
          onCheckedChange={(on) => { const next = new Set(chosen.value); if (on) next.add(key.value); else next.delete(key.value); picked.value = next; }} />
      )}</For>
      <Show when={computed(() => refused.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => refused.value ?? "")}</p>}</Show>
      <Button size="sm" busy={busy} disabled={computed(() => !changed.value)} on:click={() => void save()}>Save links</Button>
    </section>
  );
}
