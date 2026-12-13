import { join } from "node:path";
import { withMutationBarrier } from "../../src/shared/node-fs";
import { workspaceDomainRoots } from "../../src/shared/workspace-scope";
import { createNativeContentEditorial } from "../../src/content/editorial/native";
import type { ContentEditorialBoundary, EditorialFieldsRequest, EditorialReceipt } from "../../src/content/editorial/types";
import { createFilesystemContentStore } from "../../src/content/storage/filesystem/store";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import { captureAuthoringWorkspace, identityRuntime, type AuthoringWorkspaceSnapshot, type CaptureAuthoringWorkspaceOptions } from "./capture";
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

/** Local editor authority only. Never expose this binding to the stdio client. */
export interface ReviewedSourceHost extends SourceContentHost {
  actorId: string;
  permits(actorId: string, entry: EditorialFieldsRequest["entry"], fieldIds: readonly string[]): boolean;
}

export async function reviewSourceFields(host: ReviewedSourceHost, input: Omit<EditorialFieldsRequest, "expected"> & {
  operationKey: string; baseRevision: string; expectedEntryGeneration: number;
}) {
  const request = structuredClone(input);
  const actor = host.actorId;
  return guardedEdit(host, async (editor, snapshot) => {
    const { entry, operationKey, values, clear } = request;
    const record = snapshot.project.providers.content.find(provider => provider.id === entry.providerId)
      ?.entries.find(row => row.modelId === entry.modelId && row.id === entry.recordId);
    if (request.baseRevision !== snapshot.digest || !record || record.generation !== request.expectedEntryGeneration)
      throw new Error("Review source changed.");
    const fields = [...Object.keys(values), ...clear];
    if (!actor || !fields.length || new Set(fields).size !== fields.length ||
        host.permits(actor, structuredClone(entry), fields) !== true) throw new Error("Review access denied.");
    return editor.saveFields({ entry, operationKey, values, clear, expected: String(snapshot.tokens.content) });
  }, actor);
}

export async function readSourceReceipt(host: ReviewedSourceHost, input: Pick<EditorialFieldsRequest, "entry"> & { operationKey: string }) {
  const actor = host.actorId;
  const request = structuredClone(input);
  return guardedEdit(host, editor => {
    if (!actor || host.permits(actor, structuredClone(request.entry), []) !== true) throw new Error("Review access denied.");
    return editor.readOperation(request);
  }, actor);
}

async function guardedEdit<T extends EditorialReceipt | null>(host: SourceContentHost,
  apply: (editor: ContentEditorialBoundary, snapshot: AuthoringWorkspaceSnapshot) => Promise<T>, actor = "local-owner") {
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
        store, provenance: { actor: { id: actor }, source: "content-editor" },
        readPublished: async () => null,
      });
      return apply(editor, snapshot);
    };
    const lock = (index: number): ReturnType<typeof save> => index === barriers.length
      ? save() : withMutationBarrier(barriers[index]!, () => lock(index + 1));
    return lock(0);
  });
}
