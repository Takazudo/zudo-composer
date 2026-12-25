import { JsonValue } from '@zudo-composer/component-contract';

/** A persisted record id in its provider's namespace. */
type RecordId = string;

declare const CONTENT_MODEL_SCHEMA_VERSION: 1;
declare const CONTENT_ENTRY_SCHEMA_VERSION: 1;
type ContentModelKind = "collection" | "single";
interface ContentRecordRef {
    providerId: string;
    recordId: RecordId;
}
interface ContentEntryRef extends ContentRecordRef {
    modelId: RecordId;
}
/** New selections retain the exact checksum. Legacy references continue to follow the head. */
type ContentAssetRef = {
    providerId: string;
    assetId: string;
    versionId?: string;
};
type ContentAssetUse = {
    kind: "image";
    asset: ContentAssetRef;
    alt: string;
    decorative: boolean;
    caption: string;
} | {
    kind: "link";
    asset: ContentAssetRef;
    label: string;
} | {
    kind: "download";
    asset: ContentAssetRef;
    label: string;
    showSize: boolean;
    showType: boolean;
} | {
    kind: "card";
    asset: ContentAssetRef;
    title: string;
    description: string;
};
type ContentValueSchema = {
    kind: "text" | "long-text" | "markdown" | "number" | "boolean" | "date" | "slug" | "color" | "url";
} | {
    kind: "choice";
    options: {
        value: string;
        label: string;
    }[];
} | {
    kind: "reference";
    target: ContentRecordRef;
} | {
    kind: "reference-list";
    target: ContentRecordRef;
    ordered: boolean;
} | {
    kind: "object";
    fields: ContentFieldDefinition[];
} | {
    kind: "list";
    item: ContentValueSchema;
} | {
    kind: "asset-use";
    use: ContentAssetUse["kind"];
};
type ContentFieldDefinition = {
    id: RecordId;
    key: string;
    label: string;
    required: boolean;
} & ContentValueSchema;
/** Inverses are presentation metadata. Only the named owning field stores edges. */
interface ContentInverseDefinition {
    id: string;
    label: string;
    source: ContentRecordRef;
    fieldId: string;
}
interface ContentPresentation {
    groups: {
        id: string;
        label: string;
        fieldIds: string[];
    }[];
    views: {
        id: string;
        label: string;
        fieldIds: string[];
    }[];
    inverses: ContentInverseDefinition[];
}
interface ContentModelDocument {
    schemaVersion: typeof CONTENT_MODEL_SCHEMA_VERSION;
    id: RecordId;
    name: string;
    description: string;
    kind: ContentModelKind;
    fields: ContentFieldDefinition[];
    presentation?: ContentPresentation;
}
interface ContentModelRecord {
    id: RecordId;
    createdAt: string;
    updatedAt: string;
    document: ContentModelDocument;
}
interface ContentEntryRecord {
    schemaVersion: typeof CONTENT_ENTRY_SCHEMA_VERSION;
    id: RecordId;
    modelId: RecordId;
    createdAt: string;
    updatedAt: string;
    values: Record<RecordId, JsonValue>;
    lifecycle: "draft" | "published";
    /** Storage assigns a new generation atomically for every entry mutation. */
    generation: number;
}
interface ContentCompletenessDiagnostic {
    code: "required-value-missing" | "semantic-value-incomplete";
    modelId: RecordId;
    entryId: RecordId;
    fieldId: RecordId;
    fieldKey: string;
    message: string;
    path?: readonly (string | number)[];
}

