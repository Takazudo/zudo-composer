import { BooleanIcon, ColorIcon, CollectionIcon, DateIcon, LongTextIcon, LinkIcon, ListIcon, MarkdownIcon, NumberIcon, SlugIcon, TextIcon, UrlIcon, type IconComponent } from "../../components/icons";
import type { ContentFieldKind } from "../../content";

export interface ContentFieldKindPresentation {
  kind: ContentFieldKind;
  label: string;
  explanation: string;
  icon: IconComponent;
}

export const CONTENT_FIELD_KIND_PRESENTATIONS: readonly ContentFieldKindPresentation[] = [
  { kind: "text", label: "Short text", explanation: "A single line for names, titles, and concise copy.", icon: TextIcon },
  { kind: "long-text", label: "Long text", explanation: "Plain multi-line text without formatting markup.", icon: LongTextIcon },
  { kind: "markdown", label: "Rich text", explanation: "Formatting-assisted Markdown for structured editorial copy.", icon: MarkdownIcon },
  { kind: "number", label: "Number", explanation: "A numeric value for quantities, scores, and measurements.", icon: NumberIcon },
  { kind: "boolean", label: "Yes or no", explanation: "A two-state choice such as published or featured.", icon: BooleanIcon },
  { kind: "date", label: "Date", explanation: "A calendar date without a time of day.", icon: DateIcon },
  { kind: "slug", label: "Slug", explanation: "URL-friendly text for readable paths and identifiers.", icon: SlugIcon },
  { kind: "color", label: "Color", explanation: "A browser color value selected with a native color control.", icon: ColorIcon },
  { kind: "url", label: "URL", explanation: "A web address validated by the browser.", icon: UrlIcon },
  { kind: "choice", label: "Choice", explanation: "One value selected from a model-defined set of options.", icon: ListIcon },
  { kind: "reference", label: "Reference", explanation: "One provider-qualified Entry from another model.", icon: LinkIcon },
  { kind: "reference-list", label: "References", explanation: "A unique, optionally ordered list of related Entries.", icon: LinkIcon },
  { kind: "object", label: "Object", explanation: "A named group of nested structured fields.", icon: CollectionIcon },
  { kind: "list", label: "List", explanation: "A repeatable list whose items share one schema.", icon: ListIcon },
  { kind: "asset-use", label: "Asset use", explanation: "An Image, Link, or Card with per-use accessible text.", icon: CollectionIcon },
] as const;

const FALLBACK_PRESENTATION = CONTENT_FIELD_KIND_PRESENTATIONS[0]!;

export function contentFieldKindPresentation(kind: ContentFieldKind): ContentFieldKindPresentation {
  return CONTENT_FIELD_KIND_PRESENTATIONS.find((presentation) => presentation.kind === kind) ?? FALLBACK_PRESENTATION;
}
