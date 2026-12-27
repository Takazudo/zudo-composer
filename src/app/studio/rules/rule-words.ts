// A rule's query as an author would say it.

import type { JsonValue } from "@zudo-composer/component-contract";
import type { MappingCollectionQuery } from "../../../mapping/model";
import { plainText } from "../entry-text";
import type { TypeInfo } from "../site-index";

const OPERATORS = { equals: "is", "not-equals": "is not", contains: "contains", exists: "is filled in", "refers-to-enclosing": "is the entry around the list" } as const;

export interface RuleWords {
  readonly takes: string;
  readonly conditions: readonly string[];
  readonly order: readonly string[];
}

/** `entryTitle` names the Entry a condition refers to. */
export function ruleWords(query: MappingCollectionQuery, type: TypeInfo | undefined, entryTitle: (value: JsonValue) => string): RuleWords {
  const field = (id: string) => type?.model.document.fields.find((candidate) => candidate.id === id);
  const label = (id: string) => field(id)?.label ?? id;
  const value = (id: string, wanted: JsonValue | undefined) => {
    const definition = field(id);
    return (definition && plainText(definition, wanted, entryTitle)) || (typeof wanted === "boolean" ? (wanted ? "on" : "off") : String(wanted));
  };
  return {
    takes: query.publication === "published-only" ? "Published entries" : "Published and draft entries",
    conditions: [...(query.excludeEnclosing ? ["except the enclosing entry"] : []), ...query.conditions.map((row) => `${label(row.fieldId)} ${OPERATORS[row.operator]}${row.value === undefined ? "" : ` “${value(row.fieldId, row.value)}”`}`)],
    order: query.fromEnclosing ? ["the references in the enclosing entry, in their order"] : query.sort.map((row) => `${label(row.fieldId)}, ${row.direction === "asc" ? "ascending" : "descending"}`),
  };
}

/** The same in one line, for a list on a page. */
export function ruleSentence(query: MappingCollectionQuery, type: TypeInfo | undefined, entryTitle: (value: JsonValue) => string): string {
  const { takes, conditions, order } = ruleWords(query, type, entryTitle);
  return [takes, ...conditions, ...order.map((row) => `sorted by ${row}`), ...(query.pins.length ? [`${query.pins.length} pinned first`] : []), `up to ${query.limit}`].join(" · ");
}
