// The hosted workspace's Assets library, for a portable Worker: the same catalog rules as the local files store
// (src/assets/storage/filesystem), with the catalog kept as one record of the workspace's `assets` domain (so every
// mutation is one compare-and-swap) and the bytes content-addressed in R2 at `assets/<sha256>`. It speaks the dev
// server's asset protocol (`createFileProviderAssetProvider`), so the app's Assets screen runs unchanged.
import { sniffAsset } from "../assets/model/sniff";
import {
  AssetPersistenceError, compareAssetSummariesNewestFirst, createAssetRecord, currentAssetVersion, placeAssetFolder, summarizeAsset,
  type AssetInitializationOutcome, type AssetListOptions, type AssetLoadOutcome, type AssetMetadataPatch, type AssetFolderPatch,
  type AssetMutationPrecondition, type AssetPersistenceErrorCode, type AssetPersistenceOperation, type AssetRecord, type AssetSummary,
} from "../assets/library";
import {
  ASSET_MAX_BYTE_LENGTH, ASSET_SCHEMA_VERSION, assetVersionUrl, isAssetRevision, isValidAssetChecksum, isValidAssetFileName, validateAssetSnapshot,
  type AssetFolder, type AssetPinManifest, type AssetSnapshot, type AssetVersionPin, type AssetVersionRef,
} from "../assets/model";
import { ASSET_AUTHORING_URL_PATTERN, ASSET_CONTENT_TYPE_BY_EXTENSION, assetContentDisposition } from "../assets/model/asset-kinds.mjs";
import { isPlainObject, isSafeRecordId } from "../shared";
import { createUuidIdFactory } from "../shared/id-factory";
import type { HostedAuthoringStore } from "./store";
import { HOSTED_ASSET_HEADERS } from "./asset-protocol";
export { HOSTED_ASSET_HEADERS };

/** Upload bytes (Cloudflare R2's binding shape). */
export interface R2BucketLike {
  head(key: string): Promise<unknown | null>;
  get(key: string): Promise<{ body: ReadableStream | null; httpMetadata?: { contentType?: string } } | null>;
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string }; sha256?: string }): Promise<unknown>;
}

const CATALOG_ID = "catalog";
const EMPTY_TOKEN = "0".repeat(64);
export const hostedAssetObjectKey = (checksum: string) => `assets/${checksum}`;

const error = (operation: AssetPersistenceOperation, code: AssetPersistenceErrorCode, message: string) =>
  new AssetPersistenceError(operation, code, message, code === "read-failed" || code === "write-failed");
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer);

export interface HostedAssetStoreOptions {
  store: HostedAuthoringStore;
  bucket: R2BucketLike;
  /** Default: the local files store's ids (a hint plus a random UUID). */
  createId?(hint: string): string;
  now?(): string;
}

export class HostedAssetStore {
  readonly provider = { id: "asset-files", label: "Project files" } as const;
  private readonly createId: (hint: string) => string;
  private readonly now: () => string;
  constructor(private readonly options: HostedAssetStoreOptions) {
    this.createId = options.createId ?? createUuidIdFactory();
    this.now = options.now ?? (() => new Date().toISOString());
  }

