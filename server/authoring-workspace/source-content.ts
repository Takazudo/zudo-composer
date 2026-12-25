import { createFilesystemAssetStore } from "../../src/assets/storage/filesystem/store";
import { replaceImage } from "../mcp/image-policy";
import { validateAssetVersionRef, type AssetVersionRef } from "../../src/assets/model";
import { isContentAssetUse, traverseContentValues, validateContentEntryRecord, type ContentEntryRecord } from "../../src/content/model";
import { createContentEntryRecord, ContentPersistenceError } from "../../src/content/library";
import { join } from "node:path";
import { withMutationBarrier } from "../../src/shared/node-fs";
import { workspaceDomainRoots } from "../../src/shared/workspace-scope";
import { createNativeContentEditorial } from "../../src/content/editorial/native";
import { EditorialError, type ContentEditorialBoundary, type EditorialFieldsRequest } from "../../src/content/editorial/types";
import { createFilesystemContentStore } from "../../src/content/storage/filesystem/store";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import { authoringStateDigest, captureAuthoringWorkspaceState, identityRuntime, type AuthoringWorkspaceState, type CaptureAuthoringWorkspaceOptions } from "./capture";
import { sourceEntryUses } from "./source-entry-uses";
import { compareCapturedStructure, type SourceStructurePolicy } from "./source-policy";

/** Trusted local host context. Only the field request may originate from the client. */
export interface SourceContentHost extends CaptureAuthoringWorkspaceOptions {
  createLimits?: Readonly<Record<string, number>>;
  policy: SourceStructurePolicy;
  approvedFingerprint: string;
  recovery(): Promise<"clear" | "pending" | "unknown">;
}

/** Save through the existing history and receipt owner. No structural operations. */
export async function saveSourceContent(host: SourceContentHost, request: EditorialFieldsRequest & { operationKey: string }) {
  const input = structuredClone(request);
  return guardedEdit(host, async (editor, snapshot) => {
    // Replays belong to the receipt owner, even after the selected head changes.
    if (!await editor.readOperation(input)) await checkAssetSelections(host, snapshot, input);
    return editor.saveFields(input);
  });
}

// Inside the Assets barrier, validate new uses against the same catalog as the
// captured project. Alt/caption edits keep legacy and historical refs intact.
async function checkAssetSelections(host: SourceContentHost, snapshot: AuthoringWorkspaceState,
  { entry, values }: Pick<EditorialFieldsRequest, "entry" | "values">) {
  const provider = snapshot.project.providers.content.find(item => item.id === entry.providerId);
  const model = provider?.models.find(item => item.id === entry.modelId);
  const record = provider?.entries.find(item => item.modelId === entry.modelId && item.id === entry.recordId);
  if (!model || !record) throw new Error("Entry is unavailable.");
  const previous = new Map(traverseContentValues(model, record).map(item => [JSON.stringify(item.path), item.value]));
  const refs: AssetVersionRef[] = [];
  for (const { schema, value, path } of traverseContentValues(model, { ...record, values })) {
    if (schema.kind !== "asset-use" || !isContentAssetUse(value)) continue;
    const before = previous.get(JSON.stringify(path));
    const ref = value.asset;
    if (isContentAssetUse(before) && before.asset.providerId === ref.providerId &&
        before.asset.assetId === ref.assetId && before.asset.versionId === ref.versionId) continue;
    const asset = snapshot.assets.snapshot.records.find(row => row.id === ref.assetId)?.document;
    if (!validateAssetVersionRef(ref) || !asset || asset.state !== "active" || asset.currentVersionId !== ref.versionId ||
        (schema.use === "image" && !asset.versions.find(version => version.id === ref.versionId)?.mimeType.startsWith("image/")))
      throw new Error("Choose a current managed asset.");
    refs.push(ref);
  }
  if (refs.length) {
    const store = await createFilesystemAssetStore({ assetsStoreRoot: host.composerConfig.paths.assets });
    await store.pinManifest(refs);
  }
}

