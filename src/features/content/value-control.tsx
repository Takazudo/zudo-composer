// One control per kind of value, for a whole field and for a part of a group
// or list alike. A control writes a value only when it is one: text that is no
// number yet, for example, stays in the box and is reported instead.

import { computed, flush, For, getScope, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { encodeContentValuePath } from "../../app/route-intents";
import { LineIcon } from "../../components/icons/line-icon";
import { externalDraft, followExternal, keyedBy } from "../../components/reactive";
import { Rebuild } from "../../components/rebuild";
import { Button, Checkbox, Field, Input, Select, Textarea, fieldLabelId, type FieldControl } from "../../components/ui";
import { createDomId } from "../../components/use-dom-id";
import type { ContentEntryRef, ContentRecordRef, ContentValueSchema } from "../../content/model";
import { AssetUseCard, type ContentAssetPickerRenderer } from "./asset-use-card";
import { FIELD_KIND_LABELS } from "./field-kinds";
import type { FieldControlServices, ReferenceEntry } from "./field-services";
import { MarkdownEditor } from "./markdown-editor";
import "./value-control.css";

/** What every control of one form shares. */
export interface ValueControlContext {
  readonly services: FieldControlServices;
  readonly renderAssetPicker?: ContentAssetPickerRenderer;
  /** Files can be uploaded from the picker. */
  readonly upload?: boolean;
  /** Says in passing what a button did. */
  notify(message: string): void;
}

type Value = JsonValue | undefined;

export interface ValueControlProps<Schema extends ContentValueSchema = ContentValueSchema> {
  /** Fixed for the control's lifetime. */
  schema: Schema;
  value: ReadonlySignal<Value>;
  /** What the value is called, for a control outside a `Field`. */
  name: string;
  /** The wiring of the `Field` around the control, which then carries the name. */
  field?: FieldControl;
  /** Where the value sits inside its Content field. */
  path?: readonly (string | number)[];
  context: ValueControlContext;
  /** Values other Entries use here, offered while typing an address. */
  suggestions?: readonly string[];
  /** A counting number: whole and from here up. */
  from?: number;
  /** A row of a list: its value can be changed but not taken away. */
  row?: boolean;
  onChange(next: Value): void;
  /** Told what is wrong while the box holds text that is no value yet, and null once it is one. */
  onUnreadable?(message: string | null): void;
}

type ControlOf<Kind extends ContentValueSchema["kind"]> = ValueControlProps<Extract<ContentValueSchema, { kind: Kind }>>;

const GROUPED: ReadonlySet<ContentValueSchema["kind"]> = new Set(["markdown", "object", "list", "reference-list", "asset-use"]);

/** The value has several controls, or one a `<label>` cannot name. */
export const isGroupedValue = (schema: ContentValueSchema): boolean => GROUPED.has(schema.kind);

const text = (value: Value) => (typeof value === "string" || typeof value === "number" ? String(value) : "");
/** Text past this length no longer reads in a single line. */
const ONE_LINE = 80;

export function ValueControl(props: ValueControlProps): Child {
  switch (props.schema.kind) {
    case "text": case "long-text": return <TextControl {...props} />;
    case "url": return <UrlControl {...props} />;
    case "number": return <NumberControl {...props} />;
    case "date": case "color": return <PickerControl {...props} />;
    case "boolean": return <BooleanControl {...props} />;
    case "choice": return <ChoiceControl {...props as ControlOf<"choice">} />;
    case "markdown": return <MarkdownControl {...props} />;
    case "reference": return <ReferenceControl {...props as ControlOf<"reference">} />;
    case "reference-list": return <ReferenceListControl {...props as ControlOf<"reference-list">} />;
    case "object": return <ObjectControl {...props as ControlOf<"object">} />;
    case "list": return <ListControl {...props as ControlOf<"list">} />;
    case "asset-use": return <AssetUseCard kind={props.schema.use} value={props.value} context={props.context} onChange={props.onChange} />;
    default: return <LineControl {...props} />;
  }
}

/** The attributes that name a control: its `Field`'s wiring, or a name of its own. */
const named = ({ field, name }: Pick<ValueControlProps, "field" | "name">) => (field ? { field } : { "aria-label": name });

function LineControl(props: ValueControlProps): Child {
  const draft = externalDraft(getScope(), computed(() => text(props.value.value)));
  return <Input {...named(props)} verbatim type="text" modelValue={draft} on:input={(event) => props.onChange(event.currentTarget.value)} />;
}

function TextControl(props: ValueControlProps): Child {
  const draft = externalDraft(getScope(), computed(() => text(props.value.value)));
  const { length } = draft.value;
  const long = props.schema.kind === "long-text";
  if (!long && length <= ONE_LINE) return <Input {...named(props)} type="text" modelValue={draft} on:input={(event) => props.onChange(event.currentTarget.value)} />;
  const tall = long && length > 140;
  return <Textarea {...named(props)} class={tall ? "cms-textarea--tall" : undefined} rows={tall ? 7 : long ? 4 : 3} modelValue={draft} on:input={(event) => props.onChange(event.currentTarget.value)} />;
}

function UrlControl(props: ValueControlProps): Child {
  const draft = externalDraft(getScope(), computed(() => text(props.value.value)));
  const listId = createDomId();
  const { suggestions = [] } = props;
  const element: Ref<HTMLInputElement> = { current: null };
  // zudo-react 10.1 accepts <datalist> but refuses the `list` attribute that points to it.
  if (suggestions.length) getScope().onActivate(() => element.current!.setAttribute("list", listId));
  return <>
    <Input {...named(props)} verbatim elementRef={element} type="text" inputmode="url" placeholder="/ or https://" modelValue={draft} on:input={(event) => props.onChange(event.currentTarget.value)} />
    {suggestions.length ? <datalist id={listId}>{suggestions.map((value) => <option value={value} />)}</datalist> : null}
  </>;
}

/** Inputs whose text the browser owns take no model: their text is replaced only when the value changes from elsewhere. */
function browserOwned({ value, onUnreadable }: ValueControlProps) {
  const element: Ref<HTMLInputElement> = { current: null };
  let written = text(value.value);
  followExternal(getScope(), value, (next) => {
    const shown = text(next);
    if (shown === written) return;
    written = shown;
    if (element.current) element.current.value = shown;
    onUnreadable?.(null);
  });
  return { element, emit: (next: Value) => { written = text(next); return next; } };
}

function NumberControl(props: ValueControlProps): Child {
  const { element, emit } = browserOwned(props);
  return <Input {...named(props)} elementRef={element} type="number" min={props.from === undefined ? undefined : String(props.from)} step={props.from === undefined ? "any" : "1"} value={text(props.value.value)} on:input={(event) => {
    const { value: typed, valueAsNumber: number, validity } = event.currentTarget;
    const empty = typed === "" && !validity.badInput;
    if (empty ? props.row : !Number.isFinite(number)) { props.onUnreadable?.("Enter a number"); return; }
    props.onChange(emit(empty ? undefined : number));
  }} />;
}

function PickerControl(props: ValueControlProps): Child {
  const { element, emit } = browserOwned(props);
  return <Input {...named(props)} elementRef={element} type={props.schema.kind as "date" | "color"} value={text(props.value.value)} on:input={(event) => props.onChange(emit(event.currentTarget.value))} />;
}

/** An unset value stays unset until the author chooses. */
function BooleanControl(props: ValueControlProps): Child {
  const draft = externalDraft(getScope(), computed(() => (typeof props.value.value === "boolean" ? String(props.value.value) : "")));
  return (
    <Select {...named(props)} modelValue={draft} on:change={(event) => { const { value } = event.currentTarget; props.onChange(value === "" ? undefined : value === "true"); }}>
      <option value="" disabled={props.row || props.field?.required}>Not set</option>
      <option value="true">Yes</option>
      <option value="false">No</option>
    </Select>
  );
}

function ChoiceControl(props: ControlOf<"choice">): Child {
  const { options } = props.schema;
  const draft = externalDraft(getScope(), computed(() => { const current = text(props.value.value); return options.some((option) => option.value === current) ? current : ""; }));
  return (
    <Select {...named(props)} modelValue={draft} on:change={(event) => props.onChange(event.currentTarget.value || undefined)}>
      <option value="">Select an option</option>
      {options.map((option) => <option value={option.value}>{option.label}</option>)}
    </Select>
  );
}

function MarkdownControl(props: ValueControlProps): Child {
  const own = createDomId();
  return <>
    {props.field ? null : <span id={own} class="cms-sr-only">{props.name}</span>}
    <MarkdownEditor identity={own} label={props.name} labelledBy={props.field ? fieldLabelId(props.field.controlId) : own} required={props.field?.required} invalid={props.field?.invalid} describedBy={props.field?.describedBy} initialMode="edit"
      value={computed(() => text(props.value.value))} onChange={props.onChange} />
  </>;
}

const sameRef = (left: ContentEntryRef, right: ContentEntryRef) => left.recordId === right.recordId && left.modelId === right.modelId && left.providerId === right.providerId;
const isRef = (value: Value): boolean => typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as Record<string, unknown>).recordId === "string";
const optionText = (entry: ReferenceEntry) => (entry.draft ? `${entry.label} · Draft` : entry.label);

