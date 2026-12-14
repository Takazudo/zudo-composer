import { computed, signal } from "@takazudo/zfb/zudo-react";
import type { ContentEditorialBoundary } from "../content/editorial";
import type { ContentEntryRecord } from "../content/model";
import { sourceFieldWriter } from "../features/content/source-save";
import type { ProductionProviderIntegration } from "./provider-integration";
import type { pageMetadata } from "./page-metadata";

type Inputs = NonNullable<ReturnType<typeof pageMetadata>>;
export function metadataDraft(graph: ProductionProviderIntegration, providerId: string, original: ContentEntryRecord,
  fields: Inputs, setDirty: (dirty: boolean) => void, reload: () => void) {
  const store = graph.contentProvider.store as typeof graph.contentProvider.store & { editorial?: ContentEditorialBoundary };
  if (providerId !== graph.contentProvider.descriptor.id || !store.editorial) return;
  const write = sourceFieldWriter(original, providerId, () => store.readAll(), store.editorial, () => crypto.randomUUID());
  const controls = new Map(fields.map(field => [field.fieldId, signal(field.display)]));
  const edits = signal<Record<string, string>>({});
  const dirty = computed(() => Object.keys(edits.value).length > 0);
  const busy = signal(false), message = signal("");
  const request = signal<{ draft: boolean } | null>(null);
  const entry = computed(() => {
    const values = { ...original.values };
    for (const field of fields) {
      const raw = edits.value[field.fieldId];
      if (raw === undefined || !field.editable) continue;
      const value = raw.trim();
      values[field.fieldId] = field.input === "keywords"
        ? [...new Set(value.split(/[,、，]/u).map(word => word.trim()).filter(Boolean))].join(", ") : value;
    }
    return { ...original, values };
  });
  const invalid = computed(() => fields.some(field => {
    const text = (edits.value[field.fieldId] ?? field.display).trim();
    return field.editable && ((!text && (field.required || field.input === "title")) || !!(field.suffix && text.endsWith(field.suffix)));
  }));
  function change(field: Inputs[number], value: string) {
    if (busy.value || !field.editable) return;
    const next = { ...edits.value };
    if (value === field.display) delete next[field.fieldId];
    else next[field.fieldId] = value;
    edits.value = next;
    setDirty(dirty.value);
    message.value = "";
    request.value = { draft: false };
  }
  async function save() {
    if (busy.value || !dirty.value || invalid.value) return;
    busy.value = true;
    try {
      await write(entry.value);
      setDirty(false);
      reload();
    } catch (error) {
      message.value = error instanceof Error ? error.message : "Unable to confirm the save. Check Content before retrying.";
    } finally { busy.value = false; }
  }
  return { controls, busy, dirty, invalid, message, entry, request, edits, change, save,
    cancel() {
      if (busy.value) return;
      for (const field of fields) controls.get(field.fieldId)!.value = field.display;
      edits.value = {};
      setDirty(false);
      message.value = "";
      request.value = { draft: false };
    } };
}
export type MetadataDraft = ReturnType<typeof metadataDraft>;
