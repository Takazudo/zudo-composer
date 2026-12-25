// One control per field of the open Entry, in the order its Content type lists them.

import { batch, computed, getScope, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { Field, SegmentedControl, Switch, type FieldControl } from "../../components/ui";
import type { ContentFieldDefinition } from "../../content/model";
import { FIELD_KIND_LABELS } from "../../features/content/field-kinds";
import { deriveSlug } from "../../features/content/slug";
import { isGroupedValue, ValueControl, type ValueControlContext } from "../../features/content/value-control";
import { encodeContentValuePath } from "../route-intents";
import type { EntryForm } from "./entry-form";
import { metadataOnlyFields } from "./entry-notes";
import { entryTextFields } from "./entry-text";
import { titleSuffix } from "./field-problems";
import type { StudioState } from "./studio-state";
import { TitleInput } from "./title-input";

/** From this many fields on, those of the clicked place come first. */
const LONG_FORM = 10;
const CONTROLS = ".cm-content, input:not([type='hidden']), textarea, select, button";
const TYPED = new Set<ContentFieldDefinition["kind"]>(["text", "long-text", "markdown", "slug", "url"]);

const asText = (value: JsonValue | undefined) => (typeof value === "string" ? value : "");

export interface EntryFieldsProps {
  studio: StudioState;
  form: EntryForm;
  context: ValueControlContext;
  /** Takes the focus when no field asks for it. */
  heading: Ref<HTMLElement>;
}

export function EntryFields({ studio, form, context, heading }: EntryFieldsProps): Child {
  const scope = getScope();
  const box: Ref<HTMLDivElement> = { current: null };
  const { type, key } = form;
  const { index, working } = studio.site;
  const elsewhere = working.value && index.value ? metadataOnlyFields(working.value, index.value, key) : [];
  const { presentation } = type.model.document;
  const declared = type.model.document.fields.filter((field) => !elsewhere.includes(field.id));
  const chosen = studio.place.value;
  const clicked = chosen?.entry === key ? form.info.value?.placements.find((place) => place.pathname === chosen.pathname && place.label === chosen.label)?.fields ?? [] : [];
  const fields = declared.length > LONG_FORM && clicked.length ? [...declared].sort((left, right) => Number(clicked.includes(right.id)) - Number(clicked.includes(left.id))) : declared;
  const paired = fields[0]?.kind === "text" && fields[1]?.kind === "text" && fields[2]?.kind === "long-text";
  const view = signal("");
  const views = presentation?.views ?? [];

  // An address nobody chose yet follows the title until it is typed by hand.
  const slugField = declared.find((field) => field.kind === "slug" && field.id === type.addressField);
  const { title: named } = entryTextFields(type.model, type.single, studio.presentation.entries);
  const nameField = declared.find((field) => field.kind === "text" && field === named);
  const follows = signal(slugField !== undefined && nameField !== undefined && !asText(form.values.value[slugField.id]).trim());
  const offersSlug = follows.value;
  const change = (field: ContentFieldDefinition, next: JsonValue | undefined) => batch(() => {
    form.change(field.id, next);
    if (field === slugField) follows.value = false;
    else if (field === nameField && slugField && follows.value) form.change(slugField.id, deriveSlug(asText(next)));
  });

  /** The preview turns to a place that shows the field, unless the one it shows already does. */
  const point = (fieldId: string) => batch(() => {
    if (studio.fieldId.value === fieldId) return;
    studio.fieldId.value = fieldId;
    if (fieldId === type.orderField) return;
    const places = form.info.value?.placements ?? [];
    const here = studio.place.value;
    if (places.some((place) => here?.entry === key && place.pathname === here.pathname && place.label === here.label && place.fields.includes(fieldId))) return;
    const showing = places.filter((place) => place.fields.includes(fieldId));
    const next = showing.find((place) => place.pathname === studio.page.value?.pathname) ?? showing[0];
    if (next) studio.turnToPlace(key, next);
  });

  const focusControl = (fieldId: string, valuePath?: readonly (string | number)[]) => {
    const field = box.current?.querySelector<HTMLElement>(`[data-content-field-id="${CSS.escape(fieldId)}"]`);
    if (!field) return false;
    view.value = "";
    const part = valuePath?.length ? field.querySelector<HTMLElement>(`[data-content-value-path="${CSS.escape(encodeContentValuePath(valuePath))}"]`) : null;
    const target = part ?? field;
    const settle = (control: HTMLElement | null) => {
      const scroller = field.closest<HTMLElement>(".cms-scroll");
      if (scroller) {
        const shown = scroller.getBoundingClientRect(), wanted = target.getBoundingClientRect();
        if (wanted.top < shown.top || wanted.bottom > shown.bottom) scroller.scrollTop += wanted.top - shown.top - 58;
      }
      control?.focus({ preventScroll: true });
    };
    // The Markdown source arrives a moment after its field.
    const source = !part && declared.find((candidate) => candidate.id === fieldId)?.kind === "markdown";
    const waitUntil = performance.now() + 3000;
    const attempt = () => {
      if (scope.abortSignal.aborted) return;
      const control = target.querySelector<HTMLElement>(source ? ".cm-content" : CONTROLS);
      if (!control && source && performance.now() < waitUntil) requestAnimationFrame(attempt);
      else settle(control ?? (target.tabIndex >= 0 || target.hasAttribute("tabindex") ? target : null));
    };
    attempt();
    return true;
  };
  let handled: unknown = null;
  let mounted = false;
  const answer = () => {
    const wanted = studio.focus.value;
    if (!mounted || wanted === null || wanted === handled || wanted.entry !== key) return false;
    handled = wanted;
    return focusControl(wanted.fieldId, wanted.valuePath);
  };
  scope.effect(() => { answer(); });
  scope.onActivate(() => {
    mounted = true;
    if (answer()) return;
    const first = form.fresh.value ? fields.find((field) => TYPED.has(field.kind)) : undefined;
    if (first && focusControl(first.id)) return;
    if (studio.frame.used.current) heading.current?.focus({ preventScroll: true });
  });

  return <>
    {views.length ? (
      <SegmentedControl label="Fields shown" class="cms-field-views" options={[{ value: "", label: "All" }, ...views.map(({ id, label }) => ({ value: id, label }))]} value={view} onChange={(next) => { view.value = next; }} />
    ) : null}
    <div ref={box} class={paired ? "cms-field-set cms-field-set--pair" : "cms-field-set"}>
      {fields.map((field) => {
        const value = form.value(field.id);
        const suffix = index.value ? titleSuffix(index.value, key, field.id) : undefined;
        const others = field.kind === "url" ? [...new Set(type.entries.flatMap((other) => (other === key ? [] : asText(index.value?.entry(other)?.record.values[field.id]) || [])))].sort() : undefined;
        const words = asText(value.value);
        const counted = field.kind === "long-text" || field.kind === "markdown" || (field.kind === "text" && words.length > 80);
        const control = (wiring: FieldControl) => (suffix !== undefined
          ? <TitleInput field={wiring} value={computed(() => asText(value.value))} suffix={suffix} onInput={(next) => change(field, next)} />
          : <ValueControl schema={field} name={field.label} field={wiring} value={value} context={context} suggestions={others}
            from={field.id === type.orderField ? 1 : undefined} onChange={(next) => change(field, next)} onUnreadable={(message) => form.unreadable(field.id, message)} />);
        return (
          <div class={field.id === type.orderField ? "cms-entry-field cms-entry-field--order" : "cms-entry-field"} data-content-field-id={field.id}
            hidden={computed(() => view.value !== "" && !views.some((candidate) => candidate.id === view.value && candidate.fieldIds.includes(field.id)))}
            on:focusin={() => point(field.id)}>
            <Field controlId={`content-entry-${field.id}`} label={field.label} required={field.required} group={isGroupedValue(field)} error={form.problem(field.id)}
              kind={counted ? computed(() => `${asText(value.value).length} · ${FIELD_KIND_LABELS[field.kind]}`) : FIELD_KIND_LABELS[field.kind]}>{control}</Field>
            {field === slugField && offersSlug ? <Switch class="cms-entry-field__follow" label="Auto from title" checked={follows} onCheckedChange={(on) => batch(() => {
              follows.value = on;
              if (on && nameField) { form.change(field.id, deriveSlug(asText(form.values.value[nameField.id]))); follows.value = true; }
            })} /> : null}
          </div>
        );
      })}
    </div>
  </>;
}
