// How an Entry reads in a list row: one title and one line under it. A host
// names the two fields per Content type; without that the first text fields
// serve, preferring the keys that usually carry a name or a summary.

import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentEntryRecord, ContentFieldDefinition, ContentModelRecord } from "../../content/model";

/**
 * Field keys (or ids) per Content type that name its Entries. A subtitle may
 * also be a sentence around field keys, such as `{count} pieces`.
 */
export type EntryPresentation = Readonly<Record<string, { readonly title?: string; readonly subtitle?: string }>>;

export interface EntryText {
  readonly title: string;
  readonly subtitle: string;
}

const TITLE_KEYS = ["title", "name", "heading", "question", "label"];
const SUBTITLE_KEYS = ["description", "subtitle", "summary", "tagline", "excerpt", "intro", "lead", "answer", "role", "body"];
const TEXT_KINDS = new Set<ContentFieldDefinition["kind"]>(["text", "long-text", "markdown", "slug", "date", "number", "url", "choice"]);

/** A field value as one line of plain text. References need `resolve`; anything without text reads as empty. */
export function plainText(field: ContentFieldDefinition, value: JsonValue | undefined, resolve: (value: JsonValue) => string = () => ""): string {
  if (value === undefined || value === null) return "";
  if (field.kind === "choice") return field.options.find((option) => option.value === value)?.label ?? (typeof value === "string" ? value : "");
  if (field.kind === "reference") return resolve(value);
  if (field.kind === "markdown" && typeof value === "string") {
    return value.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, "").replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim();
  }
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number") return String(value);
  return "";
}

/** A whole value as text an author can compare: line breaks stay, and only values that have no text show as data. */
export function valueText(field: ContentFieldDefinition, value: JsonValue | undefined, resolve?: (value: JsonValue) => string): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string" && field.kind !== "choice") return value;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field.kind === "reference-list" && Array.isArray(value)) return value.map((item) => resolve?.(item) ?? "").filter(Boolean).join(", ");
  return plainText(field, value, resolve) || JSON.stringify(value, null, 2);
}

function named(fields: readonly ContentFieldDefinition[], name: string | undefined): ContentFieldDefinition | undefined {
  return name === undefined ? undefined : fields.find((field) => field.key === name || field.id === name);
}

export interface EntryTextFields {
  readonly title: ContentFieldDefinition | undefined;
  /** One field, or a sentence with fields in it. */
  readonly subtitle: readonly (string | ContentFieldDefinition)[];
  /** The only Entry of its type goes by the type's name, unless the host chose a title for it. */
  readonly byType: boolean;
}

/** The two fields that name an Entry of this type; `single` for a type that holds one. */
export function entryTextFields(model: ContentModelRecord, single: boolean, presentation: EntryPresentation = {}): EntryTextFields {
  const { fields, id } = model.document;
  const wanted = presentation[id] ?? presentation[model.id];
  const text = fields.filter((field) => field.kind === "text" || field.kind === "long-text" || field.kind === "markdown");
  const byKey = (keys: readonly string[], skip?: ContentFieldDefinition) => keys.map((key) => text.find((field) => field.key === key && field !== skip)).find(Boolean);
  const title = named(fields, wanted?.title) ?? byKey(TITLE_KEYS) ?? text[0] ?? fields.find((field) => TEXT_KINDS.has(field.kind));
  const usual = () => byKey(SUBTITLE_KEYS, title) ?? text.find((field) => field !== title);
  const subtitle = wanted?.subtitle?.includes("{")
    ? wanted.subtitle.split(/\{([^{}]*)\}/).map((part, at) => at % 2 ? named(fields, part) ?? "" : part)
    : [wanted?.subtitle === undefined ? usual() : named(fields, wanted.subtitle)].filter((field) => field !== undefined);
  return { title, subtitle, byType: single && named(fields, wanted?.title) === undefined };
}

/** Title and subtitle of one Entry; an Entry with no title text falls back to its own id. */
export function entryText(model: ContentModelRecord, entry: ContentEntryRecord, fields: EntryTextFields, resolve?: (value: JsonValue) => string): EntryText {
  if (fields.byType) {
    const labels = model.document.fields.map((field) => field.label);
    return { title: model.document.name, subtitle: labels.slice(0, 3).join(" · ") + (labels.length > 3 ? " …" : "") };
  }
  const read = (field: ContentFieldDefinition | undefined) => field ? plainText(field, entry.values[field.id], resolve) : "";
  const title = read(fields.title);
  const words = fields.subtitle.map((part) => typeof part === "string" ? part : read(part));
  const subtitle = fields.subtitle.some((part, at) => typeof part !== "string" && words[at]) ? words.join("") : "";
  return title ? { title, subtitle } : { title: subtitle || "Untitled", subtitle: subtitle ? "" : entry.id };
}
