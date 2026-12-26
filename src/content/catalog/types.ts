import type { ContentModelRecord } from "../model";

export interface ContentModelRef { providerId: string; recordId: string }
export type ContentCatalogResolveOutcome =
  | { status: "resolved"; record: ContentModelRecord }
  | { status: "not-found" }
  | { status: "invalid"; reason: string }
  | { status: "provider-error"; reason: string };
export interface ContentCatalog {
  resolveModel(ref: ContentModelRef): Promise<ContentCatalogResolveOutcome>;
}
