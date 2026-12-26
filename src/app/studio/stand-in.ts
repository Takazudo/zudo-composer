import type { JsonValue } from "@zudo-composer/component-contract";
import type { ContentFieldDefinition } from "../../content/model";

const NAMED: ReadonlySet<ContentFieldDefinition["kind"]> = new Set(["text", "long-text", "markdown"]);

/** What the preview shows where a text is still missing: the name of its field. */
export function standInText({ kind, label }: Pick<ContentFieldDefinition, "kind" | "label">, value: JsonValue | undefined): string | undefined {
  const empty = value === undefined || (typeof value === "string" && value.trim() === "");
  return empty && NAMED.has(kind) ? `〈${label}〉` : undefined;
}