/** The Entries of a target, stable until one of them is renamed, added or removed. */
const candidates = (services: FieldControlServices, target: ContentRecordRef) =>
  keyedBy(() => services.references(target), (entries) => JSON.stringify(entries.map((entry) => [entry.ref.recordId, entry.label, entry.draft])));

function ReferenceControl(props: ControlOf<"reference">): Child {
  const found = candidates(props.context.services, props.schema.target);
  const chosen = computed(() => (isRef(props.value.value) ? props.value.value as unknown as ContentEntryRef : null));
  const missing = computed(() => (chosen.value && !found.value.some((entry) => sameRef(entry.ref, chosen.value!)) ? chosen.value.recordId : null));
  // A select takes static options, so it is rebuilt when the choices change.
  const choices = keyedBy(() => ({ entries: found.value, missing: missing.value }), ({ entries, missing: gone }) => JSON.stringify([entries.map((entry) => [entry.ref.recordId, optionText(entry)]), gone]));
  return <Rebuild value={choices}>{({ entries, missing: gone }) => {
    const draft = externalDraft(getScope(), computed(() => chosen.value?.recordId ?? ""));
    return (
      <Select {...named(props)} modelValue={draft} on:change={(event) => { const entry = entries.find((candidate) => candidate.ref.recordId === event.currentTarget.value); props.onChange(entry?.ref as unknown as Value); }}>
        <option value="">Select an option</option>
        {entries.map((entry) => <option value={entry.ref.recordId}>{optionText(entry)}</option>)}
        {gone === null ? null : <option value={gone} disabled>{`Missing entry · ${gone}`}</option>}
      </Select>
    );
  }}</Rebuild>;
}