interface HostedIdentities {
    draftRevision: string;
    baseline: {
        gitSha: string;
        contentDigest: string;
    };
    definition: string;
}
interface HostedProvider {
    providerId: string;
    models: ContentModelRecord[];
    entries: ContentEntryRecord[];
}
interface HostedAsset {
    providerId: string;
    assetId: string;
    versionId: string;
    checksum: string;
    url: string;
    label: string;
}
/** A pending lifecycle change the next publication delivers; it never deletes working data before then. */
interface HostedLifecycleChange {
    entry: ContentEntryRef;
    change: "unpublish" | "remove" | "publish";
}
interface HostedState extends HostedIdentities {
    providers: HostedProvider[];
    integrationFence: number;
    lifecycleChanges?: HostedLifecycleChange[];
}
interface HostedSnapshot extends HostedIdentities {
    id: string;
    digest: string;
    providers: HostedProvider[];
    assets: HostedAsset[];
    diagnostics: ContentCompletenessDiagnostic[];
    renderData: JsonValue;
}
type HostedPublicationStage = "submitted" | "building" | "verified" | "integrated" | "deployed" | "failed" | "conflict" | "unavailable";
interface HostedPublication {
    id: string;
    snapshotId: string;
    expectedBaseline: HostedIdentities["baseline"];
    status: HostedPublicationStage;
    statusVersion: number;
    message?: string;
    gitSha?: string;
    lastProvenStatus?: "submitted" | "building" | "verified" | "integrated" | "deployed";
    facts?: Record<string, string>;
    integratedFence?: number;
}
/** The identities a command left: the caller's `expected` for its next command. Commands answer these; reads answer content. */
interface HostedStateIdentity extends HostedIdentities {
    integrationFence: number;
}
/** What a replay needs and nothing more: no content, so a row stays small however large the store grows. */
interface HostedReceiptResult {
    state: HostedStateIdentity;
    createdEntry?: ContentEntryRef;
    snapshotId?: string;
    publication?: HostedPublication;
    /** Composer publish receipts: the member who applied the reviewed plan, kept so a retry by anyone reports them. */
    publishedBy?: string;
}
/** One small row per operation. Keys never expire in this version, so none is ever recycled. */
interface HostedReceipt {
    actorId: string;
    operationKey: string;
    fingerprint: string;
    result: HostedReceiptResult;
}
type HostedRevisionOperation = "initial" | "set-fields" | "create-entry" | "add-entry" | "reorder" | "restore-revision" | "adopt-canonical-baseline" | "composer-publish";
/**
 * One immutable working revision of one Entry. It is written in the same atomic commit as the Entry change and
 * its receipt, and it is never updated or pruned: history is retained for the life of the storage.
 */
interface HostedRevision {
    id: string;
    entry: ContentEntryRef;
    /** 1-based and contiguous per Entry; the newest revision has the highest sequence. */
    sequence: number;
    parentId: string | null;
    values: Record<string, JsonValue>;
    /** The hosted definition the values were written under. */
    definition: string;
    createdAt: string;
    /** The authenticated actor, or null when the values came from canonical content rather than an edit here. */
    actor: HostedActor | null;
    /** Trusted host label for the entry point, from the service options; never a request value. */
    source: string;
    operation: {
        kind: HostedRevisionOperation;
        key: string | null;
    };
    restoredFrom?: string;
}
/** The one mutable row. Its size is bounded by the working and baseline content, never by history. */
interface HostedHead {
    /** Opaque storage version compared by every commit; it changes on every successful commit. */
    version: string;
    state: HostedState;
    baselineProviders: HostedProvider[];
    activePublicationId: string | null;
}
/** One conditional write. Receipts, snapshots and revisions are insert-only; a publication replaces the row with its id. */
interface HostedCommit {
    expectedVersion: string;
    head: HostedHead;
    receipt?: HostedReceipt;
    snapshot?: HostedSnapshot;
    publication?: HostedPublication;
    revisions?: HostedRevision[];
}
/**
 * Narrow keyed reads plus one atomic conditional commit, e.g. a single D1 `batch()`.
 * The service prepares every commit from detached reads, so no transaction stays open across host code,
 * and retries a refused commit from fresh reads. Every read returns detached data.
 */
