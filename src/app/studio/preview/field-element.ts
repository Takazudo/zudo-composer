// Which element of a page spells out one field. The compiled page names the
// component a field feeds, never which of its elements shows it, so the value
// itself is looked for in what that component drew.

import type { JsonObject, JsonValue } from "@zudo-composer/component-contract";
import { isContentAssetUse, type ContentValueSchema } from "../../../content/model";
import { applyMappingTransform, isCanonicalDate } from "../../../mapping/resolver/compatibility";

/** True when the element, or something inside it, shows one part of a value. */
type Holds = (element: Element) => boolean;

/** Enough lines to find both ends of a long text. */
const LINES_AT_EACH_END = 3;

const compact = (text: string | null) => (text ?? "").replace(/\s+/g, "");

function holdsText(text: string): Holds[] {
  const wanted = compact(text);
  return wanted ? [(element) => compact(element.textContent).includes(wanted)] : [];
}

/** A text or date as a content rule can put it on the page: as it is, cut short, or spelled out. */
function spellings(kind: "text" | "date", value: string): readonly string[] {
  if (kind === "date") return isCanonicalDate(value) ? [value, String(applyMappingTransform(value, { kind: "date-medium" }))] : [value];
  const short = String(applyMappingTransform(value, { kind: "truncate-160" }));
  return short === value ? [value] : [value, short];
}

function holdsMatch(selector: string): Holds {
  return (element) => element.matches(selector) || element.querySelector(selector) !== null;
}

function lines(text: string): readonly string[] {
  const all = text.split("\n").filter((line) => line.trim());
  return all.length > LINES_AT_EACH_END * 2 ? [...all.slice(0, LINES_AT_EACH_END), ...all.slice(-LINES_AT_EACH_END)] : all;
}

/** The words of one Markdown line, or nothing when it draws no plain text of its own. */
function markdownWords(line: string): string {
  if (/^\s*(?:```|~~~|\||:::|<|-{3,}\s*$)/.test(line)) return "";
  return line.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*(?:(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+)*/, "").replace(/[*_`~\\]/g, "");
}

function parts(schema: ContentValueSchema, value: JsonValue | undefined): Holds[] {
  if (value === undefined || value === null || value === "") return [];
  switch (schema.kind) {
    case "text":
    case "long-text":
    case "slug": return typeof value === "string" ? [...lines(value), ...spellings("text", value).slice(1)].flatMap(holdsText) : [];
    case "markdown": return typeof value === "string" ? lines(value).map(markdownWords).flatMap(holdsText) : [];
    case "choice": {
      const label = schema.options.find((option) => option.value === value)?.label;
      const found = [label, String(value)].flatMap((text) => (text ? holdsText(text) : []));
      return found.length ? [(element) => found.some((holds) => holds(element))] : [];
    }
    case "number": {
      // "148" also stands in "148.00" and "3" in "03", but "148" never in "1,480" nor "3" in "2026-03-04".
      const decimals = Number.isInteger(value) ? "(?:[.,]0+)?" : "0*";
      const spellings = [...new Set([String(value), ...["en", "de"].map((language) => Number(value).toLocaleString(language))])].map((text) => {
        const number = `${text.replace(/[.\\+*?()[\]{}|^$]/g, "\\$&")}${decimals}(?!\\d|[.,]\\d)`;
        return new RegExp(`(?<!\\d[.,]?)${number}|(?<![\\d.,/:-])0+${number}(?![/:-]\\d)`);
      });
      return [(element) => spellings.some((spelling) => spelling.test(element.textContent ?? ""))];
    }
    case "date": {
      const ways = [holdsMatch(`time[datetime^=${JSON.stringify(String(value))}]`), ...spellings("date", String(value)).flatMap(holdsText)];
      return [(element) => ways.some((holds) => holds(element))];
    }
    case "url": return [holdsMatch(`[href$=${JSON.stringify(String(value))}]`)];
    case "asset-use": {
      if (!isContentAssetUse(value)) return [];
      const names = [`asset-${value.asset.assetId}`, ...(value.asset.versionId ? [`sha256-${value.asset.versionId}`] : [])];
      return [holdsMatch(names.flatMap((name) => ["src", "srcset", "href", "poster", "style"].map((attribute) => `[${attribute}*=${JSON.stringify(name)}]`)).join(","))];
    }
    case "list": return Array.isArray(value) ? value.flatMap((item) => parts(schema.item, item)) : [];
    case "object": {
      if (typeof value !== "object" || Array.isArray(value)) return [];
      const values = value as JsonObject;
      return schema.fields.flatMap((field) => parts(field, values[field.id]));
    }
    default: return [];
  }
}

/** True when the element shows the words of a text or date field and nothing else. */
export function spellsText(element: Element, { kind }: ContentValueSchema, value: JsonValue | undefined): boolean {
  if (typeof value !== "string" || (kind !== "text" && kind !== "long-text" && kind !== "date")) return false;
  const shown = compact(element.textContent);
  return shown !== "" && spellings(kind === "date" ? "date" : "text", value).some((spelling) => compact(spelling) === shown);
}

/** The innermost element that still holds the part. */
function narrow(root: Element, holds: Holds): Element | null {
  if (!holds(root)) return null;
  let at = root;
  for (;;) {
    const inner = [...at.children].find(holds);
    if (!inner) return at;
    at = inner;
  }
}

/** The smallest element inside `roots` that shows the whole value, or null when no text or file gives it away. */
export function fieldElement(roots: readonly Element[], schema: ContentValueSchema, value: JsonValue | undefined): Element | null {
  const wanted = parts(schema, value);
  for (const root of roots) {
    const found = wanted.flatMap((holds) => narrow(root, holds) ?? []);
    if (!found.length) continue;
    return found.reduce((shared, element) => {
      let at = shared;
      while (!at.contains(element) && at !== root && at.parentElement) at = at.parentElement;
      return at;
    });
  }
  return null;
}