function ReferenceListControl({ schema, value, name, path = [], context, onChange }: ControlOf<"reference-list">): Child {
  const found = candidates(context.services, schema.target);
  const chosen = computed(() => (Array.isArray(value.value) ? value.value : []) as unknown as readonly ContentEntryRef[]);
  const commit = (next: readonly ContentEntryRef[]) => onChange(next.length ? next as unknown as Value : undefined);
  const known = (ref: ContentEntryRef) => found.value.find((entry) => sameRef(entry.ref, ref));
  const at = (ref: ContentEntryRef) => chosen.value.findIndex((item) => sameRef(item, ref));
  const without = (ref: ContentEntryRef) => chosen.value.filter((item) => !sameRef(item, ref));
  const move = (from: number, to: number) => { const next = [...chosen.value]; next.splice(to, 0, ...next.splice(from, 1)); commit(next); };
  // The boxes already show a choice without an order, except one that names no Entry.
  const listed = computed(() => (schema.ordered ? chosen.value : chosen.value.filter((ref) => !known(ref))));
  return (
    <div class="cms-value-links">
      <div class="cms-value-links__choices"><For each={found} by={(entry) => JSON.stringify([entry.ref.recordId, optionText(entry)])}>{(entry) => {
        const { ref } = entry.value;
        return <Checkbox label={optionText(entry.value)} checked={computed(() => chosen.value.some((item) => sameRef(item, ref)))} onCheckedChange={(on) => commit(on ? [...without(ref), ref] : without(ref))} />;
      }}</For></div>
      <ol class="cms-value-links__chosen" aria-label={`${name}, chosen`}><For each={listed} by={(ref) => ref.recordId}>{(ref) => {
        const label = computed(() => known(ref.value)?.label ?? `Missing entry · ${ref.value.recordId}`);
        const index = computed(() => at(ref.value));
        return (
          <li tabindex={-1} data-content-value-path={computed(() => encodeContentValuePath([...path, Math.max(index.value, 0)]))}>
            <span>{label}</span>
            {schema.ordered ? <>
              <Button variant="ghost" size="xs" iconOnly aria-label={computed(() => `Move ${label.value} up`)} disabled={computed(() => index.value === 0)} on:click={() => move(index.value, index.value - 1)}><LineIcon name="chevron-up" size={15} /></Button>
              <Button variant="ghost" size="xs" iconOnly aria-label={computed(() => `Move ${label.value} down`)} disabled={computed(() => index.value === chosen.value.length - 1)} on:click={() => move(index.value, index.value + 1)}><LineIcon name="chevron-down" size={15} /></Button>
            </> : null}
            <Button variant="ghost" size="xs" iconOnly aria-label={computed(() => `Remove ${label.value}`)} on:click={() => commit(without(ref.value))}><LineIcon name="x" size={15} /></Button>
          </li>
        );
      }}</For></ol>
    </div>
  );
}

