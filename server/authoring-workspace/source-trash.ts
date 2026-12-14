import { join } from "node:path";
import { captureHost } from "../edit/inspect";
import { createComponentCatalog } from "../../src/composer/model/types";
import { withMutationBarrier } from "../../src/shared/node-fs";
import { workspaceDomainRoots } from "../../src/shared/workspace-scope";
import { inspectSiteProjectAsset } from "../../src/site-project/assets/capture";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import { captureAuthoringWorkspace } from "./capture";
import type { SourceContentHost } from "./source-content";
import { compareSourceStructure } from "./source-policy";

export interface SourceTrashHost extends SourceContentHost {
  /** Check editor permission and all consumers outside the active project, including other workspaces and metadata. */
  authorizeTrash(target: { workspaceId: string; assetId: string; revision: number; digest: string }): Promise<"complete-unused" | "blocked">;
}
function blocked(): never {
  throw Object.assign(new Error("Asset disposal is unavailable."), { code: "blocked" });
}

/** The server owns both the usage scan and the catalog precondition. No permanent removal. */
export async function trashSourceAsset(host: SourceTrashHost, assetId: string, expectedRevision: number) {
  const { composerConfig, policy, approvedFingerprint } = host;
  if (composerConfig.authoringAuthority !== "source" || !Number.isSafeInteger(expectedRevision) ||
      typeof host.authorizeTrash !== "function" || !assetId || typeof assetId !== "string") blocked();
  const { paths } = composerConfig;
  return executeAuthoringOperation(composerConfig.workspaceRoot, async () => {
    const roots = workspaceDomainRoots(paths, policy.workspaceId);
    const barriers = [join(paths.data, "workspaces"), roots.mappings, roots.sitemaps, roots.content];
    const commit = async () => {
      if (await host.recovery() !== "clear") blocked();
      const snapshot = await captureAuthoringWorkspace(host);
      const comparison = compareSourceStructure({ ...host, snapshot, recovery: await host.recovery() });
      if (comparison.status === "blocked" || comparison.status === "drift" || comparison.fingerprint !== approvedFingerprint) blocked();
      const catalog = snapshot.assets.snapshot;
      const record = catalog.records.find(item => item.id === assetId);
      if (!record || record.revision !== expectedRevision || record.document.state !== "active") blocked();
      const { stores, workspaceId } = await captureHost({ config: composerConfig, pack: host.pack });
      if (workspaceId !== policy.workspaceId) blocked();
      const store = stores.assets;
      const usage = await inspectSiteProjectAsset(snapshot.project, createComponentCatalog(host.pack.manifest), catalog, store.provider.id);
      if (!usage.complete || usage.references.some(({ ref }) => ref.assetId === assetId) ||
          snapshot.assets.lock.pins.some(pin => pin.assetId === assetId)) blocked();
      if (await host.authorizeTrash({ workspaceId: snapshot.workspaceId, assetId, revision: expectedRevision, digest: snapshot.digest }) !== "complete-unused" ||
          await host.recovery() !== "clear") blocked();
      return stores.compositions.withSnapshotBarrier(async current => {
        if (current.mutationToken !== snapshot.tokens.compositions) blocked();
        return store.trash(assetId, { expectedRevision, expectedMutationToken: catalog.mutationToken });
      });
    };
    const lock = (index: number): ReturnType<typeof commit> => index === barriers.length
      ? commit() : withMutationBarrier(barriers[index]!, () => lock(index + 1), { existingOnly: true });
    return lock(0);
  });
}
