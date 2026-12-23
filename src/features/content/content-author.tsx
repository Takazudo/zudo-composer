import { computed, getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { formatLibraryTimestampFull } from "../../components/library-page";
import { externalDraft, followExternal, toSignal, type MaybeSignal } from "../../components/reactive";
import { Field, Input, Switch, Textarea, type FieldControl } from "../../components/ui";
import { type ContentEntryRecord, type ContentFieldDefinition } from "../../content";
import { Keyed } from "../../runtime";
import { ArticleAiPanel } from "./article-ai-panel";
import { ContentBooleanControl } from "./boolean-control";
import type { ContentAuthoringController, ContentAuthoringState } from "./controller";
import { EntryHistory } from "./entry-history";
import { contentFieldKindPresentation } from "./field-kind-picker";
import { MarkdownEditor } from "./markdown-editor";
import { deriveSlug } from "./slug";
import { StructuredValueEditor, type ContentAssetPickerRenderer } from "./structured-field-editor";
import type { ProductionProviderIntegration } from "../../app/provider-integration";

/** The route's reporter: it runs an action and shows what it failed with. */
export type ContentAuthorRun = (action: () => void | Promise<void>) => void;

/** An Entry value read as the string a text-shaped control can hold. */
function asText(value: ContentEntryRecord["values"][string] | undefined): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}


export interface ContentEntryAuthorProps {
  state: MaybeSignal<ContentAuthoringState>;
  controller: ContentAuthoringController;
  run: ContentAuthorRun;
  renderAssetPicker?: ContentAssetPickerRenderer;
  assetPickerCapabilities?: { upload: boolean };
  /** The site project an AI candidate renders in; without it a fresh Apply stays blocked. */
  integration?: ProductionProviderIntegration;
}

/**
 * The Entry form: one real widget per field kind.
 *
 * Metadata stops at what this route can answer — id and the two timestamps. An
 * Entry's "used by" is resolved by the Mapping catalogue, which the inspector's
 * Usage tab owns; inventing a count here would mean guessing.
 *
 * One form belongs to one Entry, view and field set: a change of any of them
 * mounts a fresh form, while value changes bind into the mounted controls.
 */
export function ContentEntryAuthor(props: ContentEntryAuthorProps) {
  const state = toSignal(props.state);
  const identity = computed(() => {
    const { entry, model, viewId } = state.value;
    return entry && model ? JSON.stringify([entry.id, model.id, viewId, model.document.fields, model.document.presentation?.views ?? null]) : "";
  });
  return <Keyed value={identity} by={(key) => key}>{(key) => key.value ? <EntryForm {...props} state={state} /> : null}</Keyed>;
}

type EntryValue = ContentEntryRecord["values"][string] | undefined;

/** Number, date and color inputs take no model: the DOM is written only when the value changes from elsewhere. */
function UnmodeledInput({ type, value, field, mono, commit }: { type: "number" | "date" | "color"; value: ReadonlySignal<EntryValue>; field: FieldControl; mono?: boolean; commit(next: EntryValue): void }) {
  const element: Ref<HTMLInputElement> = { current: null };
  let emitted: EntryValue = value.value;
  followExternal(getScope(), value, (next) => {
    if (Object.is(next, emitted)) return;
    emitted = next;
    if (element.current) element.current.value = asText(next);
  });
  const emit = (next: EntryValue) => { emitted = next; commit(next); };
  return (
    <Input
      field={field}
      elementRef={element}
      type={type}
      class={mono ? "sg-content-mono" : undefined}
      value={asText(value.value)}
      on:input={(event) => {
        if (type !== "number") { emit(event.currentTarget.value); return; }
        const numeric = event.currentTarget.valueAsNumber;
        emit(event.currentTarget.value === "" || !Number.isFinite(numeric) ? undefined : numeric);
      }}
    />
  );
}