interface HostedStorage {
    readHead(): Promise<HostedHead>;
    readReceipt(actorId: string, operationKey: string): Promise<HostedReceipt | null>;
    readSnapshot(snapshotId: string): Promise<HostedSnapshot | null>;
    readPublication(publicationId: string): Promise<HostedPublication | null>;
    readRevision(revisionId: string): Promise<HostedRevision | null>;
    /** One Entry's revisions, newest first, below `beforeSequence` when given; never more than `limit`. */
    listRevisions(entry: ContentEntryRef, page: {
        beforeSequence?: number;
        limit: number;
    }): Promise<HostedRevision[]>;
    /**
     * Write everything or nothing. Resolve false, writing nothing, when the stored head is missing or its version differs from
     * `expectedVersion`, when `head.version` equals `expectedVersion`, or when the receipt (actorId, operationKey), snapshot id,
     * revision id or revision (entry, sequence) already exists. The version check must be decided inside the same atomic write;
     * a stored version that merely equals `head.version` afterwards is not proof the write applied. Throw only when the
     * outcome is unknown or storage failed; a throw after a durable write is recovered through the receipt.
     */
    commit(change: HostedCommit): Promise<boolean>;
}
interface HostedActor {
    id: string;
}

interface ComposerPublishSource {
    /** Where the values come from, shown to the reviewer: e.g. `{ kind: "native-workspace", id, captureDigest }`. */
    origin: {
        kind: string;
        id: string;
        captureDigest: string;
    };
    /** The host commit the workspace content belongs to. */
    gitSha: string;
    /** The host's hosted definition identity for these providers. */
    definition: string;
    /** The complete content to publish; Entries missing here are removed from the store. */
    providers: HostedProvider[];
    /** Optional: the store baseline this workspace last published or migrated from. Planning refuses when the store has moved since. */
    basedOn?: HostedIdentities["baseline"];
}

/** The subset of Cloudflare's `D1Database` this adapter uses. */
interface D1PreparedStatementLike {
    bind(...values: unknown[]): D1PreparedStatementLike;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{
        results?: T[];
    }>;
    run(): Promise<unknown>;
}
interface D1DatabaseLike {
    prepare(sql: string): D1PreparedStatementLike;
    batch(statements: D1PreparedStatementLike[]): Promise<{
        results?: Record<string, unknown>[];
        meta?: {
            changes?: number;
        };
    }[]>;
}

/** One record as it is written: an id plus its already-serialized JSON text. */
interface RecordEnvelope {
    readonly id: string;
    readonly json: string;
}
interface RecordTransactionContext {
    readonly generation: number;
    readonly mutationToken: string;
    readonly records: readonly RecordEnvelope[];
}
/**
 * The complete next state of the domain. A transaction is expressed as the
 * whole record set rather than a diff so before/after graph validation happens
 * on one value, and so the commit has exactly one outcome for every record.
 */
interface RecordTransactionPlan<T> {
    readonly records: readonly RecordEnvelope[];
    readonly result: T;
}
interface RecordTransactionSnapshot {
    readonly schemaVersion: number;
    readonly generation: number;
    readonly mutationToken: string;
    readonly records: readonly RecordEnvelope[];
}

/** Whole-record transaction capability, independent of a filesystem transport. */
interface RecordTransactionStorage {
    readonly root: string;
    snapshot(): Promise<RecordTransactionSnapshot>;
    mutationToken(): Promise<string>;
    commit<T>(plan: (context: RecordTransactionContext) => Promise<RecordTransactionPlan<T>> | RecordTransactionPlan<T>, options?: {
        expectedMutationToken?: string;
        signal?: AbortSignal;
    }): Promise<T>;
}

/** The activated release's Content for this provider; null before anything was activated. */
interface NativePublishedContent {
    release: string;
    fence: number;
    entries: readonly ContentEntryRecord[];
}

declare const AUTHORING_SCHEMA_VERSION = 1;
/** One record's stored size limit, kept under D1's 2 MB row and bound-value limit with room for the other columns. */
declare const AUTHORING_MAX_RECORD_BYTES = 1900000;
declare const AUTHORING_TABLE_DEFINITIONS: Readonly<{
    [k: string]: string;
}>;
/**
 * `conflict`: a precondition refused the batch, so nothing was written; re-read and retry.
 * `incompatible`: the database holds tables this store does not own; nothing was created or changed.
 * `invalid`: the request was refused before anything was sent. `failed`: D1 failed; the write may or may not have committed.
 */
