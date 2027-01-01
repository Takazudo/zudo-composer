// The page's title, description, keywords and what a shared link shows. They
// are fields of the Entry that describes the page and share its one draft.

import { batch, computed, getScope, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { LineIcon } from "../../../components/icons/line-icon";
import { followExternal, memo } from "../../../components/reactive";
import { Button, Field, Input, Textarea, type FieldControl } from "../../../components/ui";
import type { ContentFieldDefinition } from "../../../content/model";
import type { ValueControlContext } from "../../../features/content/value-control";
import { Keyed } from "../../../runtime";
import { imageUse, keywordList, metadataFieldIds, resolvePageHead, socialFieldIds, type PageMetadata } from "../../../site-project/page-head";
import { changedFields, withFields } from "../entry-drafts";
import { createEntryForm, type EntryForm } from "../entry-form";
import { SaveBar, saveShortcut } from "../save-bar";
import type { StudioState } from "../studio-state";
import { TitleInput } from "../title-input";
import { Cover } from "./cover";
import { findSocialImage, openMetadata, siteHead, templateName, type OpenMetadata } from "./metadata-state";
import "./metadata.css";

const asText = (value: JsonValue | undefined) => (typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : "");
const characters = (text: string) => { const count = Array.from(text).length; return `${count} character${count === 1 ? "" : "s"}`; };

export function MetadataForm({ studio, context }: { studio: StudioState; context: ValueControlContext }): Child {
  return <Keyed value={openMetadata(studio)} by={(page) => (page ? `${page.pathname}\n${page.key}` : "")}>{(page) => {
    const open = page.value;
    const form = open && createEntryForm(studio, open.key);
    if (!open) return null;
    return form && !form.missing.value ? <PageForm studio={studio} context={context} page={open} form={form} />
      : <div class="cms-no-hits" role="alert"><p>The entry that holds this page's metadata does not exist any more.</p></div>;
  }}</Keyed>;
}

function PageForm({ studio, context, page, form }: { studio: StudioState; context: ValueControlContext; page: OpenMetadata; form: EntryForm }): Child {
  const scope = getScope();
  const { key, fields: declared, pathname } = page;
  const { drafts } = studio.site;
  const ids = metadataFieldIds(declared);
  const opened = form.values.value;
  const root: Ref<HTMLFormElement> = { current: null };
  const heading: Ref<HTMLHeadingElement> = { current: null };
  const group: Ref<HTMLElement> = { current: null };
  const site = siteHead(studio);
  const head = computed(() => resolvePageHead({ fields: declared, values: form.values.value, site, pathname }));
  const field = (id: string | undefined): ContentFieldDefinition | undefined => form.type.model.document.fields.find((candidate) => candidate.id === id);
  const [title, description, keywords, ogTitle, ogDescription, ogImage] = [declared.title, declared.description, declared.keywords, declared.ogTitle, declared.ogDescription, declared.ogImage].map(field);
  const social = socialFieldIds(declared);
  const own = memo(() => social.filter((id) => { const value = form.values.value[id]; return typeof value === "string" ? value.trim() !== "" : value !== undefined; }));
  const customized = signal(own.value.length > 0);
  const image = findSocialImage(scope, context.services, () => (ogImage ? form.values.value[ogImage.id] : undefined));
  const fallbackImage = site.image === undefined
    ? { name: "No image", source: "Not set", picker: { label: "No image" } }
    : { name: site.name, source: "Site default", picker: {} };
  const picking = signal(false);
  /** Saved, and not what visitors see yet. */
  const drafted = memo(() => {
    const live = form.live.value, saved = form.record.value?.values;
    return live && saved ? changedFields(live, saved).some((id) => ids.includes(id)) : false;
  });

  const save = async () => {
    const problem = await form.submit();
    if (!problem) return;
    studio.frame.notify(problem.message);
    if (ids.includes(problem.fieldId)) studio.focus.value = { entry: key, fieldId: problem.fieldId };
    else studio.openEntry(key, { fieldId: problem.fieldId });
  };
  const cancel = () => {
    const leave = () => studio.setView("content");
    const draft = drafts.get(key);
    const before = draft?.base ?? opened;
    const edited = draft ? changedFields(before, draft.values) : [];
    if (!edited.some((id) => ids.includes(id))) { leave(); return; }
    const kept = edited.every((id) => ids.includes(id)) ? "" : " Other text you typed into this entry stays.";
    studio.dialog.value = {
      kind: "confirm", title: "Discard unsaved changes?", action: "Discard changes",
      message: `${draft!.base ? "Your saved draft will not be affected." : "The metadata goes back to what it was when you opened it."}${kept}`,
      run: () => {
        const now = drafts.get(key);
        if (now) drafts.edit(now.ref, now.base, withFields(now.values, before, ids));
        leave();
      },
    };
  };
  const restore = () => {
    studio.dialog.value = {
      kind: "confirm", title: "Discard metadata draft?", message: "Restore the title, description, keywords and social fields. Other entry edits will be kept.", action: "Discard draft",
      run: async () => {
        const refused = await studio.actions.revert(key, ids);
        if (refused === null) studio.frame.notify("Original metadata restored");
        return refused;
      },
    };
  };
  saveShortcut(scope, form, save);
  form.askRules(scope);
  const toggle = () => {
    customized.value = !customized.value;
    if (customized.value) requestAnimationFrame(() => group.current?.scrollIntoView?.({ block: "nearest" }));
  };

  let answered: unknown = null;
  const focusField = () => {
    const wanted = studio.focus.value;
    if (!root.current || wanted === null || wanted === answered || wanted.entry !== key) return false;
    answered = wanted;
    if (social.includes(wanted.fieldId)) customized.value = true;
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-content-field-id="${CSS.escape(wanted.fieldId)}"] :is(input, textarea, button)`)?.focus());
    return true;
  };
  scope.effect(() => { focusField(); });
  scope.onActivate(() => {
    if (!focusField() && studio.frame.used.current && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  });

  const words = (shown: ContentFieldDefinition, props: Omit<WordsProps, "form" | "field">) => <Words form={form} field={shown} {...props} />;
  return (
    <form ref={root} class="cms-edit-form cms-meta-form" novalidate on:submit={(event) => { event.preventDefault(); void save(); }}>
      <div class="cms-edit-scroll cms-scroll">
        <div class="cms-meta-top">
          <h2 ref={heading} tabindex={-1}>Page metadata</h2>
          <button type="button" class="cms-template-pill" title="View template rules" on:click={() => { studio.dialog.value = { kind: "template" }; }}>
            <LineIcon name="layout-template" size={15} />{templateName(declared)}<LineIcon name="circle-help" size={14} />
          </button>
        </div>
        {page.shared ? <p class="cms-meta-help cms-meta-help--synced">Title and description also update the entry itself.</p> : null}
        <div class="cms-meta-fields">
          {title ? <TitleField form={form} field={title} declared={declared} title={computed(() => head.value.title)} /> : null}
          {description ? words(description, { label: "Description", kind: computed(() => characters(head.value.description)), rows: 3 }) : null}
          {keywords ? words(keywords, { label: "Keywords", kind: keywords.required ? undefined : "Optional", placeholder: "Separate with commas", help: "Use a comma or 、 between keywords.", tidy: (text) => keywordList(text).join(", ") }) : null}
        </div>
        {social.length ? (
          <section ref={group} class="cms-og-group" aria-labelledby="cms-og-heading">
            <div class="cms-og-top">
              <h3 id="cms-og-heading"><LineIcon name="link-2" size={17} />Open Graph</h3>
              <Button size="sm" aria-expanded={customized} aria-controls="cms-og-fields" on:click={toggle}>
                {computed(() => (customized.value ? "Collapse" : "Customize"))}<LineIcon name={computed(() => (customized.value ? "chevron-up" : "chevron-down"))} size={14} />
              </Button>
            </div>
            <p class="cms-meta-help">{computed(() => socialSummary(declared, own.value, site.image))}</p>
            <div id="cms-og-fields" class="cms-meta-fields cms-og-fields" hidden={computed(() => !customized.value)}>
              {ogTitle ? words(ogTitle, { label: "Social title", kind: computed(() => (own.value.includes(ogTitle.id) ? "Custom" : "Page title")), placeholder: computed(() => head.value.title || "Page title") }) : null}
              {ogDescription ? words(ogDescription, { label: "Social description", kind: computed(() => (own.value.includes(ogDescription.id) ? "Custom" : "Page description")), placeholder: computed(() => head.value.description || "Page description"), rows: 3 }) : null}
              {ogImage ? (
                <div data-content-field-id={ogImage.id} role="group" aria-labelledby="cms-og-image-label">
                  <div id="cms-og-image-label" class="cms-image-label">Social image</div>
                  <div class="cms-picked-image">
                    <Cover site={site} image={computed(() => image.value?.url)} />
                    <div>
                      <b>{computed(() => image.value?.name ?? (own.value.includes(ogImage.id) ? image.value === undefined ? "Loading…" : "This image is missing" : fallbackImage.name))}</b>
                      <span>{computed(() => (own.value.includes(ogImage.id) ? "Page override" : fallbackImage.source))}</span>
                    </div>
                    {context.renderAssetPicker ? <Button size="sm" on:click={() => { picking.value = true; }}>Choose image</Button> : null}
                  </div>
                </div>
              ) : null}
              <Show when={computed(() => own.value.length > 0)}>{() => (
                <button type="button" class="cms-text-link cms-og-clear" on:click={() => batch(() => { for (const id of social) form.change(id, undefined); })}><LineIcon name="rotate-ccw" size={14} />Use all defaults</button>
              )}</Show>
            </div>
          </section>
        ) : null}
        <Show when={drafted}>{() => <button type="button" class="cms-text-link cms-reset-one" on:click={restore}><LineIcon name="undo-2" size={14} />Discard metadata draft</button>}</Show>
      </div>
      <SaveBar labels={studio.frame.labels} form={form} of="metadata" onCancel={cancel} />
      <Show when={picking}>{() => context.renderAssetPicker!({
        kind: "image", current: imageRef(form, ogImage), title: "Social image",
        siteDefault: { ...fallbackImage.picker, name: site.name, chosen: ogImage === undefined || !own.value.includes(ogImage.id), cover: () => <Cover site={site} image={computed(() => undefined)} />, onSelect: () => { if (ogImage) form.change(ogImage.id, undefined); } },
        // A picture beside a link is decoration: the link's own title names it.
        onSelect: (use) => { if (ogImage) form.change(ogImage.id, { kind: "image", asset: use.asset, alt: "", decorative: true, caption: "" } as unknown as JsonValue); },
        onClose: () => { picking.value = false; },
      })}</Show>
    </form>
  );
}

const imageRef = (form: EntryForm, field: ContentFieldDefinition | undefined) => (field ? imageUse(form.values.value[field.id])?.asset : undefined);

function socialSummary({ ogTitle, ogDescription, ogImage }: PageMetadata, own: readonly string[], siteImage: string | undefined): string {
  const names = [[ogTitle, "title"], [ogDescription, "description"], [ogImage, "image"]].flatMap(([id, name]) => (id !== undefined && own.includes(id) ? [name] : []));
  if (siteImage === undefined && !(ogImage && own.includes(ogImage))) {
    return names.length ? `Custom ${names.join(", ")}. No image.` : "Uses the page title and description. No image.";
  }
  return names.length ? `Custom ${names.join(", ")}. Empty fields use the defaults.` : "Uses the page title, description and site image.";
}

function TitleField({ form, field, declared, title }: { form: EntryForm; field: ContentFieldDefinition; declared: PageMetadata; title: ReadonlySignal<string> }): Child {
  const value = form.value(field.id);
  const problem = form.problem(field.id);
  return (
    <div data-content-field-id={field.id}>
      <Field controlId="cms-meta-title" label="Title" required kind={computed(() => characters(title.value))}
        error={computed(() => (title.value ? problem.value : "A title is required. You can save a partial draft."))}>
        {(wiring) => <TitleInput field={wiring} value={computed(() => asText(value.value))} suffix={declared.suffix} onInput={(next) => form.change(field.id, next)} />}
      </Field>
    </div>
  );
}

interface WordsProps {
  readonly form: EntryForm;
  readonly field: ContentFieldDefinition;
  readonly label: string;
  readonly kind?: string | ReadonlySignal<string>;
  readonly placeholder?: string | ReadonlySignal<string>;
  readonly help?: string;
  readonly rows?: number;
  /** Puts the text in its usual form once the author moves on. */
  readonly tidy?: (text: string) => string;
}

function Words({ form, field, label, kind, placeholder, help, rows, tidy = (text) => (text.trim() ? text : "") }: WordsProps): Child {
  const value = form.value(field.id);
  const shown = computed(() => asText(value.value));
  const draft = signal(shown.value);
  // Spaces alone are no text of the page's own.
  const valueOf = (text: string) => (!text.trim() ? undefined : field.kind === "list" ? keywordList(text) as string[] : text);
  // A list reads back differently than it was typed, so what was written here never replaces the text in the box.
  let written = shown.value;
  followExternal(getScope(), shown, (next) => { if (next !== written) draft.value = next; written = next; });
  const write = (text: string) => { const next = valueOf(text); written = asText(next); form.change(field.id, next); };
  const input = (event: Event) => write((event.currentTarget as HTMLInputElement).value);
  const leave = () => {
    const next = tidy(draft.value);
    if (next !== draft.value) batch(() => { draft.value = next; write(next); });
  };
  const control = (wiring: FieldControl) => (rows
    ? <Textarea field={wiring} rows={rows} placeholder={placeholder} modelValue={draft} on:input={input} on:blur={leave} />
    : <Input field={wiring} type="text" autocomplete="off" placeholder={placeholder} modelValue={draft} on:input={input} on:blur={leave} />);
  return (
    <div data-content-field-id={field.id}>
      <Field controlId={`cms-meta-${field.id}`} label={label} required={field.required} kind={kind} help={help} error={form.problem(field.id)}>{control}</Field>
    </div>
  );
}
