import { join } from "node:path";
import { withMutationBarrier } from "../../src/shared/node-fs";
import { workspaceDomainRoots } from "../../src/shared/workspace-scope";
import { createNativeContentEditorial } from "../../src/content/editorial/native";
import type { ContentEditorialBoundary, EditorialFieldsRequest, EditorialReceipt } from "../../src/content/editorial/types";
import { createFilesystemContentStore } from "../../src/content/storage/filesystem/store";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import { captureAuthoringWorkspace, identityRuntime, type CaptureAuthoringWorkspaceOptions } from "./capture";
import { compareSourceStructure, type SourceStructurePolicy } from "./source-policy";

/** Trusted local host context. Only the field request may originate from the client. */
export interface SourceContentHost extends CaptureAuthoringWorkspaceOptions {
  policy: SourceStructurePolicy;
  approvedFingerprint: string;
  recovery(): Promise<"clear" | "pending" | "unknown">;
}

/** Save through the existing history and receipt owner. No structural operations. */
export async function saveSourceContent(host: SourceContentHost, request: EditorialFieldsRequest & { operationKey: string }) {
  return guardedEdit(host, editor => editor.saveFields(request));
}

export async function restoreSourceRevision(host: SourceContentHost, request: Pick<EditorialFieldsRequest, "entry" | "expected"> & { revisionId: string; operationKey: string }) {
  return guardedEdit(host, editor => editor.restoreRevision(request));
}

async function guardedEdit(host: SourceContentHost, apply: (editor: ContentEditorialBoundary) => Promise<EditorialReceipt>) {
  const { composerConfig: config, policy, approvedFingerprint } = host;
  if (config.authoringAuthority !== "source" || policy.version !== 1 || !/^[a-f0-9]{64}$/.test(approvedFingerprint)) {
    throw new Error("A reviewed source policy is required.");
  }
  return executeAuthoringOperation(config.workspaceRoot, async () => {
    if (await host.recovery() !== "clear") throw new Error("Resolve pending recovery before saving.");
    const roots = workspaceDomainRoots(config.paths, policy.workspaceId);
    const barriers = [join(config.paths.data, "workspaces"), roots.mappings, roots.sitemaps, config.paths.assets];
    const save = async () => {
      const snapshot = await captureAuthoringWorkspace(host);
      const comparison = compareSourceStructure({ ...host, snapshot, recovery: await host.recovery() });
      if (comparison.status === "blocked" || comparison.status === "drift" || comparison.fingerprint !== approvedFingerprint) {
        throw new Error("Source structure or recovery state changed. Review the workspace before saving.");
      }
      const store = await createFilesystemContentStore({
        contentRoot: roots.content, validationPolicy: await (await identityRuntime()).loadContentValidation(config),
      });
      const editor = createNativeContentEditorial({
        store, provenance: { actor: { id: "local-owner" }, source: "content-editor" },
        readPublished: async () => null,
      });
      return apply(editor);
    };
    const lock = (index: number): ReturnType<typeof save> => index === barriers.length
      ? save() : withMutationBarrier(barriers[index]!, () => lock(index + 1));
    return lock(0);
  });
}