declare class HostedAuthoringError extends Error {
    readonly code: "conflict" | "incompatible" | "invalid" | "not-found" | "failed";
    constructor(code: "conflict" | "incompatible" | "invalid" | "not-found" | "failed", message: string, options?: {
        cause?: unknown;
    });
}
interface AuthoringHead {
    generation: number;
    mutationToken: string;
}
interface AuthoringCommit {
    expectedMutationToken: string;
    upserts: readonly RecordEnvelope[];
    deletes: readonly string[];
}
type AuthoringSeed = Readonly<Record<string, readonly RecordEnvelope[]>>;
interface HostedAuthoringStore {
    readonly domains: readonly string[];
    /** Creates the tables and writes `seed()` once, in one batch. A workspace that exists is never reseeded. */
    initialize(seed: () => Promise<AuthoringSeed> | AuthoringSeed): Promise<"created" | "existing">;
    head(domain: string): Promise<AuthoringHead>;
    snapshot(domain: string): Promise<RecordTransactionSnapshot>;
    /** Applies the changes only when the domain is still at `expectedMutationToken`; otherwise `conflict` and nothing is written. */
    commit(domain: string, change: AuthoringCommit): Promise<AuthoringHead>;
}
declare function recordDigest(json: string): Promise<string>;
declare function createD1HostedAuthoringStore(db: D1DatabaseLike, options: {
    domains: readonly string[];
}): HostedAuthoringStore;

/** The wire domains, and the authoring-store domain each one's records live in. */
declare const HOSTED_PROVIDER_DOMAINS: Readonly<{
    readonly content: "content";
    readonly mapping: "mapping";
    readonly sitemapper: "sitemap";
}>;
type HostedProviderDomain = keyof typeof HOSTED_PROVIDER_DOMAINS;
/** The only operations that write: Entry values. Models, Mapping and Sitemap are code-owned, so they are never offered. */
declare const HOSTED_PROVIDER_WRITES: ReadonlySet<string>;
/** Whether `operation` is served on this wire domain, and whether it writes. Undefined: not served. */
declare function hostedProviderAction(domain: string, operation: string | null): "read" | "write" | undefined;
/**
 * One authoring domain as the stores' record seam. A commit plans on a fresh read and is applied only while the
 * domain is still at that read; a write that lands in between is retried on the newer read. An explicit expected
 * token that no longer matches is a conflict, never retried.
 */
declare function authoringRecordTransactions(store: HostedAuthoringStore, domain: string, retries?: number): RecordTransactionStorage;
interface HostedProviderRequest {
    domain: string;
    request: Request;
    actorId: string;
    store: HostedAuthoringStore;
    /** The one workspace id the app opens in hosted mode; every request must name it. */
    workspaceId: string;
    /** The Content currently live, for the editor's published comparison; null before the first publish. */
    readPublished?(): Promise<Omit<NativePublishedContent, "fence"> | null>;
    maxBodyBytes?: number;
}

/** The Content domain records of a new workspace holding exactly these models and Entries (lifecycles kept). */
declare function contentRecordsFromSeed(seed: {
    models: readonly ContentModelRecord[];
    entries: readonly ContentEntryRecord[];
}): Promise<RecordEnvelope[]>;
/** The provider id the app's Content store gives its own models and Entries. */
declare const WORKSPACE_CONTENT_PROVIDER_ID: string;
/** The Content domain records of a new workspace seeded from one hosted provider, e.g. the store's published baseline. */
declare function contentRecordsFromHostedProvider(provider: HostedProvider): Promise<RecordEnvelope[]>;
/** The workspace's current models and Entries as one hosted provider, ready for `planComposerPublish`. */
declare function hostedProviderFromContentRecords(records: readonly RecordEnvelope[], providerId: string): Promise<HostedProvider>;

