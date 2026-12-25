import type { JsonValue } from "@zudo-composer/component-contract";
import { isValueValidForField, type ContentEntryRef } from "../../content/model";
import { evaluateCollectionQuery } from "./collection";

type SimulationInput = Parameters<typeof evaluateCollectionQuery>[0] & {
  /** Only a complete, permission-filtered input can prove displacement. */
  coverage: "complete" | "partial" | "unknown";
  change: { entry: ContentEntryRef; generation: number; values: Record<string, JsonValue> };
};

export type CollectionImpact =
  | { status: "blocked"; reason: "coverage" | "change" | "query" }
  | { status: "ready"; providerId: string; modelId: string; before: string[]; after: string[]; entered: string[]; displaced: string[] };

/** Simulate one field patch against a captured provider. Never opens a store. */
export function simulateCollectionChange(input: SimulationInput): CollectionImpact {
  const { entries, model, providerId, change, query, enclosing } = input;
  if (input.coverage !== "complete" || new Set(entries.map(entry => entry.id)).size !== entries.length) {
    return { status: "blocked", reason: "coverage" };
  }
  const current = entries.find(entry => entry.id === change.entry.recordId);
  if (!current || current.modelId !== model.id || change.entry.providerId !== providerId ||
    change.entry.modelId !== model.id || current.generation !== change.generation) return { status: "blocked", reason: "change" };
  for (const [id, value] of Object.entries(change.values)) {
    const field = model.document.fields.find(candidate => candidate.id === id);
    if (!field || !isValueValidForField(field, value)) return { status: "blocked", reason: "change" };
  }
  const candidate = { ...current, values: { ...current.values, ...change.values } };
  const first = evaluateCollectionQuery({ model, providerId, query, enclosing, entries });
  const second = evaluateCollectionQuery({ model, providerId, query, enclosing, entries: entries.map(entry => entry === current ? candidate : entry) });
  if (first.status !== "ready" || second.status !== "ready") return { status: "blocked", reason: "query" };
  const before = first.entries.map(entry => entry.id);
  const after = second.entries.map(entry => entry.id);
  const previous = new Set(before);
  const next = new Set(after);
  return { status: "ready", modelId: model.id, providerId, before, after,
    entered: after.filter(id => !previous.has(id)), displaced: before.filter(id => !next.has(id)) };
}
