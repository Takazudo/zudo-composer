import type { CompositionRecord, CompositionRecordRef, CompositionStore, CompositionSummary } from "../../composer/library";

export type CompositionCatalogResolveOutcome =
  | { status: "resolved"; record: CompositionRecord }
  | { status: "not-found" }
  | { status: "invalid"; reason: string }
  | { status: "provider-error"; reason: string };
export interface CompositionCatalogEntry { ref: CompositionRecordRef; providerLabel: string; summary: CompositionSummary }
export interface CompositionCatalogListOutcome { status: "listed"; entries: readonly CompositionCatalogEntry[]; failures: readonly { providerId: string; providerLabel: string; reason: string }[] }
export interface CompositionCatalogProvider { descriptor: { id: CompositionRecordRef["providerId"]; label: string }; store: Pick<CompositionStore, "list" | "get"> }
export interface CompositionCatalog { list(): Promise<CompositionCatalogListOutcome>; resolve(ref: CompositionRecordRef): Promise<CompositionCatalogResolveOutcome> }
