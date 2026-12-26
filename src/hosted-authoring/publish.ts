// Lifecycles across the reviewed publish. The editor creates Entries as drafts. When a draft Entry is new to the
// hosted store, publishing it means making it live: it is published, and the workspace record is then marked published
// too. Without the mark, the next plan would read it as unpublished on purpose. An Entry that the store holds but that
// is a draft in the workspace was unpublished on purpose, and stays that way.
import { TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import { contentEntryDigest } from "../content/library/publication";
import type { ComposerPublishSource } from "../hosted-content/sync";
import type { HostedHead } from "../hosted-content/types";
import { WORKSPACE_CONTENT_PROVIDER_ID } from "./content-records";
import { authoringRecordTransactions } from "./providers";
import type { HostedAuthoringStore } from "./store";

const key = (providerId: string, modelId: string, recordId: string) => JSON.stringify([providerId, modelId, recordId]);

/** The source with every draft Entry the store has never held set to published, and the ids of those Entries. */
export function promoteNewDrafts(source: ComposerPublishSource, head: Pick<HostedHead, "state" | "baselineProviders">): { source: ComposerPublishSource; promoted: string[] } {
  const known = new Set([...head.state.providers, ...head.baselineProviders]
    .flatMap(provider => provider.entries.map(entry => key(provider.providerId, entry.modelId, entry.id))));
  const promoted: string[] = [];
  const providers = source.providers.map(provider => ({
    ...provider,
    entries: provider.entries.map(entry => {
      if (entry.lifecycle !== "draft" || known.has(key(provider.providerId, entry.modelId, entry.id))) return entry;
      promoted.push(entry.id);
      return { ...entry, lifecycle: "published" as const };
    }),
  }));
  return { source: { ...source, providers }, promoted };
}

export async function workspaceContent(store: HostedAuthoringStore): Promise<TransactionalContentStore> {
  return TransactionalContentStore.fromRecords(authoringRecordTransactions(store, "content"));
}

/**
 * Marks these workspace Entries published, when they are still drafts. An Entry saved again meanwhile, or another
 * publish at the same moment, leaves some as they were, so they are looked at until none is left: the next publish
 * would take an Entry that stayed a draft off the site.
 */
export async function markWorkspaceEntriesPublished(content: TransactionalContentStore, ids: readonly string[], attempts = 5): Promise<void> {
  const wanted = new Set(ids);
  for (let attempt = 0; wanted.size && attempt < attempts; attempt++) {
    const entries = (await content.readAll()).entries.filter(entry => wanted.has(entry.id) && entry.lifecycle === "draft");
    if (!entries.length) return;
    await content.reconcilePublication(entries.map(entry => ({
      ref: { providerId: WORKSPACE_CONTENT_PROVIDER_ID, modelId: entry.modelId, recordId: entry.id },
      expectedGeneration: entry.generation,
      expectedDigest: contentEntryDigest(entry),
      lifecycle: "published",
    })), await content.activationFence() + 1);
  }
}