  async snapshot(): Promise<AssetSnapshot> {
    const record = (await this.options.store.snapshot("assets")).records.find(item => item.id === CATALOG_ID);
    if (!record) return { schemaVersion: ASSET_SCHEMA_VERSION, mutationToken: EMPTY_TOKEN, records: [], folders: [] };
    let raw: unknown;
    try { raw = JSON.parse(record.json); } catch { /* reported below */ }
    if (!validateAssetSnapshot(raw)) throw error("snapshot", "recovery-required", "The hosted Assets catalog is not valid. It is kept as it is for recovery.");
    return raw;
  }
  async initialize(): Promise<AssetInitializationOutcome> {
    try { return { status: "ready", summaries: await this.list() }; } catch (cause) {
      if (cause instanceof AssetPersistenceError && cause.code === "recovery-required") {
        return { status: "recovery-required", summaries: [], recovery: { kind: "quarantined", reason: "invalid", sourcePreserved: true, affectedRecordIds: [], message: cause.message } };
      }
      throw cause;
    }
  }
  async list(options: AssetListOptions = {}): Promise<readonly AssetSummary[]> {
    if (!isPlainObject(options) || Object.keys(options).some(key => !["state", "folderId"].includes(key))
      || (options.state !== undefined && !["active", "trash", "all"].includes(options.state as string))
      || (options.folderId !== undefined && options.folderId !== null && !isSafeRecordId(options.folderId))) throw error("list", "validation", "Invalid Assets list options.");
    return (await this.snapshot()).records.filter(({ document }) => (options.state === "all" || document.state === (options.state ?? "active"))
      && (options.folderId === undefined || document.folderId === options.folderId)).map(summarizeAsset).sort(compareAssetSummariesNewestFirst);
  }
  async get(id: string): Promise<AssetLoadOutcome> {
    if (!isSafeRecordId(id)) throw error("get", "validation", "Invalid Assets id.");
    const record = (await this.snapshot()).records.find(item => item.id === id);
    if (!record) return { status: "not-found", id };
    return await this.options.bucket.head(hostedAssetObjectKey(currentAssetVersion(record).checksum)) ? { status: "loaded", record } : { status: "bytes-missing", record, reason: "missing" };
  }
  async upload(input: { fileName: string; declaredMimeType: string; bytes: Uint8Array; folderId?: string | null; note?: string; expectedMutationToken?: string }): Promise<AssetRecord> {
    if (!isValidAssetFileName(input.fileName)) throw error("put", "validation", "Assets filename must be bounded safe display metadata.");
    if (input.note !== undefined && (typeof input.note !== "string" || input.note.length > 10000)) throw error("put", "validation", "Assets note must be a string of at most 10,000 characters.");
    const staged = await this.stage(input.bytes, input.declaredMimeType);
    return this.mutate("put", input.expectedMutationToken, snapshot => {
      const record = createAssetRecord({ fileName: input.fileName, folderId: input.folderId, note: input.note, mimeType: staged.mimeType, checksum: staged.checksum, byteLength: staged.byteLength },
        { id: this.mintId(snapshot, "assets"), timestamp: this.now() });
      snapshot.records.push(record);
      return record;
    });
  }
  async replace(id: string, bytes: Uint8Array, declaredMimeType: string, precondition: AssetMutationPrecondition): Promise<AssetRecord> {
    this.assertPrecondition(precondition);
    const staged = await this.stage(bytes, declaredMimeType);
    return this.mutate("replace", precondition.expectedMutationToken, snapshot => {
      const record = this.requireRecord(snapshot, id, precondition);
      if (record.document.state !== "active") throw error("replace", "validation", "Restore the asset before replacing it.");
      const version = { id: staged.checksum, checksum: staged.checksum, byteLength: staged.byteLength, mimeType: staged.mimeType,
        url: assetVersionUrl(staged.checksum, staged.mimeType), createdAt: this.timestamp(record.updatedAt) };
      if (!record.document.versions.some(item => item.id === version.id)) record.document.versions.push(version);
      record.document.currentVersionId = version.id;
      this.bump(record);
      return record;
    });
  }
  updateMetadata(id: string, patch: AssetMetadataPatch, precondition: AssetMutationPrecondition): Promise<AssetRecord> {
    if (!isPlainObject(patch) || !Object.keys(patch).length || Object.keys(patch).some(key => !["fileName", "folderId", "note"].includes(key))) return Promise.reject(error("metadata", "validation", "Unsupported or empty metadata patch."));
    return this.editRecord("metadata", id, precondition, record => {
      if (record.document.state !== "active") throw error("metadata", "validation", "Restore the asset before editing it.");
      Object.assign(record.document, structuredClone(patch));
    });
  }
  trash(id: string, precondition: AssetMutationPrecondition) { return this.editRecord("trash", id, precondition, record => { record.document.state = "trash"; }); }
  restore(id: string, precondition: AssetMutationPrecondition) { return this.editRecord("restore", id, precondition, record => { record.document.state = "active"; }); }
  createFolder(input: { name: string; parentId: string | null; index?: number }, expectedMutationToken: string): Promise<AssetFolder> {
    if (!isPlainObject(input) || Object.keys(input).some(key => !["name", "parentId", "index"].includes(key)) || !("name" in input) || !("parentId" in input)) return Promise.reject(error("folder", "validation", "Folder input requires name and parentId."));
    if (typeof expectedMutationToken !== "string") return Promise.reject(error("folder", "validation", "Folder creation requires a snapshot mutation token."));
    return this.mutate("folder", expectedMutationToken, snapshot => {
      const timestamp = this.now();
      const folder: AssetFolder = { id: this.mintId(snapshot, "folder"), name: input.name, parentId: input.parentId, state: "active", revision: 1, createdAt: timestamp, updatedAt: timestamp };
      snapshot.folders.push(folder);
      if (input.index !== undefined) this.placeFolder(snapshot, folder, input.index);
      return folder;
    });
  }
  updateFolder(id: string, patch: AssetFolderPatch, precondition: AssetMutationPrecondition): Promise<AssetFolder> {
    if (!isPlainObject(patch) || !Object.keys(patch).length || Object.keys(patch).some(key => !["name", "parentId", "index"].includes(key))) return Promise.reject(error("folder", "validation", "Unsupported or empty folder patch."));
    if (patch.index !== undefined && precondition?.expectedMutationToken === undefined) return Promise.reject(error("folder", "validation", "Indexed folder moves require the snapshot token."));
    return this.editFolder(id, precondition, (folder, snapshot) => {
      if (folder.state !== "active") throw error("folder", "validation", "Restore the folder before editing it.");
      const { index, ...metadata } = structuredClone(patch);
      Object.assign(folder, metadata);
      if (index !== undefined) this.placeFolder(snapshot, folder, index as number);
    });
  }
  trashFolder(id: string, precondition: AssetMutationPrecondition) {
    return this.editFolder(id, precondition, (folder, snapshot) => {
      if (snapshot.folders.some(child => child.parentId === id && child.state === "active") || snapshot.records.some(({ document }) => document.folderId === id && document.state === "active")) {
        throw error("folder", "validation", "Move or trash active children before trashing a folder.");
      }
      folder.state = "trash";
    });
  }
  restoreFolder(id: string, precondition: AssetMutationPrecondition) { return this.editFolder(id, precondition, folder => { folder.state = "active"; }); }
  async resolveVersion(ref: AssetVersionRef): Promise<AssetVersionPin> { return this.resolve(await this.snapshot(), ref); }
  async pinManifest(refs: readonly AssetVersionRef[]): Promise<AssetPinManifest> {
    if (!Array.isArray(refs)) throw error("pin", "validation", "Assets manifest requires an array of exact-version references.");
    const snapshot = await this.snapshot(), pins = new Map<string, AssetVersionPin>();
    for (const ref of refs) { const pin = await this.resolve(snapshot, ref); pins.set(JSON.stringify([pin.providerId, pin.assetId, pin.versionId]), pin); }
    return { schemaVersion: 1, pins: [...pins.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, pin]) => pin) };
  }

  /** The bytes behind an `/uploaded-assets/…` address: an exact version URL, or an Entry's `asset-<id>` reference. */
  async serve(pathname: string): Promise<Response | null> {
    const pin = /^(.*)\/sha256-([a-f0-9]{64})$/.exec(pathname);
    const address = pin?.[1] ?? pathname;
    if (ASSET_AUTHORING_URL_PATTERN.test(address)) {
      const record = (await this.snapshot()).records.find(item => item.id === address.slice("/uploaded-assets/asset-".length));
      const version = record?.document.state === "active" ? record.document.versions.find(item => item.id === (pin?.[2] ?? record.document.currentVersionId)) : undefined;
      return version ? new Response(null, { status: 307, headers: { location: version.url, "cache-control": "no-store" } }) : new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
    }
    const match = /^\/uploaded-assets\/sha256-([a-f0-9]{64})\.([a-z0-9]+)$/.exec(pathname);
    if (!match) return null;
    const contentType = (ASSET_CONTENT_TYPE_BY_EXTENSION as Record<string, string | undefined>)[match[2]!];
    // Only bytes the catalog retains are served: an upload that never reached the catalog stays private.
    const retained = contentType && (await this.snapshot()).records.some(record => record.document.versions.some(version => version.url === pathname));
    const object = retained ? await this.options.bucket.get(hostedAssetObjectKey(match[1]!)) : null;
    if (!contentType || !object?.body) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
    const disposition = assetContentDisposition(contentType, match[1]!);
    return new Response(object.body, { headers: {
      // Members only: shared caches must not keep these bytes.
      "content-type": contentType, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox", ...(disposition ? { "content-disposition": disposition } : {}),
    } });
  }

  private async stage(bytes: Uint8Array, declaredMimeType: string) {
    if (!bytes.length || bytes.length > ASSET_MAX_BYTE_LENGTH) throw error("put", "validation", `An upload must be 1 to ${ASSET_MAX_BYTE_LENGTH} bytes.`);
    const sniffed = sniffAsset(bytes, declaredMimeType || undefined);
    if (!sniffed) throw error("put", "validation", "Assets signature is not allowed or does not match its metadata.");
    const checksum = hex(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
    // Content-addressed: the same bytes are stored once and an object never changes, so writing first is safe.
    if (!await this.options.bucket.head(hostedAssetObjectKey(checksum))) {
      await this.options.bucket.put(hostedAssetObjectKey(checksum), bytes, { httpMetadata: { contentType: sniffed.mimeType }, sha256: checksum });
    }
    return { checksum, byteLength: bytes.length, mimeType: sniffed.mimeType };
  }
  /** `edit` checks the revision of what it changes, so a write to anything else in between only asks for another look. An explicit expected token that no longer matches is a conflict, never retried. */
  private async mutate<T>(operation: AssetPersistenceOperation, expectedToken: string | undefined, edit: (snapshot: AssetSnapshot) => T, retries = 3): Promise<T> {
    if (expectedToken !== undefined && !isValidAssetChecksum(expectedToken)) throw error(operation, "validation", "Expected Assets snapshot token must be a valid token.");
    for (let attempt = 0; ; attempt++) {
      const head = await this.options.store.head("assets");
      const snapshot = await this.snapshot();
      if (expectedToken !== undefined && expectedToken !== snapshot.mutationToken) throw error(operation, "conflict", "Assets snapshot changed; reload before retrying.");
      const result = edit(snapshot);
      snapshot.mutationToken = randomToken();
      if (!validateAssetSnapshot(snapshot)) throw error(operation, "validation", "Invalid Assets metadata graph: check names, revisions, versions, folder parents, cycles, collisions and trash state.");
      try {
        await this.options.store.commit("assets", { expectedMutationToken: head.mutationToken, upserts: [{ id: CATALOG_ID, json: JSON.stringify(snapshot) }], deletes: [] });
        return structuredClone(result);
      } catch (cause) {
        if ((cause as { code?: string }).code !== "conflict") throw cause;
        if (attempt >= retries) throw error(operation, "conflict", "Assets changed while saving; reload before retrying.");
      }
    }
  }
  private editRecord(operation: AssetPersistenceOperation, id: string, precondition: AssetMutationPrecondition, edit: (record: AssetRecord) => void) {
    this.assertPrecondition(precondition);
    return this.mutate(operation, precondition.expectedMutationToken, snapshot => { const record = this.requireRecord(snapshot, id, precondition); edit(record); this.bump(record); return record; });
  }
  private editFolder(id: string, precondition: AssetMutationPrecondition, edit: (folder: AssetFolder, snapshot: AssetSnapshot) => void) {
    this.assertPrecondition(precondition);
    return this.mutate("folder", precondition.expectedMutationToken, snapshot => {
      const folder = snapshot.folders.find(item => item.id === id);
      if (!folder) throw error("folder", "not-found", "Assets folder does not exist.");
      if (folder.revision !== precondition.expectedRevision) throw error("folder", "conflict", "Assets folder changed; reload before retrying.");
      edit(folder, snapshot); this.bump(folder); return folder;
    });
  }
  private placeFolder(snapshot: AssetSnapshot, folder: AssetFolder, index: number) {
    const placed = placeAssetFolder(snapshot.folders, folder, index);
    if (!placed) throw error("folder", "validation", "Folder insertion index is outside the current sibling list.");
    snapshot.folders = placed;
  }
  private assertPrecondition(value: AssetMutationPrecondition | undefined): asserts value is AssetMutationPrecondition {
    if (!isPlainObject(value) || !isAssetRevision(value.expectedRevision) || Object.keys(value).some(key => !["expectedRevision", "expectedMutationToken"].includes(key))
      || (value.expectedMutationToken !== undefined && !isValidAssetChecksum(value.expectedMutationToken))) {
      throw error("metadata", "validation", "An explicit expected metadata revision and valid optional snapshot token are required.");
    }
  }
  private requireRecord(snapshot: AssetSnapshot, id: string, precondition: AssetMutationPrecondition): AssetRecord {
    const record = snapshot.records.find(item => item.id === id);
    if (!record) throw error("metadata", "not-found", "Assets asset does not exist.");
    if (record.revision !== precondition.expectedRevision || (precondition.expectedMutationToken !== undefined && precondition.expectedMutationToken !== snapshot.mutationToken)) {
      throw error("metadata", "conflict", "Assets changed; reload before retrying.");
    }
    return record;
  }
  private async resolve(snapshot: AssetSnapshot, ref: AssetVersionRef): Promise<AssetVersionPin> {
    if (!ref || ref.providerId !== this.provider.id || !isSafeRecordId(ref.assetId) || !/^[a-f0-9]{64}$/.test(ref.versionId)) throw error("pin", "validation", "Invalid provider-qualified Assets version reference.");
    const record = snapshot.records.find(item => item.id === ref.assetId);
    const version = record?.document.versions.find(item => item.id === ref.versionId);
    if (!record || !version) throw error("pin", "not-found", `Exact Assets version is not retained (asset "${ref.assetId}").`);
    if (!await this.options.bucket.head(hostedAssetObjectKey(version.checksum))) throw error("pin", "bytes-missing", `Exact Assets version bytes are missing (asset "${record.id}").`);
    return { providerId: this.provider.id, assetId: record.id, versionId: version.id, checksum: version.checksum, byteLength: version.byteLength, mimeType: version.mimeType, url: version.url };
  }
  private timestamp(previous: string) { const now = this.now(); return now > previous ? now : previous; }
  private bump(value: { revision: number; updatedAt: string }) { value.revision += 1; value.updatedAt = this.timestamp(value.updatedAt); }
  private mintId(snapshot: AssetSnapshot, hint: string) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const id = this.createId(hint);
      if (isSafeRecordId(id) && !snapshot.records.some(item => item.id === id) && !snapshot.folders.some(item => item.id === id)) return id;
    }
    throw error("put", "write-failed", "Could not mint an unused Assets id.");
  }
}

