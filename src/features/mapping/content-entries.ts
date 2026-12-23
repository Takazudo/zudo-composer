import type { ContentCatalogEntry, ContentEntryRecord, ContentEntrySnapshot } from "../../content";

export type MappingContentSnapshotOutcome =
  | { status: "resolved"; snapshot: ContentEntrySnapshot }
  | { status: "not-found" }
  | { status: "invalid"; reason: string }
  | { status: "provider-error"; reason: string };
export type MappingContentEntryOutcome =
  | { status: "resolved"; entry: ContentEntryRecord }
  | { status: "not-found" }
  | { status: "invalid"; reason: string }
  | { status: "provider-error"; reason: string };
export interface MappingContentEntryCatalog {
  scan(ref: ContentCatalogEntry["ref"]): Promise<MappingContentSnapshotOutcome>;
  get(ref: ContentCatalogEntry["ref"], entryId: string): Promise<MappingContentEntryOutcome>;
}
