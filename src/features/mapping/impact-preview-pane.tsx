import { computed, getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { followModel, memo } from "../../components/reactive";
import { Rebuild } from "../../components/rebuild";
import { Keyed } from "../../runtime";
import { Banner, Chip, Field, Input, PaneSection, Select } from "../../components/ui";
import type { ContentFieldDefinition, ContentFieldKind } from "../../content";
import { defaultImpactDraft, entryLabel, impactFields, previewCollectionImpact, type ImpactDraft, type ImpactInput, type ImpactRow } from "./impact-preview";

/**
 * Read-only "what if" for a collection query: patch one value of one existing
 * Entry in memory and compare the resolver's membership before and after.
 * Nothing here reaches the controller's write paths.
 */
export function ImpactPreviewPane({ input }: { input: ReadonlySignal<ImpactInput> }): Child {
  const model = computed(() => input.value.model);
  const fields = memo(() => impactFields(model.value));
  const entries = memo(() => input.value.entries.filter((entry) => entry.modelId === model.value?.id));
  const edited = signal<ImpactDraft | null>(null);
  const draft = computed((): ImpactDraft | null => {
    const current = edited.value;
    if (current && entries.value.some((entry) => entry.id === current.entryId) && fields.value.some((field) => field.id === current.fieldId)) return current;
    return defaultImpactDraft(input.value);
  });
  const field = computed(() => fields.value.find((candidate) => candidate.id === draft.value?.fieldId) ?? null);
  const preview = computed(() => previewCollectionImpact(input.value, draft.value));
  const update = (patch: Partial<ImpactDraft>) => { const base = draft.value; if (base) edited.value = { ...base, ...patch }; };
  const entryOptions = computed(() => entries.value.map((entry) => entry.id).join("\u0001"));
  const fieldOptions = computed(() => fields.value.map((candidate) => `${candidate.id}\u0000${candidate.label}`).join("\u0001"));
  const valueShape = computed(() => `${draft.value?.entryId ?? ""}|${JSON.stringify(field.value)}`);

  return (
    <PaneSection title="Impact preview" class="cms-mapping-query__nested cms-mapping-impact" action={<Chip tone="neutral">Read-only</Chip>}>
      <p class="cms-mapping-query__help">Try one hypothetical value on an existing Entry. The resolver compares membership in memory; nothing is saved and the query is unchanged.</p>
      <Rebuild value={computed(() => draft.value !== null)}>{(hasDraft) => hasDraft ? <div class="cms-mapping-impact__inputs">
        <Field label="Entry">{(fieldProps) => <Keyed value={entryOptions} by={(key) => key}>{() => (
          <Select size="sm" field={fieldProps} aria-label="Impact preview Entry" modelValue={followModel(() => draft.value?.entryId ?? "")} on:change={(event) => {
            const entry = entries.value.find((candidate) => candidate.id === event.currentTarget.value);
            if (entry) update({ entryId: entry.id, value: entry.values[draft.value!.fieldId] });
          }}>{entries.value.map((entry) => <option key={entry.id} value={entry.id}>{entryLabel(entry, model.value)}</option>)}</Select>
        )}</Keyed>}</Field>
        <Field label="Field">{(fieldProps) => <Keyed value={fieldOptions} by={(key) => key}>{() => (
          <Select size="sm" field={fieldProps} aria-label="Impact preview field" modelValue={followModel(() => draft.value?.fieldId ?? "")} on:change={(event) => {
            const entry = entries.value.find((candidate) => candidate.id === draft.value?.entryId);
            update({ fieldId: event.currentTarget.value, value: entry?.values[event.currentTarget.value] });
          }}>{fields.value.map((candidate) => <option key={candidate.id} value={candidate.id}>{`${candidate.label} · ${fieldKindLabel(candidate.kind)}`}</option>)}</Select>
        )}</Keyed>}</Field>
        <Field label="Hypothetical value">{(fieldProps) => <Keyed value={valueShape} by={(key) => key}>{() => field.value
          ? <ImpactValue wiring={fieldProps} field={field.value} value={computed(() => draft.value?.value)} onChange={(value) => update({ value })} />
          : null}</Keyed>}</Field>
      </div> : null}</Rebuild>
      <div class="cms-mapping-impact__result" aria-live="polite">
        <Rebuild value={preview}>{(result) => {
          if (result.status === "unavailable") return <p class="cms-mapping-query__empty">{result.message}</p>;
          if (result.status === "blocked") return <div data-impact-blocked={result.reason}><Banner tone="warn" title={result.title}>{result.message}</Banner></div>;
          return <>
            <p class="cms-mapping-impact__summary" role="status">{result.summary}</p>
            <div class="cms-mapping-impact__columns">
              <ImpactList title="Before" rows={result.before} />
              <ImpactList title="After" rows={result.after} />
            </div>
          </>;
        }}</Rebuild>
      </div>
    </PaneSection>
  );
}

function ImpactList({ title, rows }: { title: string; rows: readonly ImpactRow[] }): Child {
  return <section class="cms-mapping-impact__list" aria-label={`${title} membership`}>
    <div class="cms-mapping-query__result-heading"><strong>{title}</strong><Chip tone="neutral">{rows.length}</Chip></div>
    {rows.length ? <ol>{rows.map((row) => <li key={row.id} data-impact-change={row.change}>
      <span>{row.label}</span>
      {row.change === "kept" ? <code>{row.id}</code> : <Chip tone={row.change === "entered" ? "ok" : "warn"}>{row.change === "entered" ? "Enters" : "Displaced"}</Chip>}
    </li>)}</ol> : <p class="cms-mapping-query__empty">No records.</p>}
  </section>;
}

function ImpactValue({ wiring, field, value, onChange }: { wiring: Parameters<typeof Input>[0]["field"]; field: ContentFieldDefinition; value: ReadonlySignal<JsonValue | undefined>; onChange: (value: JsonValue | undefined) => void }): Child {
  const label = "Impact preview value";
  if (field.kind === "boolean") {
    return <Select size="sm" field={wiring} aria-label={label} modelValue={followModel(() => (value.value === true ? "true" : "false"))} on:change={(event) => onChange(event.currentTarget.value === "true")}><option value="true">True</option><option value="false">False</option></Select>;
  }
  if (field.kind === "choice") {
    return <Select size="sm" field={wiring} aria-label={label} modelValue={followModel(() => (typeof value.value === "string" ? value.value : ""))} on:change={(event) => onChange(event.currentTarget.value)}>
      {typeof value.value === "string" && field.options.some((option) => option.value === value.value) ? null : <option value="">Choose…</option>}
      {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>;
  }
  const type = field.kind === "number" || field.kind === "date" || field.kind === "color" || field.kind === "url" ? field.kind : "text";
  const text = () => (value.value === undefined || value.value === null ? "" : String(value.value));
  const parse = (raw: string): JsonValue | undefined => field.kind === "number" ? (raw.trim() === "" ? undefined : Number(raw)) : raw;
  if (type === "text" || type === "url") return <Input size="sm" type={type} field={wiring} aria-label={label} modelValue={followModel(text)} on:input={(event) => onChange(parse(event.currentTarget.value))} />;
  const ref: Ref<HTMLInputElement> = { current: null };
  writeDomValue(ref, text);
  return <Input size="sm" type={type} field={wiring} elementRef={ref} aria-label={label} value={text()} on:input={(event) => onChange(parse(event.currentTarget.value))} />;
}

function fieldKindLabel(kind: ContentFieldKind): string {
  return kind === "long-text" ? "Long text" : kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** Mirrors an external value into an uncontrolled input unless the author is typing in it. */
function writeDomValue(ref: { current: HTMLInputElement | null }, external: () => string): void {
  getScope().effect(() => {
    const next = external();
    const element = ref.current;
    if (!element || element.value === next || element === element.ownerDocument.activeElement) return;
    element.value = next;
  });
}