function EntryForm({ state, controller, run, renderAssetPicker, assetPickerCapabilities, integration }: Omit<ContentEntryAuthorProps, "state"> & { state: ReadonlySignal<ContentAuthoringState> }) {
  const scope = getScope();
  let lastEntry = state.value.entry!;
  const entry = computed(() => { const current = state.value.entry; if (current) lastEntry = current; return lastEntry; });
  const entryId = lastEntry.id;
  const model = state.value.model!;
  const allFields = model.document.fields;
  const view = model.document.presentation?.views.find((item) => item.id === state.value.viewId);
  const fields = view ? view.fieldIds.flatMap((id) => allFields.filter((field) => field.id === id)) : allFields;
  // The auto-slug source is the field the spec names, not whatever happens to
  // be first: a `text` field keyed `title`.
  const titleField = allFields.find((field) => field.kind === "text" && field.key === "title") ?? null;

  // Auto-derivation starts on for a slug this Entry has not filled in — which
  // is every slug of a new Entry, and none of an Entry that already has one.
  const autoSlug = signal<Readonly<Record<string, boolean>>>(Object.fromEntries(
    fields.filter((field) => field.kind === "slug").map((field) => [field.id, titleField !== null && asText(lastEntry.values[field.id]) === ""]),
  ));

  if (titleField !== null) {
    const titleText = computed(() => asText(entry.value.values[titleField.id]));
    scope.effect(() => {
      const derived = deriveSlug(titleText.value);
      const auto = autoSlug.value;
      // Read without tracking: only the title and the switches start a derivation.
      const values = controller.state.entry?.id === entryId ? controller.state.entry.values : lastEntry.values;
      for (const field of fields) {
        if (field.kind !== "slug" || !auto[field.id]) continue;
        // The only write here that no keystroke asked for, so it goes through the
        // route's reporter rather than throwing out of an effect.
        if (derived !== asText(values[field.id])) run(() => controller.updateEntryValue(field.id, derived));
      }
      // The write lands back here as a fresh Entry, so the guard above is what
      // stops this from looping.
    });
  }

  const valueOf = (fieldId: string) => computed(() => entry.value.values[fieldId]);
  const textOf = (fieldId: string) => computed(() => asText(entry.value.values[fieldId]));

  const renderField = (field: ContentFieldDefinition): Child => {
    const controlId = `content-entry-${field.id}`;
    const { label: kindLabel, icon: KindIcon } = contentFieldKindPresentation(field.kind);
    // `Field` renders the kind hint inside the `<label>`, where it would
    // otherwise join the accessible name with no separator between the two
    // spans — "TitleShort text". It is a visual aid for a distinction the
    // control already carries (a number announces as a spinbutton, a date as
    // a date), so it is marked decorative and the name stays the label.
    const kind = <span aria-hidden="true"><KindIcon size="xs" />{kindLabel}</span>;
    const commit = (next: EntryValue) => run(() => controller.updateEntryValue(field.id, next));

    if (["choice", "reference", "reference-list", "object", "list", "asset-use"].includes(field.kind)) {
      return <div class="sg-content-rich-field" data-content-field-id={field.id} data-content-value-path="/"><Field controlId={controlId} label={field.label} required={field.required} kind={kind}>{(control) => <StructuredValueEditor schema={field} field={field} value={valueOf(field.id)} path={[]} controller={controller} run={run} renderAssetPicker={renderAssetPicker} assetPickerCapabilities={assetPickerCapabilities} fieldControl={control} commit={(next) => controller.updateEntryValue(field.id, next)} />}</Field></div>;
    }

    if (field.kind === "markdown") {
      return (
        <MarkdownEditor
          identity={`${entryId}/${field.id}`}
          value={textOf(field.id)}
          label={field.label}
          required={field.required}
          onChange={commit}
        />
      );
    }

    if (field.kind === "boolean") {
      return (
        <ContentBooleanControl id={controlId} class="sg-content-toggle"
          label={field.label} required={field.required} value={valueOf(field.id)} onChange={commit} />
      );
    }

    if (field.kind === "long-text") {
      const draft = externalDraft(scope, textOf(field.id));
      return (
        <Field controlId={controlId} label={field.label} required={field.required} kind={kind}>
          {(control) => <Textarea field={control} rows={6} modelValue={draft} on:input={(event) => commit(event.currentTarget.value)} />}
        </Field>
      );
    }

    if (field.kind === "slug") {
      const draft = externalDraft(scope, textOf(field.id));
      const auto = computed(() => autoSlug.value[field.id] ?? false);
      return (
        <Field controlId={controlId} label={field.label} required={field.required} kind={kind}>
          {(control) => (
            <div class="sg-content-slug">
              <Input
                field={control}
                class="sg-content-mono"
                modelValue={draft}
                on:input={(event) => {
                  // Typing the slug by hand is what retires the derivation.
                  // Both happen in this one handler, so the derivation sees
                  // the switch already off and leaves the typed value alone.
                  if (auto.value) autoSlug.value = { ...autoSlug.value, [field.id]: false };
                  commit(event.currentTarget.value);
                }}
              />
              {titleField === null ? null : (
                <Switch
                  id={`${controlId}-auto`}
                  label="Auto from title"
                  checked={auto}
                  onCheckedChange={(checked) => { autoSlug.value = { ...autoSlug.value, [field.id]: checked }; }}
                />
              )}
            </div>
          )}
        </Field>
      );
    }

    if (field.kind === "number" || field.kind === "date" || field.kind === "color") {
      const type = field.kind;
      return (
        <Field controlId={controlId} label={field.label} required={field.required} kind={kind}>
          {(control) => <UnmodeledInput type={type} value={valueOf(field.id)} field={control} commit={commit} />}
        </Field>
      );
    }

    const draft = externalDraft(scope, textOf(field.id));
    return (
      <Field controlId={controlId} label={field.label} required={field.required} kind={kind}>
        {(control) => (
          <Input
            field={control}
            type={field.kind === "url" ? "url" : "text"}
            class={field.kind === "url" ? "sg-content-mono" : undefined}
            modelValue={draft}
            on:input={(event) => commit(event.currentTarget.value)}
          />
        )}
      </Field>
    );
  };

  return (
    <div class="sg-content-form">
      {fields.map(renderField)}

      <section class="sg-content-group">
        <h3 class="sg-content-group__title">Metadata</h3>
        <dl class="sg-content-meta">
          <div class="sg-content-meta__row">
            <dt>ID</dt>
            <dd><code class="sg-content-mono">{entryId}</code></dd>
          </div>
          <div class="sg-content-meta__row">
            <dt>Created</dt>
            <dd>{formatLibraryTimestampFull(lastEntry.createdAt)}</dd>
          </div>
          <div class="sg-content-meta__row">
            <dt>Updated</dt>
            <dd>{computed(() => formatLibraryTimestampFull(entry.value.updatedAt))}</dd>
          </div>
        </dl>
      </section>
      <ArticleAiPanel controller={controller} state={state} entry={entry} fields={allFields} integration={integration} />
      <EntryHistory controller={controller} entry={entry} fields={allFields} refreshKey={computed(() => `${entry.value.updatedAt}:${state.value.saveStatus}`)} notice={computed(() => state.value.historyNotice)} />
    </div>
  );
}
