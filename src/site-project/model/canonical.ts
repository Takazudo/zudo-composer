import type { JsonValue } from "@zudo-composer/component-contract";
import { copyJson } from "../../shared/json";
import type { SiteProject } from "./types";

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** Locale-independent lexicographic comparison by Unicode code point. */
export function compareUnicodeCodePoints(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  let index = 0;
  while (index < length && left.charCodeAt(index) === right.charCodeAt(index)) index += 1;
  if (index === length) return Math.sign(left.length - right.length);
  // The first different unit can be the second half of a code point that began one unit earlier.
  const splitsPair = index > 0 && isHighSurrogate(left.charCodeAt(index - 1))
    && (isLowSurrogate(left.charCodeAt(index)) || isLowSurrogate(right.charCodeAt(index)));
  const start = splitsPair ? index - 1 : index;
  return left.codePointAt(start)! < right.codePointAt(start)! ? -1 : 1;
}

function compareById(left: { id: string }, right: { id: string }): number {
  return compareUnicodeCodePoints(left.id, right.id);
}

function writeCanonicalValue(value: JsonValue, write: (text: string) => void): void {
  if (Array.isArray(value)) {
    write("[");
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) write(",");
      writeCanonicalValue(value[index]!, write);
    }
    write("]");
  } else if (value !== null && typeof value === "object") {
    const record = value as Record<string, JsonValue>;
    const keys = Object.keys(record).sort(compareUnicodeCodePoints);
    write("{");
    for (let index = 0; index < keys.length; index += 1) {
      write(`${index > 0 ? "," : ""}${JSON.stringify(keys[index])}:`);
      writeCanonicalValue(record[keys[index]!]!, write);
    }
    write("}");
  } else {
    write(JSON.stringify(value));
  }
}

/** Hand the text of `canonicalStringifyJson` to `write` piece by piece, without building all of it. */
export function writeCanonicalJson(value: JsonValue, write: (text: string) => void): void {
  writeCanonicalValue(value, write);
  write("\n");
}

/** Canonical JSON text for any already validated JSON-safe value. */
export function canonicalStringifyJson(value: JsonValue): string {
  let text = "";
  writeCanonicalJson(value, (piece) => { text += piece; });
  return text;
}

/** Sort only set-like provider/record collections; authored tree/field order remains semantic. */
export function canonicalizeSiteProject(project: SiteProject): SiteProject {
  const copy = copyJson(project);
  copy.providers.compositions.sort(compareById);
  for (const provider of copy.providers.compositions) provider.records.sort(compareById);
  copy.providers.content.sort(compareById);
  for (const provider of copy.providers.content) {
    provider.models.sort(compareById);
    provider.entries.sort(compareById);
  }
  copy.providers.mappings.sort(compareById);
  for (const provider of copy.providers.mappings) provider.records.sort(compareById);
  copy.providers.sitemaps.sort(compareById);
  for (const provider of copy.providers.sitemaps) provider.records.sort(compareById);
  copy.collectionAttachments.sort((left, right) => left.order - right.order || compareUnicodeCodePoints(left.id, right.id));
  return copy;
}

/** Canonical UTF-8-ready JSON text with recursively code-point-sorted keys. */
export function serializeSiteProject(project: SiteProject): string {
  return canonicalStringifyJson(canonicalizeSiteProject(project) as unknown as JsonValue);
}
