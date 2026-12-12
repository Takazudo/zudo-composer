import { computed, Show, signal, type Ref, type Child } from "@takazudo/zfb/zudo-react";
import { Rebuild } from "../../components/rebuild";
import { Button, Field, Input, Select } from "../../components/ui";
import type { ContentEntryRecord, ContentModelRecord } from "../../content";
import { evaluateCollectionQuery, type MappingCollectionQuery } from "../../mapping";
import { writeDomValue } from "./signals";
import { entryLabel } from "./presentation";

interface QueryExperimentProps {
  model: ContentModelRecord;
  providerId: string;
  entries: readonly ContentEntryRecord[];
  current: readonly ContentEntryRecord[];
  query: MappingCollectionQuery;
  applyLimit: (limit: number) => void;
}

export function QueryExperiment(props: QueryExperimentProps): Child {
  const open = signal(false);
  return <>
    <Button size="sm" aria-expanded={computed(() => String(open.value))} on:click={() => { open.value = !open.value; }}>
      {computed(() => open.value ? "End simulation" : "Test query changes")}
    </Button>
    <Show when={open}>{() => <Trial {...props} />}</Show>
  </>;
}

function Trial({ model, providerId, entries, current, query, applyLimit }: QueryExperimentProps): Child {
  const choices = query.conditions.flatMap(({ fieldId, operator, value }) => {
    const field = model.document.fields.find((item) => item.id === fieldId);
    if (operator !== "equals" || typeof value !== "boolean" || field?.kind !== "boolean") return [];
    return entries
      .filter((entry) => entry.modelId === model.id && entry.values[fieldId] !== value
        && (query.publication === "include-drafts" || entry.lifecycle === "published"))
      .map((entry) => ({ field, value, entry }));
  });
  const choice = signal("");
  const limit = signal(String(query.limit));
  const limitRef: Ref<HTMLInputElement> = { current: null };
  writeDomValue(limitRef, () => limit.value);
  const validLimit = computed(() => Number.isInteger(Number(limit.value)) && Number(limit.value) >= 1 && Number(limit.value) <= 1000);
  const previous = new Map(current.map((entry, index) => [entry.id, index + 1]));
  const preview = computed(() => {
    if (!validLimit.value) return null;
    const test = choice.value ? choices[Number(choice.value)] : undefined;
    const candidates = test ? entries.map((entry) => entry === test.entry
      ? { ...entry, values: { ...entry.values, [test.field.id]: test.value } }
      : entry) : entries;
    return evaluateCollectionQuery({ model, providerId, entries: candidates, query: { ...query, limit: Number(limit.value) } });
  });

  return (
    <div class="cms-mapping-query__body">
      <p class="cms-mapping-query__help">Simulations use the current filters, order and pins. Content stays unchanged.</p>
      {choices.length ? <Field label="Simulate a field change">
        {(field) => <Select size="sm" field={field} modelValue={choice} on:change={(event) => { choice.value = event.currentTarget.value; }}>
          <option value="">Use current values</option>
          {choices.map(({ field: source, value, entry }, index) => (
            <option key={index} value={String(index)}>{`${entryLabel(entry, model)} (${entry.id}) · ${source.label} = ${String(value)}`}</option>
          ))}
        </Select>}
      </Field> : null}
      <Field label="Trial limit">
        {(field) => <Input size="sm" field={field} type="number" min="1" max="1000" step="1" elementRef={limitRef} value={String(query.limit)} on:input={(event) => { limit.value = event.currentTarget.value; }} />}
      </Field>
      <div class="cms-mapping-query__result" aria-live="polite">
        <Rebuild value={preview}>{(result) => {
          if (!result) return <p>Enter a whole number from 1 to 1000.</p>;
          if (result.status === "blocked") return <p>{result.diagnostics.map((item) => item.message).join(" ")}</p>;
          const included = new Set(result.entries.map((entry) => entry.id));
          const removed = current.filter((entry) => !included.has(entry.id));
          const changed = removed.length > 0 || result.entries.some((entry, index) => previous.get(entry.id) !== index + 1);
          return <>
            <strong>{changed ? "Simulated order" : "Membership and order unchanged"}</strong>
            <ol>{result.entries.map((entry, index) => {
              const before = previous.get(entry.id);
              return <li key={entry.id}><span title={entry.id}>{index + 1}. {entryLabel(entry, model)}</span>
                <small>{before === undefined ? "Added" : before !== index + 1 ? `Was #${before}` : ""}</small></li>;
            })}</ol>
            {removed.length ? <p>Leaves result: {removed.map((entry) => entryLabel(entry, model)).join(", ")}</p> : null}
          </>;
        }}</Rebuild>
      </div>
      <Button size="sm" variant="ghost" on:click={() => { choice.value = ""; limit.value = String(query.limit); }}>Reset simulation</Button>
      <Button size="sm" disabled={computed(() => !validLimit.value || Number(limit.value) === query.limit || !!choice.value)}
        on:click={() => applyLimit(Number(limit.value))}>Apply limit</Button>
      {computed(() => choice.value ? "Choose current values before applying a limit." : "")}
    </div>
  );
}