/** Tells the form what is wrong with the parts of a value, one at a time. */
function partReports(report: ValueControlProps["onUnreadable"]) {
  const wrong = new Map<string | number, string>();
  const tell = () => report?.([...wrong.values()][0] ?? null);
  return {
    say(part: string | number, name: string, message: string | null) {
      if (message === null) wrong.delete(part); else wrong.set(part, `${name}: ${message}`);
      tell();
    },
    /** After a part was written. The form takes that as the whole value being one again. */
    written(part: string | number) { wrong.delete(part); if (wrong.size) tell(); },
    /** The rows from here on are other ones now. */
    forget(from: number) { for (const part of [...wrong.keys()]) if (Number(part) >= from) wrong.delete(part); if (wrong.size) tell(); },
  };
}

function ObjectControl({ schema, value, name, field, path = [], context, onChange, onUnreadable }: ControlOf<"object">): Child {
  const reports = partReports(onUnreadable);
  const parts = computed(() => (value.value && typeof value.value === "object" && !Array.isArray(value.value) ? value.value as Readonly<Record<string, JsonValue>> : {}));
  const prefix = field?.controlId ?? createDomId();
  return (
    <div class="cms-value-group" {...(field ? {} : { role: "group" as const, "aria-label": name })}>
      {schema.fields.map((part) => (
        <div data-content-value-path={encodeContentValuePath([...path, part.id])}>
          <Field controlId={`${prefix}-${part.id}`} label={part.label} required={part.required} kind={FIELD_KIND_LABELS[part.kind]} group={isGroupedValue(part)}>{(control) => (
            <ValueControl schema={part} name={part.label} field={control} path={[...path, part.id]} value={computed(() => parts.value[part.id])} context={context}
              onUnreadable={(message) => reports.say(part.id, part.label, message)} onChange={(next) => {
                const updated = { ...parts.value };
                if (next === undefined || next === "") delete updated[part.id]; else updated[part.id] = next;
                onChange(Object.keys(updated).length ? updated : undefined);
                reports.written(part.id);
              }} />
          )}</Field>
        </div>
      ))}
    </div>
  );
}

function ListControl({ schema, value, name, path = [], context, onChange, onUnreadable }: ControlOf<"list">): Child {
  const box: Ref<HTMLDivElement> = { current: null };
  const reports = partReports(onUnreadable);
  const items = computed(() => (Array.isArray(value.value) ? value.value : []));
  /** How often each row was made anew, so that its boxes hold the value that moved up into it. */
  const made: number[] = [];
  const slots = keyedBy(() => items.value.map((_, index) => ({ index, made: made[index] ?? 0 })), JSON.stringify);
  const commit = (next: readonly JsonValue[]) => onChange(next.length ? next as JsonValue : undefined);
  /** The focus never falls out of the list when a row comes or goes. */
  const focusRow = async (index: number) => {
    await flush();
    const row = index < 0 ? null : box.current?.querySelector<HTMLElement>(`[data-content-value-path="${CSS.escape(encodeContentValuePath([...path, index]))}"]`);
    (row?.querySelector<HTMLElement>("input, textarea, select, button") ?? box.current?.querySelector<HTMLElement>(":scope > button"))?.focus();
  };
  const write = (index: number, next: Value) => {
    commit(items.value.map((item, at) => (at === index ? next ?? emptyValue(schema.item) : item)));
    reports.written(index);
  };
  const remove = (index: number) => {
    for (let row = index; row < items.value.length; row += 1) made[row] = (made[row] ?? 0) + 1;
    commit(items.value.filter((_, at) => at !== index));
    reports.forget(index);
    void focusRow(Math.min(index, items.value.length - 1));
  };
  return (
    <div ref={box} class="cms-value-list">
      <For each={slots} by={(slot) => JSON.stringify(slot)}>{(slot) => {
        const { index } = slot.value;
        return (
          <div class="cms-value-list__item" data-content-value-path={encodeContentValuePath([...path, index])}>
            <div><ValueControl schema={schema.item} name={`${name} ${index + 1}`} row path={[...path, index]} value={computed(() => items.value[index])} context={context}
              onUnreadable={(message) => reports.say(index, `Item ${index + 1}`, message)} onChange={(next) => write(index, next)} /></div>
            <Button variant="ghost" iconOnly aria-label={`Remove ${name} ${index + 1}`} on:click={() => remove(index)}><LineIcon name="x" size={15} /></Button>
          </div>
        );
      }}</For>
      <Button size="sm" on:click={() => { commit([...items.value, emptyValue(schema.item)]); void focusRow(items.value.length - 1); }}><LineIcon name="plus" size={15} />Add item</Button>
    </div>
  );
}

function emptyValue(schema: ContentValueSchema): JsonValue {
  if (schema.kind === "boolean") return false;
  if (schema.kind === "number") return 0;
  if (schema.kind === "object") return {};
  if (schema.kind === "list" || schema.kind === "reference-list") return [];
  return "";
}
