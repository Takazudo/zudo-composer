// Pages drawn by the site's own renderer, which the editor cannot run itself.
// It names the Entries that differ from the saved ones and gets a whole HTML
// document back.

import type { ContentEntryRecord, ContentEntryRef } from "../../../content/model";
import type { SiteProject } from "../../../site-project/model/types";
import type { DrawnPage } from "../assets/file-uses";
import { changedFields } from "../entry-drafts";
import { entryRef } from "../entry-refs";

export interface EntryChanges {
  /** Entries as the page should read them, including any that were never saved. */
  readonly entries: readonly { readonly providerId: string; readonly record: ContentEntryRecord }[];
  /** Saved Entries the page should do without. */
  readonly without: readonly ContentEntryRef[];
}

export interface HostPageSource {
  /**
   * The HTML of one page, or null when the site has no such page. A refusal
   * carries a `code`; "unsupported-capability" means that this site can only
   * draw saved Entries.
   */
  read(request: { readonly pathname: string } & EntryChanges, signal: AbortSignal): Promise<string | null>;
  /** What every saved page refers to, where the server can tell without sending the pages. */
  references?(signal: AbortSignal): Promise<readonly DrawnPage[]>;
  /** Calls back when a page may read differently although nothing changed here. */
  subscribe?(listener: () => void): () => void;
}

/** Whether a page was refused only because this site cannot draw Entries before they are saved. */
export const drawsSavedOnly = (cause: unknown) => cause instanceof Error && "code" in cause && cause.code === "unsupported-capability";

/** What turns `from` into `to`, Entry by Entry. */
export function entryChanges(from: SiteProject, to: SiteProject): EntryChanges {
  const entries: { providerId: string; record: ContentEntryRecord }[] = [];
  const without: ContentEntryRef[] = [];
  for (const provider of to.providers.content) {
    const known = from.providers.content.find(({ id }) => id === provider.id)?.entries ?? [];
    if (known === provider.entries) continue;
    const before = new Map(known.map((entry) => [`${entry.modelId}/${entry.id}`, entry]));
    for (const record of provider.entries) {
      const key = `${record.modelId}/${record.id}`;
      const own = before.get(key);
      before.delete(key);
      if (own === record || (own && own.lifecycle === record.lifecycle && changedFields(own.values, record.values).length === 0)) continue;
      entries.push({ providerId: provider.id, record });
    }
    for (const entry of before.values()) without.push(entryRef(provider.id, entry));
  }
  return { entries, without };
}
