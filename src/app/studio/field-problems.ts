// What is wrong with an Entry's values, and what is only unfinished. Wrong
// values stop "Save draft"; an unfinished draft may be saved and says so.

import type { JsonValue } from "@zudo-composer/component-contract";
import { diagnoseContentEntryCompleteness } from "../../content/library";
import { isValueValidForField, type ContentEntryRecord, type ContentEntryRef, type ContentFieldDefinition, type ContentValueSchema } from "../../content/model";
import { entrySegment } from "../../sitemapper/routes/expand";
import type { EntryValues } from "./entry-drafts";
import { entryKey } from "./entry-refs";
import type { SiteIndex, TypeInfo } from "./site-index";

export interface FieldProblem {
  readonly fieldId: string;
  readonly message: string;
  /** Nothing is wrong with the value, there just is none yet. */
  readonly missing: boolean;
}

function slugOf(value: JsonValue | undefined): string {
  return typeof value === "string" ? value.trim().normalize("NFC") : "";
}

/** What the page template puts behind this field when it is the title of a page. */
export function titleSuffix(index: SiteIndex, key: string, fieldId: string): string | undefined {
  return index.pages.find(({ metadata }) => metadata?.suffix && metadata.title === fieldId && entryKey(metadata) === key)?.metadata?.suffix;
}

const EXPECTED: Partial<Record<ContentValueSchema["kind"], string>> = {
  number: "Enter a number", choice: "Choose a value", url: "Enter a site path or an HTTPS URL", date: "Enter a date",
  reference: "Select an existing record", "reference-list": "Select existing records", "asset-use": "Choose a file",
};

/** What a value that does not fit its field should be, down to the part that is wrong. */
function misfit(schema: ContentValueSchema, value: JsonValue): string {
  if (schema.kind === "list" && Array.isArray(value)) {
    const at = value.findIndex((item) => !isValueValidForField(schema.item, item));
    if (at >= 0) return `Item ${at + 1}: ${misfit(schema.item, value[at]!)}`;
  }
  if (schema.kind === "object" && value !== null && typeof value === "object" && !Array.isArray(value)) {
    const parts = value as Readonly<Record<string, JsonValue>>;
    const part = schema.fields.find((own) => parts[own.id] !== undefined && !isValueValidForField(own, parts[own.id]));
    if (part) return `${part.label}: ${misfit(part, parts[part.id]!)}`;
  }
  return EXPECTED[schema.kind] ?? "This value does not fit the field";
}

function wrongValue(index: SiteIndex, type: TypeInfo, key: string, field: ContentFieldDefinition, value: JsonValue | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const exists = (ref: JsonValue) => index.entry(entryKey(ref as unknown as ContentEntryRef)) !== undefined;
  switch (field.kind) {
    case "number":
      if (field.id === type.orderField) return typeof value === "number" && Number.isInteger(value) && value >= 0 ? undefined : "Enter a positive whole number";
      return isValueValidForField(field, value) ? undefined : misfit(field, value);
    case "reference": return isValueValidForField(field, value) && exists(value) ? undefined : EXPECTED[field.kind];
    case "reference-list": return isValueValidForField(field, value) && (value as readonly JsonValue[]).every(exists) ? undefined : EXPECTED[field.kind];
    case "slug": {
      const slug = slugOf(value);
      const segment = entrySegment(slug);
      if ((!segment.ok && !segment.missing) || /\s/.test(slug)) return "Use letters, digits, dashes or underscores";
      return field.id === type.addressField && type.entries.some((other) => other !== key && slugOf(index.entry(other)?.record.values[field.id]) === slug) ? "Already in use" : undefined;
    }
    default: {
      if (!isValueValidForField(field, value)) return misfit(field, value);
      const suffix = titleSuffix(index, key, field.id);
      return suffix && typeof value === "string" && value.trim().endsWith(suffix.trim()) ? `The page template already adds "${suffix.trim()}"` : undefined;
    }
  }
}

/** One problem per field at most, in field order. */
export function fieldProblems(index: SiteIndex, type: TypeInfo, key: string, values: EntryValues): readonly FieldProblem[] {
  const record = { id: key, modelId: type.modelId, values } as ContentEntryRecord;
  const gaps = new Map<string, string>();
  for (const gap of diagnoseContentEntryCompleteness(type.model, record)) {
    const [fieldId = gap.fieldId, ...nested] = (gap.path ?? []).map(String);
    if (gaps.has(fieldId)) continue;
    gaps.set(fieldId, gap.code === "semantic-value-incomplete" ? "Add its text for visitors" : nested.length === 0 ? "Required" : `Required: ${gap.message.match(/"(.+)"/)?.[1] ?? gap.fieldKey}`);
  }
  return type.model.document.fields.flatMap((field): FieldProblem[] => {
    const message = wrongValue(index, type, key, field, values[field.id]);
    if (message !== undefined) return [{ fieldId: field.id, message, missing: false }];
    const gap = gaps.get(field.id);
    return gap === undefined ? [] : [{ fieldId: field.id, message: gap, missing: true }];
  });
}

/** The state of the whole form in one line, or nothing when there is nothing to say. */
export function problemSummary(problems: readonly FieldProblem[]): string | undefined {
  const wrong = problems.filter((problem) => !problem.missing).length;
  if (wrong) return `${wrong} invalid field${wrong === 1 ? "" : "s"}. Fix before saving.`;
  const missing = problems.length;
  return missing ? `${missing} required field${missing === 1 ? "" : "s"} left. You can save a partial draft.` : undefined;
}
