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
  // An explicit per-tab checkpoint, never a workspace entry or a publication input.
  const key = "composer:partial:v1:" + JSON.stringify([graph.workspace.id, providerId, original.modelId, original.id,
    original.generation, original.updatedAt, fields.map(field => [field.scope, field.input, field.fieldId, field.suffix])]);
  const retained = signal(false);
  let checkpoint: Record<string, string> = {};
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length &&
        Object.entries(parsed).every(([id, value]) => typeof value === "string" && fields.some(field => field.editable && field.fieldId === id))) {
        checkpoint = parsed as Record<string, string>;
        retained.value = true;
        for (const [id, value] of Object.entries(checkpoint)) controls.get(id)!.value = value;
      }
    }
  } catch { /* Blocked storage must not prevent working with saved data. */ }
  const edits = signal<Record<string, string>>(checkpoint);
  const dirty = computed(() => fields.some(field => edits.value[field.fieldId] !== checkpoint[field.fieldId]));
  const busy = signal(false), message = signal("");
  if (Object.keys(checkpoint).length) message.value = "Partial draft restored in this tab. Saved content is unchanged.";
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
  function reset(values: Record<string, string>) {
    for (const field of fields) controls.get(field.fieldId)!.value = values[field.fieldId] ?? field.display;
    edits.value = { ...values };
    setDirty(false);
    request.value = { draft: false };
  }
  function keep() {
    if (busy.value || !dirty.value || !invalid.value) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(edits.value));
      checkpoint = { ...edits.value };
      retained.value = true;
      reset(checkpoint);
      message.value = "Partial draft kept in this tab. Saved content is unchanged.";
    } catch { message.value = "Storage unavailable. Your changes are still open."; }
  }
  function discard() {
    if (busy.value || !retained.value) return;
    try { sessionStorage.removeItem(key); }
    catch { message.value = "Could not discard the partial draft."; return; }
    checkpoint = {};
    retained.value = false;
    reset(checkpoint);
    message.value = "";
  }
  async function save() {
    if (busy.value || !dirty.value || invalid.value) return;
    busy.value = true;
    try {
      await write(entry.value);
      if (retained.value) {
        try { sessionStorage.removeItem(key); } catch { /* The new generation cannot restore this checkpoint. */ }
      }
      setDirty(false);
      reload();
    } catch (error) {
      message.value = error instanceof Error ? error.message : "Unable to confirm the save. Check Content before retrying.";
    } finally { busy.value = false; }
  }
  return { controls, keep, discard, retained, busy, dirty, invalid, message, entry, request, edits, change, save,
    cancel() {
      if (busy.value) return;
      reset(checkpoint);
      message.value = "";
      request.value = { draft: false };
    } };
}
export type MetadataDraft = ReturnType<typeof metadataDraft>;