export async function restoreSourceRevision(host: SourceContentHost, request: Pick<EditorialFieldsRequest, "entry" | "expected"> & { revisionId: string; operationKey: string }) {
  return guardedEdit(host, editor => editor.restoreRevision(request));
}

/** Local editor authority only. Never expose this binding to the stdio client. */
export interface ReviewedSourceHost extends SourceContentHost {
  actorId: string;
  permitsVersion?(asset: AssetVersionRef): boolean;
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
    if (request.baseRevision !== authoringStateDigest(snapshot) || !record || record.generation !== request.expectedEntryGeneration)
      throw new Error("Review source changed.");
    const fields = [...Object.keys(values), ...clear];
    if (!actor || !fields.length || new Set(fields).size !== fields.length ||
        host.permits(actor, structuredClone(entry), fields) !== true) throw new Error("Review access denied.");
    const model = snapshot.project.providers.content.find(provider => provider.id === entry.providerId)
      ?.models.find(item => item.id === entry.modelId);
    for (const id of fields) {
      const field = model?.document.fields.find(item => item.id === id);
      // Direct native reviewers submit complete host values. MCP always supplies
      // a version guard and accepts only the narrower reference + alt payload.
      if (field?.kind !== "asset-use" || !host.permitsVersion) continue;
      if (fields.length !== 1 || field.use !== "image" || clear.length)
        throw new Error("Review image access denied.");
      const replacement = replaceImage(snapshot.assets.snapshot, record.values[id], values[id], host.permitsVersion);
      const assets = await createFilesystemAssetStore({ assetsStoreRoot: host.composerConfig.paths.assets });
      await assets.resolveVersion(replacement.asset);
      if (host.permits(actor, structuredClone(entry), fields) !== true) throw new Error("Review access denied.");
      values[id] = replaceImage(snapshot.assets.snapshot, record.values[id], values[id], host.permitsVersion);
    }
    if (!host.permitsVersion) await checkAssetSelections(host, snapshot, { entry, values });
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

/** Opt-in blank drafts only. The server owns the current token, limits and identity check. */
export async function createSourceEntry(host: SourceContentHost, input: { record: ContentEntryRecord }) {
  const validated = validateContentEntryRecord(input?.record);
  if (!validated.ok) throw new Error("Invalid entry.");
  const record = structuredClone(validated.value);
  if (record.lifecycle !== "draft" || record.generation !== 0 || Object.keys(record.values).length ||
      record.createdAt !== record.updatedAt) throw new Error("Expected a blank draft.");
  return guardedEdit(host, async (_editor, snapshot, store) => {
    const provider = snapshot.project.providers.content.find(row => row.id === "content-filesystem");
    const model = provider?.models.find(row => row.id === record.modelId);
    const limits = host.createLimits;
    const limit = limits && Object.hasOwn(limits, record.modelId) ? limits[record.modelId] : undefined;
    if (!provider || model?.document.kind !== "collection" || !limit || !Number.isSafeInteger(limit) ||
        provider.entries.filter(row => row.modelId === record.modelId).length >= limit ||
        provider.entries.some(row => row.id === record.id)) throw new Error("Entry creation unavailable.");
    const expectedMutationToken = snapshot.tokens.content;
    if (typeof expectedMutationToken !== "number") throw new Error("Missing content token.");
    await store.transact({ expectedMutationToken, operations: [{ kind: "put-entry", record }] });
    return { id: record.id };
  });
}

/**
 * Takes a published Entry out of the next release. Refused while any saved
 * page, Mapping, Composition or other Entry names it, so a release never ships
 * a dangling reference.
 */
export async function unpublishSourceEntry(host: SourceContentHost, input: { entry: EditorialFieldsRequest["entry"]; expectedGeneration: number }) {
  const entry = { providerId: input?.entry?.providerId, modelId: input?.entry?.modelId, recordId: input?.entry?.recordId };
  if (![entry.providerId, entry.modelId, entry.recordId].every(value => typeof value === "string" && value) || !Number.isSafeInteger(input?.expectedGeneration))
    throw new EditorialError("invalid-request", "Choose a saved entry to unpublish.");
  return guardedEdit(host, async (_editor, snapshot, store) => {
    const record = snapshot.project.providers.content.find(row => row.id === entry.providerId)
      ?.entries.find(row => row.modelId === entry.modelId && row.id === entry.recordId);
    if (!record) throw new EditorialError("not-found", "Entry is unavailable.");
    if (record.generation !== input.expectedGeneration) throw new EditorialError("revision-conflict", "Entry changed. Reopen it before unpublishing.");
    if (record.lifecycle !== "published") throw new EditorialError("invalid-request", "Entry is not published.");
    const uses = sourceEntryUses(snapshot.project, entry as EditorialFieldsRequest["entry"]);
    if (uses.length) throw new EditorialError("forbidden", `Still used by ${uses.map(use => use.label).join(", ")}. Remove those references in the site source first.`);
    const expectedMutationToken = snapshot.tokens.content;
    if (typeof expectedMutationToken !== "number") throw new Error("Missing content token.");
    await store.transact({ expectedMutationToken, operations: [{ kind: "unpublish-entry", id: record.id }] });
    return { id: record.id, lifecycle: "draft" as const };
  });
}

function entryRef(input: { entry?: Partial<EditorialFieldsRequest["entry"]> } | undefined): EditorialFieldsRequest["entry"] {
  const entry = { providerId: input?.entry?.providerId, modelId: input?.entry?.modelId, recordId: input?.entry?.recordId };
  if (![entry.providerId, entry.modelId, entry.recordId].every(value => typeof value === "string" && value)) throw new EditorialError("invalid-request", "Choose a saved entry.");
  return entry as EditorialFieldsRequest["entry"];
}

/** Moves an unpublished, unused Entry to trash. Its newest revision keeps the values for restore. */
export async function trashSourceEntry(host: SourceContentHost, input: { entry: EditorialFieldsRequest["entry"]; expectedGeneration: number }) {
  const entry = entryRef(input);
  if (!Number.isSafeInteger(input?.expectedGeneration)) throw new EditorialError("invalid-request", "Choose a saved entry.");
  return guardedEdit(host, async (_editor, snapshot, store) => {
    const record = snapshot.project.providers.content.find(row => row.id === entry.providerId)
      ?.entries.find(row => row.modelId === entry.modelId && row.id === entry.recordId);
    if (!record) throw new EditorialError("not-found", "Entry is unavailable.");
    if (record.generation !== input.expectedGeneration) throw new EditorialError("revision-conflict", "Entry changed. Reopen it before moving it to trash.");
    if (record.lifecycle !== "draft") throw new EditorialError("invalid-request", "Unpublish the entry before moving it to trash.");
    const uses = sourceEntryUses(snapshot.project, entry);
    if (uses.length) throw new EditorialError("forbidden", `Still used by ${uses.map(use => use.label).join(", ")}. Remove those references in the site source first.`);
    const expectedMutationToken = snapshot.tokens.content;
    if (typeof expectedMutationToken !== "number") throw new Error("Missing content token.");
    await store.transact({ expectedMutationToken, operations: [{ kind: "delete-entry", id: record.id }] });
    return { id: record.id };
  });
}

/** Trashed Entries of one model, newest first, each with the values it can be restored with. */
export async function listSourceTrash(host: SourceContentHost, input: { modelId: string }) {
  if (typeof input?.modelId !== "string" || !input.modelId) throw new EditorialError("invalid-request", "Choose a content type.");
  const { composerConfig: config, policy } = host;
  const store = await createFilesystemContentStore({
    contentRoot: workspaceDomainRoots(config.paths, policy.workspaceId).content,
    validationPolicy: await (await identityRuntime()).loadContentValidation(config),
  });
  return (await store.listRemovedEntries(input.modelId)).map(revision => ({ recordId: revision.entry.recordId, revisionId: revision.id, values: revision.values, editedAt: revision.createdAt }));
}

/** Puts a trashed Entry back as a draft with the values it was trashed with. */
export async function restoreSourceEntry(host: SourceContentHost, input: { entry: EditorialFieldsRequest["entry"]; revisionId: string }) {
  const entry = entryRef(input);
  if (typeof input?.revisionId !== "string" || !input.revisionId) throw new EditorialError("invalid-request", "Choose a trashed entry.");
  return guardedEdit(host, async (_editor, snapshot, store) => {
    const provider = snapshot.project.providers.content.find(row => row.id === entry.providerId);
    const model = provider?.models.find(row => row.id === entry.modelId);
    if (!provider || !model) throw new EditorialError("not-found", "The entry's content type no longer exists.");
    if (provider.entries.some(row => row.id === entry.recordId)) throw new EditorialError("invalid-request", "The entry is not in trash.");
    const latest = (await store.listRemovedEntries(entry.modelId)).find(revision => revision.entry.recordId === entry.recordId);
    if (!latest || latest.id !== input.revisionId || latest.entry.providerId !== entry.providerId) throw new EditorialError("revision-conflict", "Trash changed. Reopen it before restoring.");
    const count = provider.entries.filter(row => row.modelId === model.id).length;
    const limit = host.createLimits && Object.hasOwn(host.createLimits, model.id) ? host.createLimits[model.id] : undefined;
    if ((model.document.kind === "single" && count > 0) || (limit !== undefined && count >= limit)) throw new EditorialError("forbidden", `${model.document.name} has no room for another entry.`);
    const record = createContentEntryRecord(model.id, latest.values as ContentEntryRecord["values"], { id: entry.recordId });
    const expectedMutationToken = snapshot.tokens.content;
    if (typeof expectedMutationToken !== "number") throw new Error("Missing content token.");
    try { await store.transact({ expectedMutationToken, operations: [{ kind: "put-entry", record }] }); }
    catch (error) {
      if (error instanceof ContentPersistenceError && error.code === "validation") throw new EditorialError("invalid-value", `The entry no longer fits ${model.document.name}: ${error.message}`);
      throw error;
    }
    return { id: record.id, lifecycle: "draft" as const };
  });
}

async function guardedEdit<T>(host: SourceContentHost,
  apply: (editor: ContentEditorialBoundary, snapshot: AuthoringWorkspaceState, store: Awaited<ReturnType<typeof createFilesystemContentStore>>) => Promise<T>, actor = "local-owner") {
  const { composerConfig: config, policy, approvedFingerprint } = host;
  if (policy.version !== 1 || !/^[a-f0-9]{64}$/.test(approvedFingerprint)) {
    throw new Error("A reviewed source policy is required.");
  }
  return executeAuthoringOperation(config.workspaceRoot, async () => {
    if (await host.recovery() !== "clear") throw new Error("Resolve pending recovery before saving.");
    const roots = workspaceDomainRoots(config.paths, policy.workspaceId);
    const barriers = [join(config.paths.data, "workspaces"), roots.mappings, roots.sitemaps, config.paths.assets];
    const save = async () => {
      const snapshot = await captureAuthoringWorkspaceState(host);
      const comparison = compareCapturedStructure({ ...host, snapshot, recovery: await host.recovery() });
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
      return apply(editor, snapshot, store);
    };
    const lock = (index: number): ReturnType<typeof save> => index === barriers.length
      ? save() : withMutationBarrier(barriers[index]!, () => lock(index + 1), { existingOnly: true });
    return lock(0);
  });
}
