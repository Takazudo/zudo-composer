import type { ContentFieldKind } from "../../content/model";

/** What an author calls each kind of field. */
export const FIELD_KIND_LABELS: Readonly<Record<ContentFieldKind, string>> = {
  text: "Short text", "long-text": "Long text", markdown: "Markdown", number: "Number", boolean: "Boolean", date: "Date", slug: "Slug", color: "Color", url: "URL",
  choice: "Choice", reference: "Reference", "reference-list": "References", object: "Group", list: "List", "asset-use": "File",
};
