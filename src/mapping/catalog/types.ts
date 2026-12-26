import type { CompositionRecord, CompositionRecordRef } from "../../composer/library";

export type CompositionCatalogResolveOutcome =
  | { status: "resolved"; record: CompositionRecord }
  | { status: "not-found" }
  | { status: "invalid"; reason: string }
  | { status: "provider-error"; reason: string };
export interface CompositionCatalog { resolve(ref: CompositionRecordRef): Promise<CompositionCatalogResolveOutcome> }