const FIELDS: Record<string, readonly string[]> = {
  initialize: [], get: [], snapshot: [], list: ["state", "folderId"], upload: ["folderId", "note", "expectedMutationToken"],
  replace: ["precondition"], delete: ["precondition"], trash: ["precondition"], restore: ["precondition"], metadata: ["patch", "precondition"],
  "create-folder": ["input", "expectedMutationToken"], "update-folder": ["patch", "precondition"], "trash-folder": ["precondition"], "restore-folder": ["precondition"],
  "resolve-version": ["ref"], "pin-manifest": ["refs"],
};
const READS = new Set(["initialize", "list", "get", "snapshot", "resolve-version", "pin-manifest"]);
/** Which grant an asset operation needs; anything unknown is checked as a write and then refused. */
export function hostedAssetAction(operation: string | null): "read" | "write" {
  return operation !== null && READS.has(operation) ? "read" : "write";
}
const STATUS: Partial<Record<AssetPersistenceErrorCode, number>> = { validation: 400, "not-found": 404, conflict: 409, blocked: 403, "bytes-missing": 409, "recovery-required": 409 };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/**
 * One asset protocol request (`POST`), already signed in. Deleting is trashing, and clearing is refused: the library
 * has no permanent purge.
 */
export async function handleHostedAssetRequest(assets: HostedAssetStore, request: Request, maxBodyBytes = ASSET_MAX_BYTE_LENGTH): Promise<Response> {
  const operation = request.headers.get(HOSTED_ASSET_HEADERS.operation) ?? "";
  const fail = (status: number, code: string, message: string) => answer(status, { ok: false, error: { code, message, operation } });
  if (request.method !== "POST") return fail(405, "invalid-request", "Assets requests are POST.");
  if (operation === "clear") return fail(403, "blocked", "Permanent purge is unavailable. Trash individual assets instead.");
  if (!Object.hasOwn(FIELDS, operation)) return fail(400, "invalid-request", "A valid assets operation header is required.");
  const binary = operation === "upload" || operation === "replace";
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  // A cross-site form can send neither a JSON body nor these headers, so this doubles as the CSRF check.
  if (!binary && contentType !== "application/json") return fail(415, "invalid-request", "Send JSON with Content-Type: application/json.");
  if (Number(request.headers.get("content-length") ?? "0") > maxBodyBytes) return fail(413, "body-too-large", `Upload exceeds the ${maxBodyBytes}-byte limit. Choose a smaller file.`);
  try {
    let data: Record<string, unknown> = {};
    let bytes = new Uint8Array();
    if (binary) {
      bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > maxBodyBytes) return fail(413, "body-too-large", `Upload exceeds the ${maxBodyBytes}-byte limit. Choose a smaller file.`);
      const header = request.headers.get(HOSTED_ASSET_HEADERS.metadata);
      if (header !== null) data = JSON.parse(decodeURIComponent(header)) as Record<string, unknown>;
    } else {
      const text = await request.text();
      data = text ? JSON.parse(text) as Record<string, unknown> : {};
    }
    if (!isPlainObject(data) || Object.keys(data).some(key => !FIELDS[operation]!.includes(key))) return fail(400, "validation", "Unsupported Assets request field.");
    const id = request.headers.get(HOSTED_ASSET_HEADERS.recordId) ?? "";
    const d = data as Record<string, never>;
    let result: unknown;
    switch (operation) {
      case "initialize": result = await assets.initialize(); break;
      case "list": result = await assets.list(data as AssetListOptions); break;
      case "snapshot": result = await assets.snapshot(); break;
      case "get": result = await assets.get(id); break;
      case "delete": await assets.trash(id, d.precondition); result = true; break;
      case "trash": result = await assets.trash(id, d.precondition); break;
      case "restore": result = await assets.restore(id, d.precondition); break;
      case "metadata": result = await assets.updateMetadata(id, d.patch, d.precondition); break;
      case "create-folder": result = await assets.createFolder(d.input, d.expectedMutationToken); break;
      case "update-folder": result = await assets.updateFolder(id, d.patch, d.precondition); break;
      case "trash-folder": result = await assets.trashFolder(id, d.precondition); break;
      case "restore-folder": result = await assets.restoreFolder(id, d.precondition); break;
      case "resolve-version": result = await assets.resolveVersion(d.ref); break;
      case "pin-manifest": result = await assets.pinManifest(d.refs); break;
      case "replace": result = await assets.replace(id, bytes, contentType, d.precondition); break;
      case "upload": {
        let fileName: string | undefined;
        try { fileName = decodeURIComponent(request.headers.get(HOSTED_ASSET_HEADERS.fileName) ?? ""); } catch { fileName = undefined; }
        if (!fileName) return fail(400, "invalid-request", "A valid encoded assets filename header is required.");
        result = await assets.upload({ fileName, declaredMimeType: contentType, bytes, folderId: d.folderId, note: d.note, expectedMutationToken: d.expectedMutationToken });
        break;
      }
    }
    return answer(200, { ok: true, result });
  } catch (cause) {
    if (cause instanceof SyntaxError || cause instanceof URIError) return fail(400, "validation", "The Assets request could not be read.");
    if (cause instanceof AssetPersistenceError) return fail(STATUS[cause.code] ?? 500, cause.code, cause.message);
    throw cause;
  }
}