type HostedAuthoringAction = "read" | "write" | "publish";
/** The subset of Cloudflare's R2 bucket binding the upload routes use. */
interface R2BucketLike {
    head(key: string): Promise<unknown | null>;
    get(key: string): Promise<{
        body: ReadableStream | null;
        httpMetadata?: {
            contentType?: string;
        };
    } | null>;
    put(key: string, value: ArrayBuffer | Uint8Array, options?: {
        httpMetadata?: {
            contentType?: string;
        };
        sha256?: string;
    }): Promise<unknown>;
}
interface HostedAuthoringPublishOptions {
    /** The hosted Content store, or a function that opens it when a publish request arrives. */
    storage: HostedStorage | (() => Promise<HostedStorage>);
    /** Builds what to publish from the workspace's current records, e.g. with `hostedProvidersFromContentRecords`. */
    source(read: (domain: string) => Promise<readonly RecordEnvelope[]>): Promise<ComposerPublishSource>;
    digest(value: string): Promise<string>;
    createId(): string;
    now(): string;
    /** Host validation of the complete content; throw to refuse. */
    validate?(providers: ComposerPublishSource["providers"]): void | Promise<void>;
}
interface HostedAuthoringServerOptions {
    db: D1DatabaseLike;
    /** Path prefix the routes answer under, for example `/projects/pinsel/api/authoring`. */
    basePath: string;
    /** Default: content, mapping, sitemap and assets. */
    domains?: readonly string[];
    /** The workspace's first records, written once when the database is empty. */
    seed(): Promise<AuthoringSeed> | AuthoringSeed;
    /** Signed-in member check: return the actor, or a Response (401/403) to send as is. */
    authorize(request: Request, action: HostedAuthoringAction): Promise<{
        actorId: string;
    } | Response>;
    /** Upload bytes; without it the asset routes answer 404. */
    bucket?: R2BucketLike;
    /** Renders one route of the site from the workspace's current records; without it the preview route answers 404. */
    preview?(input: {
        route: string;
        request: Request;
        read(domain: string): Promise<readonly RecordEnvelope[]>;
    }): Promise<Response>;
    publish?: HostedAuthoringPublishOptions;
    /**
     * Serves the app's own Content, Mapping and Sitemap providers at `<basePath>/providers/<domain>`, speaking the dev
     * server's file-provider protocol over the workspace records. Without it those routes answer 404.
     */
    providers?: Pick<HostedProviderRequest, "workspaceId" | "readPublished" | "maxBodyBytes">;
    /** Largest JSON request body. Default 16 MiB. */
    maxBodyBytes?: number;
}
interface HostedAuthoringServer {
    readonly store: HostedAuthoringStore;
    /** Answers a request under `basePath`, or null for any other path. */
    handle(request: Request): Promise<Response | null>;
}
declare const HOSTED_AUTHORING_DOMAINS: readonly string[];
declare function createHostedAuthoringServer(options: HostedAuthoringServerOptions): HostedAuthoringServer;

export { AUTHORING_MAX_RECORD_BYTES, AUTHORING_SCHEMA_VERSION, AUTHORING_TABLE_DEFINITIONS, HOSTED_AUTHORING_DOMAINS, HOSTED_PROVIDER_DOMAINS, HOSTED_PROVIDER_WRITES, HostedAuthoringError, WORKSPACE_CONTENT_PROVIDER_ID, authoringRecordTransactions, contentRecordsFromHostedProvider, contentRecordsFromSeed, createD1HostedAuthoringStore, createHostedAuthoringServer, hostedProviderAction, hostedProviderFromContentRecords, recordDigest };
export type { AuthoringCommit, AuthoringHead, AuthoringSeed, HostedAuthoringAction, HostedAuthoringPublishOptions, HostedAuthoringServer, HostedAuthoringServerOptions, HostedAuthoringStore, HostedProviderDomain, R2BucketLike };
