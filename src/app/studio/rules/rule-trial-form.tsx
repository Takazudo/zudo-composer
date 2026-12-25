import { computed, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { LineIcon } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import { Field, Select } from "../../../components/ui";
import type { ContentEntryRecord } from "../../../content/model";
import { FIELD_KIND_LABELS } from "../../../features/content/field-kinds";
import { ValueControl, type ValueControlContext } from "../../../features/content/value-control";
import { entryKey } from "../entry-refs";
import type { StudioState } from "../studio-state";
import type { ContentRule } from "./content-rules";
import { firstTrial, trialFields, tryChange, type TrialRow } from "./rule-trial";

const NONE: readonly ContentEntryRecord[] = [];
const CHANGES = { joins: "Joins", leaves: "Drops out" } as const;

/** Changes one value of one Entry in memory and shows what the list would hold then. */
export function RuleTrial({ studio, context, rule }: { studio: StudioState; context: ValueControlContext; rule: ReadonlySignal<ContentRule> }): Child {
  const { contentModel: { providerId } } = rule.value.record.document;
  const { modelId } = rule.value.type;
  const fields = trialFields(rule.value);
  const entries = memo(() => studio.site.shown.value?.providers.content.find((provider) => provider.id === providerId)?.entries ?? NONE, Object.is);
  const own = entries.value.filter((entry) => entry.modelId === modelId);
  const first = firstTrial(rule.value, entries.value);
  if (!first) return null;
  const title = (key: string) => studio.site.index.value?.entry(key)?.title ?? key;
  const entry = signal(first.entry);
  const fieldId = signal(first.fieldId);
  const value = signal<JsonValue | undefined>(first.value);
  const unreadable = signal<string | null>(null);
  const saved = () => entries.value.find((candidate) => candidate.id === entry.value && candidate.modelId === modelId)?.values[fieldId.value];
  const start = () => { value.value = saved(); unreadable.value = null; };
  const result = computed(() => (unreadable.value === null
    ? tryChange(rule.value, entries.value, { entry: entry.value, fieldId: fieldId.value, value: value.value }, title)
    : { status: "unreadable" as const, message: unreadable.value }));
  return (
    <section class="cms-rule-trial" aria-label="Try a change">
      <div class="cms-group-title"><LineIcon name="lightbulb" size={17} /><h3>Try a change</h3></div>
      <p>See what the list would hold if one value were different. Nothing is saved.</p>
      <div class="cms-rule-trial__inputs">
        <Field label="Entry">{(field) => (
          <Select field={field} modelValue={entry} on:change={start}>{own.map((candidate) => <option key={candidate.id} value={candidate.id}>{title(entryKey({ providerId, modelId, recordId: candidate.id }))}</option>)}</Select>
        )}</Field>
        <Field label="Field">{(field) => (
          <Select field={field} modelValue={fieldId} on:change={start}>{fields.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}</Select>
        )}</Field>
        <Rebuild value={computed(() => fields.find((candidate) => candidate.id === fieldId.value)!)}>{(schema) => (
          <Field label="Value" kind={FIELD_KIND_LABELS[schema.kind]}>{(field) => (
            <ValueControl schema={schema} name="Value" field={field} value={value} context={context}
              onChange={(next) => { value.value = next; unreadable.value = null; }} onUnreadable={(message) => { unreadable.value = message; }} />
          )}</Field>
        )}</Rebuild>
      </div>
      <div class="cms-rule-trial__result" aria-live="polite">
        <Rebuild value={result}>{(outcome) => (outcome.status === "unreadable" ? <p>{outcome.message}</p> : <>
          <p class="cms-rule-trial__summary">{outcome.summary}</p>
          <div class="cms-rule-trial__lists"><TrialList name="Now" rows={outcome.before} title={title} /><TrialList name="Then" rows={outcome.after} title={title} /></div>
        </>)}</Rebuild>
      </div>
    </section>
  );
}

function TrialList({ name, rows, title }: { name: string; rows: readonly TrialRow[]; title: (entry: string) => string }): Child {
  return (
    <section aria-label={name}>
      <h4>{name}</h4>
      {rows.length === 0 ? <p>No entries</p> : (
        <ol>{rows.map((row) => <li key={row.entry} data-change={row.change}><span>{title(row.entry)}</span>{row.change === "stays" ? null : <small>{CHANGES[row.change]}</small>}</li>)}</ol>
      )}
    </section>
  );
}
