import { JsonValue, ComponentPackManifest, JsonObject as JsonObject$1 } from '@zudo-composer/component-contract';
import { z } from 'zod';

/** Only reviewed host configuration supplies these values. No record or URL selects an import. */
declare const ADMIN_PAGE_ICONS: readonly ["files", "folder", "layers", "list", "network", "image", "file-text", "house"];
interface AdminPageConfig {
    readonly id: string;
    readonly label: string;
    readonly icon: typeof ADMIN_PAGE_ICONS[number];
    /** Absolute path under the editor origin. The entire subtree belongs to this page. */
    readonly prefix: string;
    /** Public package export, resolved from the host at build time. */
    readonly module: string;
    /** Every grant is required. */
    readonly permissions: readonly string[];
}

interface AdminPageIdentity {
    readonly projectId: string;
    readonly actorId: string;
    readonly grants: readonly string[];
    readonly locale: string;
}
/** The host resolves a fresh session and an allowed operation for each request. */
interface AdminPageService {
    authorize(request: Request, pageId: string, operation: string | null): Promise<(AdminPageIdentity & {
        /** Only the operation approved above, bound to this actor and project. */
        execute?(input: unknown): Promise<unknown>;
    }) | null>;
}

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

type ContentValidationCode = "invalid-record" | "invalid-keys" | "unsafe-id" | "id-mismatch" | "invalid-timestamp" | "invalid-timestamp-order" | "not-json-safe" | "malformed-document" | "future-schema" | "invalid-field" | "duplicate-field-id" | "duplicate-field-key" | "invalid-value";
interface ContentValidationIssue {
    code: ContentValidationCode;
    message: string;
    path?: string;
    foundSchemaVersion?: number;
}

type ContentLoadOutcome<T> = {
    status: "loaded";
    record: T;
} | {
    status: "not-found";
    id: string;
} | {
    status: "invalid";
    issue: ContentValidationIssue;
    raw: unknown;
} | {
    status: "future-schema";
    foundSchemaVersion: number;
    raw: unknown;
};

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

declare const ASSET_TYPES: readonly ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "application/zip", "text/plain", "text/csv", "application/json"];

/** The only Assets document schema understood by this build. */
declare const ASSET_SCHEMA_VERSION: 1;
type AssetSchemaVersion = typeof ASSET_SCHEMA_VERSION;
type AssetType = (typeof ASSET_TYPES)[number];
/** Persisted Assets metadata. Binary bytes are stored by providers separately. */
interface AssetDocument {
    schemaVersion: AssetSchemaVersion;
    id: RecordId;
    fileName: string;
    folderId: string | null;
    note: string;
    state: "active" | "trash";
    currentVersionId: string;
    versions: AssetVersion[];
}
interface AssetVersion {
    /** SHA-256 identifies immutable bytes, independently of the mutable head. */
    id: string;
    mimeType: AssetType;
    byteLength: number;
    checksum: string;
    url: string;
    createdAt: string;
}
/** The canonical record envelope persisted by a Assets provider. */
interface AssetRecord {
    id: RecordId;
    revision: number;
    createdAt: string;
    updatedAt: string;
    document: AssetDocument;
}
interface AssetFolder {
    id: string;
    parentId: string | null;
    name: string;
    state: "active" | "trash";
    revision: number;
    createdAt: string;
    updatedAt: string;
}
/** One atomic global metadata snapshot, separate from SiteProject providers. */
interface AssetSnapshot {
    schemaVersion: AssetSchemaVersion;
    mutationToken: string;
    records: AssetRecord[];
    folders: AssetFolder[];
}
/** Stable provider-qualified identity used by authoring references. */
interface AssetAssetRef {
    providerId: string;
    assetId: string;
}
/** Exact immutable version identity used by release/pin operations. */
interface AssetVersionRef extends AssetAssetRef {
    versionId: string;
}
interface AssetVersionPin extends AssetVersionRef {
    checksum: string;
    byteLength: number;
    mimeType: AssetType;
    url: string;
}
interface AssetPinManifest {
    schemaVersion: 1;
    pins: AssetVersionPin[];
}

type AssetValidationCode = "invalid-record" | "unsafe-id" | "id-mismatch" | "invalid-timestamp" | "invalid-timestamp-order" | "not-json-safe" | "malformed-document" | "future-schema" | "invalid-file-name" | "invalid-mime-type" | "invalid-byte-length" | "invalid-checksum";
interface AssetValidationIssue {
    code: AssetValidationCode;
    message: string;
    path?: string;
    foundSchemaVersion?: number;
}

type AssetBytesMissingReason = "missing" | "checksum-mismatch";
type AssetLoadOutcome<T = AssetRecord> = {
    status: "loaded";
    record: T;
} | {
    status: "not-found";
    id: string;
} | {
    status: "invalid";
    issue: AssetValidationIssue;
    raw: unknown;
} | {
    status: "future-schema";
    foundSchemaVersion: number;
    raw: unknown;
} | {
    status: "bytes-missing";
    record: T;
    reason?: AssetBytesMissingReason;
};

/** The inexpensive representation used by library listings. */
interface AssetSummary {
    id: RecordId;
    fileName: string;
    mimeType: AssetType;
    byteLength: number;
    checksum: string;
    createdAt: string;
    updatedAt: string;
    revision: number;
    folderId: string | null;
    note: string;
    state: "active" | "trash";
    versionId: string;
    url: string;
    authoringUrl: string;
}
type AssetPersistenceOperation = "initialize" | "list" | "get" | "put" | "delete" | "seed" | "snapshot" | "replace" | "metadata" | "folder" | "trash" | "restore" | "pin" | "clear";
type AssetPersistenceErrorCode = "unavailable" | "blocked" | "versionchange" | "unsupported-version" | "validation" | "conflict" | "recovery-required" | "commit-uncertain" | "not-found" | "bytes-missing" | "read-failed" | "write-failed" | "transaction-failed" | "unknown";
/** Provider-neutral persistence failure. */
declare class AssetPersistenceError extends Error {
    readonly operation: AssetPersistenceOperation;
    readonly code: AssetPersistenceErrorCode;
    readonly retryable: boolean;
    readonly name = "AssetPersistenceError";
    constructor(operation: AssetPersistenceOperation, code: AssetPersistenceErrorCode, message: string, retryable: boolean, options?: {
        cause?: unknown;
    });
}
interface AssetMutationPrecondition {
    expectedRevision: number;
    /** Optional provider-wide CAS in addition to mandatory record/folder CAS. */
    expectedMutationToken?: string;
}
interface AssetMetadataPatch {
    fileName?: string;
    folderId?: string | null;
    note?: string;
}
interface AssetFolderPatch {
    name?: string;
    parentId?: string | null;
    index?: number;
}
interface AssetListOptions {
    state?: "active" | "trash" | "all";
    folderId?: string | null;
}
type AssetRecoveryReason = "invalid" | "future-schema";
interface AssetRecoveryOutcome {
    kind: "quarantined";
    reason: AssetRecoveryReason;
    sourcePreserved: true;
    affectedRecordIds: readonly string[];
    foundSchemaVersion?: number;
    message: string;
}
type AssetInitializationOutcome = {
    status: "ready";
    summaries: readonly AssetSummary[];
} | {
    status: "recovery-required";
    summaries: readonly AssetSummary[];
    recovery: AssetRecoveryOutcome;
} | {
    status: "error";
    error: AssetPersistenceError;
};

/** A JSON object — the shape of a node's `props`. */
type JsonObject = {
    [key: string]: JsonValue;
};
/** The only Composition document schema version this build understands. */
declare const COMPOSITION_SCHEMA_VERSION: 2;
type CompositionSchemaVersion = typeof COMPOSITION_SCHEMA_VERSION;
/** A single persisted node in a Composition tree. */
interface CompositionNode {
    /** Stable, unique node id (persisted document key). */
    id: string;
    /** Stable component id — looked up in the manifest. */
    componentId: string;
    /** Component schema version this node was authored against. */
    componentVersion: number;
    /** JSON-safe scalar props. */
    props: JsonObject;
    /** Stable slot id → ordered child nodes. */
    slots: Record<string, CompositionNode[]>;
}
/** The real component slot a Global template exposes to its consumers. */
interface GlobalTemplateOutletTarget {
    /** Id of the component node that owns the exposed slot. Never the virtual root. */
    parentId: string;
    /** Stable manifest slot id on `parentId`. */
    slotId: string;
}
/**
 * The single named projection point a Global template exposes in schema v2.
 * `id` is machine-stable; changing the human label or target never reissues it.
 */
interface GlobalTemplateOutlet {
    id: string;
    label: string;
    target: GlobalTemplateOutletTarget;
}
/** Publish this Composition as a live, one-outlet Global template. */
interface GlobalTemplatePublication {
    kind: "global-template";
    outlet: GlobalTemplateOutlet;
}
/** Publish this Composition as a detached-clone Pattern. */
interface PatternPublication {
    kind: "pattern";
}
/**
 * Reuse role persisted on a Composition. Absence means an ordinary local-only
 * Composition. The union deliberately contains no generic reference node.
 */
type CompositionPublication = GlobalTemplatePublication | PatternPublication;
/**
 * A consumer's stable link to one source outlet. Provider identity is omitted:
 * the containing record's active provider supplies that at resolution time.
 */
interface CompositionBinding {
    sourceRecordId: RecordId;
    outletId: string;
}
/** The full persisted Composition document in the current schema. */
interface CompositionDocument {
    schemaVersion: CompositionSchemaVersion;
    id: string;
    name: string;
    /**
     * The virtual root's children. `root` is an insertion slot only — the array
     * itself is NOT a node and has no id/props/component.
     */
    root: CompositionNode[];
    /** Optional reusable-source role. Mutually exclusive with `binding` semantically. */
    publication?: CompositionPublication;
    /** Optional live source binding. The local `root` remains canonical. */
    binding?: CompositionBinding;
}

/** A persisted composition and its storage metadata. */
interface CompositionRecord {
    id: RecordId;
    createdAt: string;
    updatedAt: string;
    document: CompositionDocument;
}
declare const COMPOSITION_PROVIDER_IDS: {
    readonly files: "files";
};
type CompositionProviderId = (typeof COMPOSITION_PROVIDER_IDS)[keyof typeof COMPOSITION_PROVIDER_IDS];
/** A provider-qualified identity. Record ids are unique only inside a provider. */
interface CompositionRecordRef {
    providerId: CompositionProviderId;
    recordId: RecordId;
}

type LinkedJsxModuleKind = "standalone" | "global-template" | "linked-consumer";

interface ContentModelRef {
    providerId: string;
    recordId: string;
}

declare const MAPPING_SCHEMA_VERSION: 2;
type MappingMode = {
    kind: "single";
} | {
    kind: "collection";
    query: MappingCollectionQuery;
};
/** `refers-to-enclosing` takes no value: the reference has to name the Entry the list stands in. */
type MappingCollectionConditionOperator = "equals" | "not-equals" | "contains" | "exists" | "refers-to-enclosing";
interface MappingCollectionCondition {
    fieldId: RecordId;
    operator: MappingCollectionConditionOperator;
    value?: JsonValue;
}
interface MappingCollectionSort {
    fieldId: RecordId;
    direction: "asc" | "desc";
}
interface MappingCollectionPin {
    providerId: string;
    modelId: RecordId;
    recordId: RecordId;
}
interface MappingCollectionQuery {
    /** Omit the nearest enclosing Entry of the queried type before taking the limit. */
    excludeEnclosing?: true;
    /** Follow the named field of the nearest enclosing Entry of this qualified type. */
    fromEnclosing?: {
        providerId: string;
        modelId: RecordId;
        fieldId: RecordId;
    };
    publication: "published-only" | "include-drafts";
    conditions: MappingCollectionCondition[];
    sort: MappingCollectionSort[];
    pins: MappingCollectionPin[];
    limit: number;
}
interface MappingTarget {
    nodeId: string;
    prop: string;
}
type MappingSourceProjection = {
    kind: "value";
} | {
    kind: "join-text";
} | {
    kind: "reference-slugs";
    fieldId: RecordId;
} | {
    kind: "object-field";
    fieldIds: readonly RecordId[];
} | {
    kind: "asset-url";
} | {
    kind: "asset-download";
} | {
    kind: "asset-text";
    field: "alt" | "caption" | "label" | "title" | "description";
} | {
    kind: "reference-field";
    fieldId: RecordId;
    image?: "url" | "alt";
} | {
    kind: "reference-id";
} | {
    kind: "route-link";
};
type MappingTransform = 
/** Preserve the scalar value exactly when the source and target domains agree. */
{
    kind: "identity";
}
/** Format a canonical Content date string as a medium, UTC-stable display date. */
 | {
    kind: "date-medium";
}
/** Keep 160 Unicode code points from longer Content, then append an ellipsis. */
 | {
    kind: "truncate-160";
}
/** Add a configured label/decorator before string-producing Content. */
 | {
    kind: "prefix";
    prefix: string;
};
interface MappingFieldBinding {
    source?: never;
    id: RecordId;
    sourceFieldId: RecordId;
    projection: MappingSourceProjection;
    target: MappingTarget;
    transform: MappingTransform;
}
interface MappingEntryIdentityBinding {
    id: RecordId;
    source: {
        kind: "entry-id";
    };
    sourceFieldId?: never;
    projection?: never;
    target: MappingTarget;
    transform: {
        kind: "identity";
    };
}
type MappingBinding = MappingFieldBinding | MappingEntryIdentityBinding;
interface MappingDocument {
    schemaVersion: typeof MAPPING_SCHEMA_VERSION;
    id: RecordId;
    name: string;
    contentModel: ContentModelRef;
    composition: CompositionRecordRef;
    mode: MappingMode;
    bindings: MappingBinding[];
}
interface MappingRecord {
    id: RecordId;
    createdAt: string;
    updatedAt: string;
    document: MappingDocument;
}

/** The only Sitemap document schema version understood by this build. */
declare const SITEMAP_SCHEMA_VERSION: 3;
type SitemapSchemaVersion = typeof SITEMAP_SCHEMA_VERSION;
/** A stable reference to a saved Composer composition. */
interface CompositionRef {
    providerId: string;
    recordId: RecordId;
}
/** A stable reference to a saved Mapping. */
interface MappingRef {
    providerId: string;
    recordId: RecordId;
}
type MappingRoute = {
    kind: "single";
} | {
    kind: "selected-entry";
    entry: SitemapEntryRef;
} | {
    kind: "entry-field";
    fieldId: RecordId;
    titleFieldId?: RecordId;
};
interface SitemapEntryRef {
    providerId: string;
    modelId: string;
    recordId: RecordId;
}
interface SitemapAncestorSelection {
    nodeId: string;
    entry: SitemapEntryRef;
}
type SitemapNavigationDestination = {
    kind: "route";
    nodeId: string;
    entry?: SitemapEntryRef;
    ancestors?: SitemapAncestorSelection[];
} | {
    kind: "external";
    url: string;
};
interface SitemapNavigationItem {
    id: string;
    label: string;
    visible: boolean;
    destination: SitemapNavigationDestination;
}
interface SitemapNavigation {
    primary: SitemapNavigationItem[];
    footer: SitemapNavigationItem[];
}
/** Every authored page has one explicit, persisted source. */
type SitemapPageSource = {
    kind: "unassigned";
} | {
    kind: "composition";
    ref: CompositionRef;
} | {
    kind: "mapping";
    ref: MappingRef;
    route: MappingRoute;
};
/** One authored page in the sitemap tree. Mapping Entries are never persisted here. */
interface SitemapNode {
    id: string;
    title: string;
    slug?: string;
    source: SitemapPageSource;
    notes?: string;
    children: SitemapNode[];
}
/** The complete persisted Sitemap document. */
interface SitemapDocument {
    schemaVersion: SitemapSchemaVersion;
    id: string;
    name: string;
    navigation: SitemapNavigation;
    /** Virtual insertion slot. The array itself is never a page node. */
    root: SitemapNode[];
}

/** A persisted sitemap and its storage metadata. */
interface SitemapRecord {
    id: RecordId;
    createdAt: string;
    updatedAt: string;
    document: SitemapDocument;
}

/**
 * Stable SiteProject provider ids and their current browser-provider ids.
 *
 * Authoring persists to the host project's files, so every domain names its
 * filesystem provider. Keeping the mapping explicit prevents adapters from
 * accepting arbitrary provider strings and leaves the portable contract
 * independent of browser provider construction; the two identities happen to
 * match again today.
 */
declare const SITE_PROJECT_PROVIDER_REGISTRY: Readonly<{
    readonly compositions: Readonly<{
        files: Readonly<{
            logicalId: "files";
            browserProviderId: "files";
        }>;
    }>;
    readonly content: Readonly<{
        "content-filesystem": Readonly<{
            logicalId: "content-filesystem";
            browserProviderId: "content-filesystem";
        }>;
    }>;
    readonly mappings: Readonly<{
        "mapping-filesystem": Readonly<{
            logicalId: "mapping-filesystem";
            browserProviderId: "mapping-filesystem";
        }>;
    }>;
    readonly sitemaps: Readonly<{
        "sitemap-filesystem": Readonly<{
            logicalId: "sitemap-filesystem";
            browserProviderId: "sitemap-filesystem";
        }>;
    }>;
}>;
type SiteProjectDomain = keyof typeof SITE_PROJECT_PROVIDER_REGISTRY;
type SiteProjectProviderId<TDomain extends SiteProjectDomain> = keyof (typeof SITE_PROJECT_PROVIDER_REGISTRY)[TDomain] & string;

declare const SITE_PROJECT_SCHEMA_VERSION: 2;
interface SiteProjectCollectionAttachment {
    id: RecordId;
    /** Deterministic authored ordering across distinct target slots. */
    order: number;
    composition: SiteProjectRecordRef<SiteProjectProviderId<"compositions">>;
    target: {
        nodeId: string;
        slotId: string;
    };
    mapping: SiteProjectRecordRef<SiteProjectProviderId<"mappings">>;
}
interface SiteProjectComponentPackRequirement {
    contractVersion: ComponentPackManifest["contractVersion"];
    packId: string;
    packVersion: string;
}
interface SiteProjectRecordRef<TProviderId extends string = string> {
    providerId: TProviderId;
    recordId: RecordId;
}
interface SiteProjectCompositionProvider {
    id: SiteProjectProviderId<"compositions">;
    records: CompositionRecord[];
}
interface SiteProjectContentProvider {
    id: SiteProjectProviderId<"content">;
    models: ContentModelRecord[];
    entries: ContentEntryRecord[];
}
interface SiteProjectMappingProvider {
    id: SiteProjectProviderId<"mappings">;
    records: MappingRecord[];
}
interface SiteProjectSitemapProvider {
    id: SiteProjectProviderId<"sitemaps">;
    records: SitemapRecord[];
}
interface SiteProjectProviders {
    compositions: SiteProjectCompositionProvider[];
    content: SiteProjectContentProvider[];
    mappings: SiteProjectMappingProvider[];
    sitemaps: SiteProjectSitemapProvider[];
}
/** The portable, JSON-safe whole-site aggregate. */
interface SiteProject {
    schemaVersion: typeof SITE_PROJECT_SCHEMA_VERSION;
    id: RecordId;
    name: string;
    componentPack: SiteProjectComponentPackRequirement;
    providers: SiteProjectProviders;
    activeSitemap: SiteProjectRecordRef<SiteProjectProviderId<"sitemaps">>;
    collectionAttachments: SiteProjectCollectionAttachment[];
}

interface ContentModelSummary {
    id: RecordId;
    name: string;
    kind: "collection" | "single";
    fieldCount: number;
    createdAt: string;
    updatedAt: string;
}
interface ContentPageOptions {
    limit?: number;
    cursor?: string;
}
interface ContentEntryPage {
    entries: readonly ContentEntryRecord[];
    nextCursor?: string;
}
interface ContentEntrySnapshot {
    model: ContentModelRecord;
    count: number;
    entries: readonly ContentEntryRecord[];
    diagnostics: readonly ContentCompletenessDiagnostic[];
}
declare const CONTENT_PERSISTENCE_OPERATIONS: readonly ["read-all", "transact", "reconcile-publication", "initialize", "list-models", "get-model", "put-model", "delete-model", "count-entries", "get-entry", "page-entries", "scan-entries", "put-entry", "delete-entry", "remove-field", "seed", "clear", "edit-entry", "list-revisions", "read-revision"];
type ContentPersistenceOperation = (typeof CONTENT_PERSISTENCE_OPERATIONS)[number];
declare const CONTENT_PERSISTENCE_ERROR_CODES: readonly ["conflict", "reference-in-use", "dependency-in-use", "unsupported-transaction", "unavailable", "blocked", "versionchange", "unsupported-version", "validation", "not-found", "immutable-kind", "field-in-use", "field-removal-required", "single-cardinality", "read-failed", "write-failed", "transaction-failed", "invalid-cursor", "commit-uncertain", "unknown", "operation-key-reuse"];
type ContentPersistenceErrorCode = (typeof CONTENT_PERSISTENCE_ERROR_CODES)[number];
/** One value the site's own rules refuse. */
interface ContentValueIssue {
    readonly entry: {
        readonly modelId: string;
        readonly recordId: string;
    };
    readonly fieldId: string;
    readonly message: string;
}
declare class ContentPersistenceError extends Error {
    readonly operation: ContentPersistenceOperation;
    readonly code: ContentPersistenceErrorCode;
    readonly retryable: boolean;
    readonly name = "ContentPersistenceError";
    /** What the site's own rules refused, value by value; empty for every other failure. */
    readonly issues: readonly ContentValueIssue[];
    constructor(operation: ContentPersistenceOperation, code: ContentPersistenceErrorCode, message: string, retryable: boolean, { issues, ...options }?: {
        cause?: unknown;
        issues?: readonly ContentValueIssue[];
    });
    /**
     * Structured context the shared file-provider transport forwards verbatim.
     * `retryable` is not derivable from the code alone, so it has to cross the
     * wire rather than be re-guessed browser-side.
     */
    get details(): {
        retryable: boolean;
    };
}
interface ContentSeed {
    models: readonly ContentModelRecord[];
    entries: readonly ContentEntryRecord[];
}
interface ContentStore {
    readonly provider: {
        readonly id: string;
        readonly label: string;
    };
    readonly transactionScope: "provider" | "unsupported";
    readAll(): Promise<ContentSnapshot>;
    /** The token `readAll` would answer with, without the records. */
    mutationToken(): Promise<number>;
    transact(mutation: ContentMutation): Promise<ContentSnapshot>;
    reconcilePublication(reconciliations: readonly ContentPublicationReconciliation[], activationGeneration: number, signal?: AbortSignal): Promise<ContentSnapshot & {
        activationGeneration: number;
    }>;
    listModels(): Promise<readonly ContentModelSummary[]>;
    getModel(id: string): Promise<ContentLoadOutcome<ContentModelRecord>>;
    putModel(record: ContentModelRecord): Promise<void>;
    deleteModel(id: string): Promise<boolean>;
    countEntries(modelId: string): Promise<number>;
    getEntry(id: string): Promise<ContentLoadOutcome<ContentEntryRecord>>;
    pageEntries(modelId: string, options?: ContentPageOptions): Promise<ContentEntryPage>;
    scanEntries(modelId: string): Promise<ContentEntrySnapshot>;
    putEntry(record: ContentEntryRecord): Promise<void>;
    deleteEntry(id: string): Promise<boolean>;
    removeField(modelId: string, fieldId: string): Promise<void>;
    seed(seed: ContentSeed): Promise<void>;
    clear(): Promise<void>;
}
/** Who wrote a revision. Supplied by trusted server code, never by a request body. */
interface ContentProvenance {
    actor: {
        id: string;
    } | null;
    source: string;
}
type ContentRevisionOperationKind = "initial" | "save" | "remove-field" | "set-fields" | "restore-revision";
/**
 * One immutable working revision of one Entry, committed with the Entry change
 * that produced it. History is never pruned by an ordinary mutation.
 */
interface ContentRevisionRecord {
    id: string;
    entry: ContentEntryRef;
    /** 1-based and contiguous per Entry; the newest revision has the highest sequence. */
    sequence: number;
    parentId: string | null;
    values: Record<RecordId, JsonValue>;
    createdAt: string;
    actor: {
        id: string;
    } | null;
    source: string;
    operation: {
        kind: ContentRevisionOperationKind;
        key: string | null;
    };
    restoredFrom?: string;
}
/** The durable answer to one keyed edit; a retry with the same key and request returns it unchanged. */
interface ContentEditReceipt {
    actorId: string | null;
    operationKey: string;
    fingerprint: string;
    entry: ContentEntryRef;
    /** The revision the edit appended, or the unchanged head when the values already matched. */
    revisionId: string | null;
    mutationToken: number;
}
interface ContentEntryEdit {
    entry: ContentEntryRef;
    expectedMutationToken: number;
    operation: {
        kind: "set-fields" | "restore-revision";
        key: string;
    };
    provenance: ContentProvenance;
    /** Digest of the complete request, so a reused key with a different request is refused. */
    fingerprint: string;
    restoredFrom?: string;
    /** Runs under the store lock against the current values; throwing refuses the edit without writing. */
    values(current: ContentEntryRecord, model: ContentModelRecord): Record<RecordId, JsonValue>;
}
interface ContentEntryEditResult {
    receipt: ContentEditReceipt;
    replayed: boolean;
    snapshot: ContentSnapshot;
}
interface ContentSnapshot extends ContentSeed {
    providerId: string;
    mutationToken: number;
}
type ContentMutationOperation = {
    kind: "put-model";
    record: ContentModelRecord;
} | {
    kind: "put-entry";
    record: ContentEntryRecord;
} | {
    kind: "delete-entry";
    id: string;
} | {
    kind: "unpublish-entry";
    id: string;
} | {
    kind: "publish-entry";
    id: string;
} | {
    kind: "delete-model";
    id: string;
} | {
    kind: "remove-field";
    modelId: string;
    fieldId: string;
};
interface ContentMutation {
    expectedMutationToken: number;
    operations: readonly ContentMutationOperation[];
}
interface ContentPublicationReconciliation {
    ref: ContentEntryRef;
    expectedGeneration: number;
    expectedDigest: string;
    lifecycle: ContentEntryRecord["lifecycle"];
}
type ContentRecoveryReason = "invalid" | "future-schema";
interface ContentRecoveryOutcome {
    kind: "quarantined";
    reason: ContentRecoveryReason;
    sourcePreserved: true;
    affectedRecordIds: readonly string[];
    foundSchemaVersion?: number;
    message: string;
}
type ContentInitializationOutcome = 
/** `snapshot`: everything the store holds, from one that reads it to open and takes no seed. */
{
    status: "ready";
    models: readonly ContentModelSummary[];
    snapshot?: ContentSnapshot;
} | {
    status: "recovery-required";
    models: readonly ContentModelSummary[];
    recovery: ContentRecoveryOutcome;
} | {
    status: "error";
    error: ContentPersistenceError;
};

interface SitemapRouteAncestor {
    nodeId: string;
    pathname: string;
    displayTitle: string;
    selectedEntry?: SitemapEntryRef;
}

interface SiteCompiledModule {
    recordId: string;
    moduleSpecifier: string;
    kind: LinkedJsxModuleKind;
    code: string;
}
interface SiteCompiledRouteSource {
    kind: "composition" | "mapping";
    ref: SiteProjectRecordRef;
}
interface SiteCompiledRouteComposition {
    /** Stable provider-qualified identity of the canonical local Composition. */
    local: SiteProjectRecordRef;
    /** Deterministic route-variant identity used only for source planning. */
    routeRecordId: string;
    /** Evaluated local document. Its canonical source id is deliberately retained. */
    document: CompositionDocument;
    linkedSource?: {
        ref: SiteProjectRecordRef;
        outlet: {
            id: string;
            label: string;
            target: {
                parentId: string;
                slotId: string;
            };
        };
        document: CompositionDocument;
    };
}
interface SiteCompiledRoute {
    materializationSources?: readonly {
        renderedNodeId: string;
        providerId: string;
        recordId: string;
        nodeId: string;
        attachmentId: string;
        entries: readonly {
            providerId: string;
            modelId: string;
            recordId: string;
        }[];
    }[];
    pathname: string;
    /** Plain per-route title resolved during compilation; delivery never infers it from rendered content. */
    displayTitle: string;
    sitemapNode: {
        id: string;
        path: string;
    };
    source: SiteCompiledRouteSource;
    selectedEntry?: SitemapEntryRef;
    ancestors: readonly SitemapRouteAncestor[];
    composition: SiteCompiledRouteComposition;
    modules: readonly SiteCompiledModule[];
}

/** One rendered component of a compiled route, traced back to the record that owns it. */
interface RenderedTarget {
    renderedNodeId: string;
    providerId: string;
    recordId: string;
    nodeId: string;
    componentId: string;
    parentRenderedNodeId: string | null;
    slotId: string | null;
    /** Local page placeholder that owns this materialized root's arrangement. */
    placement?: {
        providerId: string;
        recordId: string;
        nodeId: string;
        parentNodeId: string | null;
        slotId: string | null;
    };
    props: JsonObject$1;
    entries: readonly ContentEntryRef[];
}

/** What the app sends for one page: the route and the Entries that differ from the saved ones. */
interface HostedPageRequest {
    pathname: string;
    /** Entries as the page should read them, including any that were never saved. */
    entries: readonly {
        providerId: string;
        record: ContentEntryRecord;
    }[];
    /** Saved Entries the page should do without. */
    without: readonly ContentEntryRef[];
}
interface HostedPageIdentity {
    workspaceId: string;
    revision: string;
    pathname: string;
    packId: string;
    packVersion: string;
    rendererId: string;
    rendererVersion: string;
    rendererDigest: string;
}
/** The host's document renderer (the module a host document names), as the local editor calls it. */
interface HostedPageRenderer {
    renderDocument(input: {
        purpose?: "preview" | "visitor";
        assetPins?: readonly AssetVersionPin[];
        route: SiteCompiledRoute;
        project?: SiteProject;
        identity: HostedPageIdentity;
        targets: readonly RenderedTarget[];
    }): string | Promise<string>;
}
interface HostedSitePagesOptions {
    /** The site's structure: the project the editor was built with. Its Content is replaced by the workspace's. */
    project: SiteProject;
    manifest: ComponentPackManifest;
    renderer: HostedPageRenderer;
    /** Names the renderer and pack in each page's identity; `workspaceId` is the server's `providers.workspaceId`. */
    identity: Omit<HostedPageIdentity, "revision" | "pathname">;
    /** The host document's `capabilities.preview === "overlay"`: the renderer can draw Entries that are not saved. */
    overlay?: boolean;
}
type HostedSitePages = (input: HostedPageRequest & {
    read(domain: string): Promise<readonly RecordEnvelope[]>;
}) => Promise<string | null>;
/** Checks the request body of `POST <basePath>/pages`. */
declare function hostedPageRequest(value: unknown): HostedPageRequest;
/**
 * The `pages` option of `createHostedAuthoringServer`: compiles the project with the workspace's Content (and the
 * unsaved changes) and draws the requested route with the host's renderer. A path the site has no page for is null.
 * Uploaded files are not pinned: a page names them by their reference, which `serveAsset` answers.
 */
declare function createHostedSitePages(options: HostedSitePagesOptions): HostedSitePages;

/** Trusted host code. Field-local validation only; never mutates or normalizes values. */
interface ContentFieldValidationInput {
    providerId: string;
    model: ContentModelRecord;
    entry: ContentEntryRecord;
    field: ContentFieldDefinition;
    value: JsonValue | undefined;
    previousValue: JsonValue | undefined;
    purpose: "write" | "publish";
}
interface ContentPolicyIssue {
    code: string;
    message: string;
}
interface ContentValidationModule {
    validateContentField(input: ContentFieldValidationInput): readonly ContentPolicyIssue[];
}
interface ContentValidationPolicy extends ContentValidationModule {
    /** Attested module graph identity, persisted with proposed changes. */
    identity?: string;
    /** The loader refuses reuse after the attested source graph changes. */
    assertCurrent?(): Promise<void>;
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

interface ContentInitializationFailure {
    id: string;
    status: "invalid" | "future-schema";
    version?: number;
}
interface ContentInitializationScan {
    models: readonly ContentModelSummary[];
    failures: readonly ContentInitializationFailure[];
}
declare class TransactionalContentStore implements ContentStore {
    private readonly records;
    private readonly now;
    private readonly revisionProvenance;
    private readonly validationPolicy?;
    readonly provider: {
        readonly id: "content-filesystem";
        readonly label: "Project files";
    };
    readonly transactionScope: "provider";
    /** Content's token at the record store's own token, which every commit replaces. */
    private lastRead;
    protected constructor(records: RecordTransactionStorage, now: () => string, revisionProvenance: ContentProvenance, validationPolicy?: ContentValidationPolicy | undefined);
    static fromRecords(records: RecordTransactionStorage, now?: () => string, revisionProvenance?: ContentProvenance, validationPolicy?: ContentValidationPolicy): Promise<TransactionalContentStore>;
    contentValidationIdentity(): Promise<string | undefined>;
    /** Read-only preflight shared by human and AI editors. Commit repeats it inside the writer. */
    validateEntryValues(entry: ContentEntryRecord, model: ContentModelRecord, previous?: ContentEntryRecord, purpose?: "write" | "publish"): Promise<{
        fieldId: string;
        code: string;
        message: string;
    }[]>;
    /** What the site's rules say about values nobody saved yet; null without rules. It decides nothing, so the rules' source is not attested here. */
    checkEntryValues(entry: ContentEntryRecord, model: ContentModelRecord, previous: ContentEntryRecord): Promise<{
        fieldId: string;
        code: string;
        message: string;
    }[] | null>;
    get root(): string;
    /**
     * Stamp the layout marker on a brand-new store, and refuse an existing one
     * whose marker does not match. Refusing at open is the point: a mismatched
     * store is never partially read, and never quietly re-shaped.
     */
    private open;
    private decode;
    /** Every record must load; a snapshot is all-or-nothing. */
    private strict;
    private read;
    private model;
    private validateSnapshot;
    private assertLocalSchema;
    /**
     * Run one whole mutation.
     *
     * `plan` sees the complete validated before-state and returns the complete
     * after-state. Both halves are validated inside the same commit, so a
     * mutation that would leave an invalid graph — in either direction — writes
     * nothing at all.
     */
    private mutate;
    /** A nested field kind cannot change while a stored entry supplies a value at that path. */
    private assertStoredKindsSurvive;
    /**
     * Identity and creation time are immutable, publication is reserved to
     * activation reconciliation and an explicit `publish-entry`, and every entry
     * that actually changed carries the new mutation token as its generation.
     */
    private stampGenerations;
    /**
     * The revisions one commit appends: an `initial` revision of the prior values
     * when a changed Entry has no history yet, then one revision per Entry whose
     * values changed. Seeding and publication reconciliation never change values
     * through an edit, so they append nothing.
     */
    private revisionsFor;
    readAll(): Promise<ContentSnapshot>;
    /** The current token. Reads the records only when they changed since this store's last read. */
    mutationToken(): Promise<number>;
    listModels(): Promise<readonly ContentModelSummary[]>;
    getModel(id: string): Promise<ContentLoadOutcome<ContentModelRecord>>;
    countEntries(modelId: string): Promise<number>;
    getEntry(id: string): Promise<ContentLoadOutcome<ContentEntryRecord>>;
    pageEntries(modelId: string, options?: ContentPageOptions): Promise<ContentEntryPage>;
    scanEntries(modelId: string): Promise<ContentEntrySnapshot>;
    scanForInitialization(operation?: "initialize" | "list-models"): Promise<ContentInitializationScan>;
    putModel(record: ContentModelRecord): Promise<void>;
    deleteModel(id: string): Promise<boolean>;
    putEntry(record: ContentEntryRecord): Promise<void>;
    deleteEntry(id: string): Promise<boolean>;
    removeField(modelId: string, fieldId: string): Promise<void>;
    seed(seed: ContentSeed): Promise<void>;
    clear(): Promise<void>;
    /** Discards records the scan refused to read, so it never validates them. */
    forceClear(): Promise<void>;
    transact(mutation: ContentMutation): Promise<ContentSnapshot>;
    /**
     * Validate the whole mutation envelope before any state is read, so a
     * malformed batch is rejected without ever reaching the record store — the
     * filesystem analogue of "rejects malformed operations before writes".
     */
    private assertMutationShape;
    /** The activation fence last applied by publication reconciliation. */
    activationFence(): Promise<number>;
    /** One Entry's revisions, newest first, below `beforeSequence` when given. */
    listRevisions(entryId: string, page: {
        beforeSequence?: number;
        limit: number;
    }): Promise<ContentRevisionRecord[]>;
    /** Entries of one model that were removed, each as its newest revision: the values it was removed with. */
    listRemovedEntries(modelId: string): Promise<ContentRevisionRecord[]>;
    readRevision(revisionId: string): Promise<ContentRevisionRecord | null>;
    readReceipt(actorId: string | null, operationKey: string): Promise<ContentEditReceipt | null>;
    /**
     * One keyed edit of one Entry's values: the Entry change, its revision and
     * its receipt commit together or not at all. A repeated key with the same
     * request returns the stored receipt before any precondition is checked, so a
     * retry after a lost acknowledgement never appends a second revision.
     */
    editEntry(edit: ContentEntryEdit): Promise<ContentEntryEditResult>;
    /**
     * Apply an activation's publication decisions behind a monotonic fence.
     *
     * The fence is stored with the records it guards, so a late callback from an
     * older activation — including one carrying no reconciliations at all — is
     * write-free rather than merely idempotent, and can never overwrite a newer
     * reconciled lifecycle.
     */
    reconcilePublication(reconciliations: readonly ContentPublicationReconciliation[], activationGeneration: number, signal?: AbortSignal): Promise<ContentSnapshot & {
        activationGeneration: number;
    }>;
    initialize(): Promise<ContentInitializationOutcome>;
    startFresh(): Promise<ContentInitializationOutcome>;
    private clock;
}

/** What the code defines, in the workspace's own naming (`WORKSPACE_CONTENT_PROVIDER_ID` in references). */
interface HostedWorkspaceStructure {
    models: readonly ContentModelRecord[];
    /** Entries the project names (a single page's copy, an Entry a rule points at), with their starting values. */
    entries: readonly ContentEntryRecord[];
}
interface StructureOutcome {
    models: string[];
    removedFields: string[];
    entries: string[];
}
/** Applies `structure` to the workspace's Content, or does nothing when it already matches. One retry on a conflict. */
declare function applyWorkspaceStructure(content: TransactionalContentStore, structure: HostedWorkspaceStructure): Promise<StructureOutcome>;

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
    readonly code: "conflict" | "incompatible" | "invalid" | "not-found" | "failed" | "unsupported-capability";
    constructor(code: "conflict" | "incompatible" | "invalid" | "not-found" | "failed" | "unsupported-capability", message: string, options?: {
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
    /** Verify the exact schema and heads without running any initialization or seed logic. */
    verifyExisting?(): Promise<void>;
    /** Server-only. A private receipt is never accepted in a public domain commit body. */
    commitReviewed?(change: AuthoringCommit, receipt: {
        id: string;
        digest: string;
    }, recheck: () => Promise<void>): Promise<AuthoringHead>;
    reviewedDigest?(id: string): Promise<string | null>;
    readonly domains: readonly string[];
    /** Creates the tables and writes `seed()` once, in one batch. A workspace that exists is never reseeded. */
    initialize(seed: () => Promise<AuthoringSeed> | AuthoringSeed): Promise<"created" | "existing">;
    head(domain: string): Promise<AuthoringHead>;
    snapshot(domain: string): Promise<RecordTransactionSnapshot>;
    /** One record on its own, for a question that does not need the others. */
    record(domain: string, id: string): Promise<RecordEnvelope | undefined>;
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
    /**
     * What the Content store holds, for the editor's published comparison; null before the first publish. Entries taken
     * offline belong to it as drafts: one that is missing counts as new and goes out with the next publish. `release`
     * names this state and changes with every publish: an open editor gets the Entries again only under another name.
     */
    readPublished?(): Promise<Omit<NativePublishedContent, "fence"> | null>;
    /**
     * The site's code-owned structure (its pages, Mapping and Sitemap), so that unpublishing or trashing an Entry is
     * refused while any of them names it, as in local authoring. Without it only references between Entries are checked.
     */
    sourceProject?(): SiteProject | Promise<SiteProject>;
    /** Most Entries a collection may hold, per model id, so a restore from trash cannot exceed it. */
    createLimits?(): Readonly<Record<string, number>> | Promise<Readonly<Record<string, number>>>;
    /**
     * The site's own value rules: the function its `contentValidation` module exports. Every save is checked with it, as
     * in local authoring, and the editor shows its messages under the fields while someone types.
     */
    validateContentField?: ContentValidationModule["validateContentField"];
    maxBodyBytes?: number;
}

/** Wire names: identical to the dev server's, so the app's file-provider asset store talks to either. */
declare const HOSTED_ASSET_HEADERS: Readonly<{
    capability: "x-zudo-composer-capability";
    operation: "x-zudo-composer-asset-operation";
    fileName: "x-zudo-composer-asset-file-name";
    recordId: "x-zudo-composer-asset-record-id";
    metadata: "x-zudo-composer-asset-metadata";
}>;

/** Upload bytes (Cloudflare R2's binding shape). */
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
declare const hostedAssetObjectKey: (checksum: string) => string;
interface HostedAssetStoreOptions {
    store: HostedAuthoringStore;
    bucket: R2BucketLike;
    /** Default: the local files store's ids (a hint plus a random UUID). */
    createId?(hint: string): string;
    now?(): string;
}
declare class HostedAssetStore {
    private readonly options;
    readonly provider: {
        readonly id: "asset-files";
        readonly label: "Project files";
    };
    private readonly createId;
    private readonly now;
    constructor(options: HostedAssetStoreOptions);
    snapshot(): Promise<AssetSnapshot>;
    initialize(): Promise<AssetInitializationOutcome>;
    list(options?: AssetListOptions): Promise<readonly AssetSummary[]>;
    get(id: string): Promise<AssetLoadOutcome>;
    upload(input: {
        fileName: string;
        declaredMimeType: string;
        bytes: Uint8Array;
        folderId?: string | null;
        note?: string;
        expectedMutationToken?: string;
    }): Promise<AssetRecord>;
    replace(id: string, bytes: Uint8Array, declaredMimeType: string, precondition: AssetMutationPrecondition): Promise<AssetRecord>;
    updateMetadata(id: string, patch: AssetMetadataPatch, precondition: AssetMutationPrecondition): Promise<AssetRecord>;
    trash(id: string, precondition: AssetMutationPrecondition): Promise<AssetRecord>;
    restore(id: string, precondition: AssetMutationPrecondition): Promise<AssetRecord>;
    createFolder(input: {
        name: string;
        parentId: string | null;
        index?: number;
    }, expectedMutationToken: string): Promise<AssetFolder>;
    updateFolder(id: string, patch: AssetFolderPatch, precondition: AssetMutationPrecondition): Promise<AssetFolder>;
    trashFolder(id: string, precondition: AssetMutationPrecondition): Promise<AssetFolder>;
    restoreFolder(id: string, precondition: AssetMutationPrecondition): Promise<AssetFolder>;
    resolveVersion(ref: AssetVersionRef): Promise<AssetVersionPin>;
    pinManifest(refs: readonly AssetVersionRef[]): Promise<AssetPinManifest>;
    /** The bytes behind an `/uploaded-assets/…` address: an exact version URL, or an Entry's `asset-<id>` reference. */
    serve(pathname: string): Promise<Response | null>;
    private stage;
    /** `edit` checks the revision of what it changes, so a write to anything else in between only asks for another look. An explicit expected token that no longer matches is a conflict, never retried. */
    private mutate;
    private editRecord;
    private editFolder;
    private placeFolder;
    private assertPrecondition;
    private requireRecord;
    private resolve;
    private timestamp;
    private bump;
    private mintId;
}
/** Which grant an asset operation needs; anything unknown is checked as a write and then refused. */
declare function hostedAssetAction(operation: string | null): "read" | "write";
/**
 * One asset protocol request (`POST`), already signed in. Deleting is trashing, and clearing is refused: the library
 * has no permanent purge.
 */
declare function handleHostedAssetRequest(assets: HostedAssetStore, request: Request, maxBodyBytes?: number): Promise<Response>;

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

type McpRecovery = "correct_input" | "reread" | "reauthorize" | "stop";
type McpToolEnvelope = {
    ok: true;
    data: unknown;
} | {
    ok: false;
    error: {
        code: string;
        recovery: McpRecovery;
        message: string;
    };
};
interface McpToolDescriptor {
    name: string;
    description?: string;
    inputSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    annotations?: {
        readOnlyHint: boolean;
        destructiveHint: boolean;
        idempotentHint: boolean;
        openWorldHint: boolean;
    };
    securitySchemes?: readonly {
        type: "oauth2";
        scopes: readonly string[];
    }[];
}
/** One grant's tools. `list()` answers null when the grant is no longer usable. */
interface McpToolSession {
    list(): Promise<{
        tools: McpToolDescriptor[];
    } | null>;
    call(name: string, args: unknown): Promise<McpToolEnvelope>;
    close?(): void;
}

declare const detail: z.ZodObject<{
    providerId: z.ZodString;
    assetId: z.ZodString;
    versionId: z.ZodString;
    size: z.ZodInt;
    mime: z.ZodEnum<{
        "image/png": "image/png";
        "image/jpeg": "image/jpeg";
        "image/gif": "image/gif";
        "image/webp": "image/webp";
    }>;
    folderId: z.ZodString;
}, z.core.$strict>;
interface AuthoringAssets {
    list(source: string): Promise<readonly z.infer<typeof detail>[]>;
    /** Return the decoded format only for a single complete image within the supplied pixel budget. */
    decode?(bytes: Uint8Array, maxPixels: number): Promise<string>;
    maxBytes: number;
    /** Create-only private vault. Enforce expiration at access and remove abandoned bytes. */
    stage?(input: {
        id: string;
        binding: string;
        folderId: string;
        bytes: Uint8Array;
        mime: string;
        expires: number;
    }): Promise<void>;
}
interface OperationAudit {
    list(target: Readonly<AuthoringTarget>): Promise<readonly {
        operationId: string;
        kind: "content" | "publish";
        affected: number;
        digest: string;
        recorded: number;
        state: "applying" | "succeeded" | "unknown" | "reconciliation-needed" | "failed";
    }[]>;
}

type ReviewState = "pending" | "approved" | "rejected" | "ready" | "applying" | "succeeded" | "failed" | "unknown" | "reconciliation-needed";
interface ReviewPlan {
    id: string;
    target: AuthoringTarget;
    binding: string;
    actor: string;
    grantId: string;
    clientId: string;
    policy: string;
    scopes: readonly AuthoringScope[];
    kind: "content" | "publish";
    source: string;
    destination: string;
    digest: string;
    expires: number;
    counts: Record<string, number>;
    diff: unknown[];
    candidate: unknown;
    state: ReviewState;
    reviewer?: string;
    key?: string;
    outcome?: string;
    audit?: {
        recorded: number;
        actor: string;
        reviewer: string | null;
        scopes: readonly AuthoringScope[];
        digest: string;
        source: string;
        affected: number;
        state: ReviewState;
        outcome: string | null;
    };
}
interface LedgerRow {
    version: string;
    value: unknown;
}
interface AuthoringLedger {
    read(id: string): Promise<LedgerRow | null>;
    /** Create only when version is null. A claim reserves the key and changes state in the same compare-and-swap. */
    write(id: string, version: string | null, value: unknown, expires: number, claim?: string): Promise<boolean>;
}
/** Operator provisioned on a separate private database. Never executed by opening a ledger. */
declare const AUTHORING_LEDGER_SCHEMA = "CREATE TABLE composer_mcp_v1 (id TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), expires INTEGER NOT NULL, claim TEXT UNIQUE)";
declare function createD1AuthoringLedger(db: D1DatabaseLike): AuthoringLedger & OperationAudit;

interface AuthoringPublisher extends HostedAuthoringPublishOptions {
    destination: string;
    providerId: string;
    /** Idempotent by publisher digest. */
    record(event: {
        actorId: string;
        digest: string;
    }): Promise<void>;
}

declare const AUTHORING_SCOPES: readonly ["mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets", "mcp:publish", "mcp:audit"];
type AuthoringScope = typeof AUTHORING_SCOPES[number];
interface AuthoringTarget {
    issuer: string;
    resource: string;
    projectId: string;
    environment: string;
    workspaceId: string;
}
interface AuthoringGrant extends AuthoringTarget {
    kind: "app";
    userId: string;
    clientId: string;
    grantId: string;
    role: "member" | "admin";
    /** Effective token scopes after verifying the registration, grant and live membership. */
    scopes: readonly string[];
}
interface AuthoringAsset {
    providerId: string;
    assetId: string;
    versionId: string;
}
interface AuthoringPolicy {
    revision: string;
    scopes: readonly AuthoringScope[];
    model(id: string): boolean;
    entry(ref: ContentEntryRef): boolean;
    field(modelId: string, fieldId: string, action: "read" | "edit" | "propose", recordId?: string): boolean;
    path(path: string): boolean;
    folder?(folderId: string): boolean;
    asset?(ref: AuthoringAsset): boolean;
}
interface AuthoringPublication {
    release: string;
    entries: readonly ContentEntryRecord[];
    models: readonly ContentModelRecord[];
    active: boolean;
    integration: "cms-only" | "pending" | "verified-build" | "deployed" | "failed" | "unknown" | "reconciliation-needed";
    lastVerifiedAt?: string;
}
interface AuthoringWorkspace {
    workspaceId: string;
    /** Existing storage only. Never call the editor's initialization or structure alignment here. */
    snapshot(): Promise<RecordTransactionSnapshot>;
    current(): Promise<string>;
    commit?(change: AuthoringCommit, receipt: {
        id: string;
        digest: string;
    }, recheck: () => Promise<void>): Promise<unknown>;
    receipt?(id: string): Promise<string | null>;
}
interface AuthoringOptions extends Pick<HostedProviderRequest, "validateContentField" | "createLimits" | "sourceProject"> {
    target: AuthoringTarget;
    ledger?: AuthoringLedger;
    publish?: AuthoringPublisher;
    assets?: AuthoringAssets;
    audit?: OperationAudit;
    reviewOrigin?: string;
    /** Recheck the human reviewer against current project membership and any owner-only policy. */
    reviewerAllowed?(userId: string, plan: Readonly<ReviewPlan>): Promise<boolean>;
    maxOperations?: number;
    maxBytes?: number;
    /** Hosts affirm placement and parent ownership against the full, validated candidate. */
    validatePlacement?(models: readonly ContentModelRecord[], entries: readonly ContentEntryRecord[], affected: readonly ContentEntryRef[]): Promise<void>;
    /** Resolve the request's app bearer afresh. Return null for expired, locked or revoked access. */
    authorize(): Promise<AuthoringGrant | null>;
    policy(grant: AuthoringGrant): Promise<AuthoringPolicy>;
    workspace: AuthoringWorkspace;
    /** Host returns activated records in workspace provider naming. */
    published(): Promise<AuthoringPublication | null>;
    routes?(perspective: "saved" | "published", source: string): Promise<readonly string[]>;
    usage?(entry: ContentEntryRef, source: string): Promise<{
        complete: boolean;
        paths: readonly string[];
    }>;
    /** Sanitized diagnostic codes only. No renderer markup crosses MCP. */
    preview?(path: string, source: string): Promise<{
        source: string;
        expiresAt: number;
        issues: string[];
    }>;
}
declare function existingAuthoringWorkspace(store: HostedAuthoringStore, workspaceId: string): AuthoringWorkspace;

declare function createHostedAuthoringMcpSession(options: AuthoringOptions): McpToolSession;
/** A host resolves the app token against the registered issuer for every check, including at commit. */
declare function createHostedAuthoringMcpHandler(host: Omit<AuthoringOptions, "authorize"> & {
    allowedOrigins: readonly string[];
    resolve(request: Request): Promise<Awaited<ReturnType<AuthoringOptions["authorize"]>> | Response>;
}): (request: Request) => Promise<Response>;

interface Reviewer {
    userId: string;
    projectId: string;
    role: "member" | "admin";
}
interface ReviewSession {
    actor: Reviewer;
    sign(binding: string): Promise<string>;
    decision(binding: string): Promise<"approve" | "reject" | null>;
}
interface ReviewEnvironment {
    AUTH_ORIGIN: string;
}
interface AuthoringReviewOptions<Env extends ReviewEnvironment = ReviewEnvironment> extends Omit<AuthoringOptions, "authorize"> {
    console: {
        withReview(request: Request, env: Env, projectId: string, minimum: "member" | "admin", action: (session: ReviewSession) => Promise<Response>): Promise<Response>;
        reviewPage(request: Request, env: Env, view: {
            projectId: string;
            href: string;
            kind: "content" | "publish";
            state: string;
            digest: string;
            client: string;
            environment: string;
            destination: string;
            counts: Record<string, number>;
            offset: number;
            total: number;
            rows: unknown[];
            csrf: string | null;
        }): Promise<Response>;
    };
    /** Resolve the originating registration, grant, policy and active actor, independently of the reviewer session. */
    current(plan: Readonly<ReviewPlan>): Promise<AuthoringGrant | null>;
    /** Check that this human may inspect every proposed change and approve this destination. */
    permits(actor: Reviewer, plan: Readonly<ReviewPlan>): Promise<boolean>;
}
declare function createHostedAuthoringReviewHandler<Env extends ReviewEnvironment>(options: AuthoringReviewOptions<Env>): (request: Request, env: Env) => Promise<Response | null>;

type HostedAuthoringAction = "read" | "write" | "publish";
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
    /** See `ComposerPublishOptions.supersedeStoreDrafts`: for a store whose own editor is gone. */
    supersedeStoreDrafts?: boolean;
}
interface HostedAuthoringServerOptions {
    db: D1DatabaseLike;
    /** The same declarations used for the editor build and a per-request host authority. */
    adminPages?: {
        pages: readonly AdminPageConfig[];
        service: AdminPageService;
    };
    /** Path prefix the routes answer under, for example `/projects/pinsel/api/authoring`. */
    basePath: string;
    /** Default: content, mapping, sitemap and assets. */
    domains?: readonly string[];
    /** The workspace's first records, written once when the database is empty. */
    seed(): Promise<AuthoringSeed> | AuthoringSeed;
    /**
     * The code-defined Content structure, applied to the workspace once per server instance after the seed: new and
     * changed models, dropped fields and named Entries the workspace lacks arrive; values and drafts stay. Without it a
     * workspace keeps the structure it was seeded with.
     */
    structure?(): Promise<HostedWorkspaceStructure> | HostedWorkspaceStructure;
    /** Signed-in member check: return the actor, or a Response (401/403) to send as is. */
    authorize(request: Request, action: HostedAuthoringAction): Promise<{
        actorId: string;
    } | Response>;
    /**
     * Upload bytes. With it the app's Assets library is served at `<basePath>/providers/assets` (the dev server's asset
     * protocol) and the uploaded bytes at `/uploaded-assets/…` (see `HostedAuthoringServer.serveAsset`); without it both
     * answer 404.
     */
    bucket?: R2BucketLike;
    /**
     * Draws one page for the editor's preview (`POST <basePath>/pages`), usually `createHostedSitePages(...)`. Without it
     * that route answers 404 and the editor shows no page preview.
     */
    pages?: HostedSitePages;
    publish?: HostedAuthoringPublishOptions;
    /**
     * Serves the app's own Content, Mapping and Sitemap providers at `<basePath>/providers/<domain>`, speaking the dev
     * server's file-provider protocol over the workspace records. Without it those routes answer 404.
     */
    providers?: Pick<HostedProviderRequest, "workspaceId" | "readPublished" | "sourceProject" | "createLimits" | "validateContentField" | "maxBodyBytes">;
    /** Largest JSON request body. Default 16 MiB. */
    maxBodyBytes?: number;
}
interface HostedAuthoringServer {
    readonly store: HostedAuthoringStore;
    /** Answers a request under `basePath`, or null for any other path. */
    handle(request: Request): Promise<Response | null>;
    /**
     * Answers a `GET /uploaded-assets/…` request from a signed-in member (an exact version, or an Entry's `asset-<id>`
     * address redirecting to its current version), or null for any other path or without a bucket. Mount it at the
     * origin root: the editor and the preview address uploads there, as they do in local dev.
     */
    serveAsset(request: Request): Promise<Response | null>;
}
declare const HOSTED_AUTHORING_DOMAINS: readonly string[];
declare function createHostedAuthoringServer(options: HostedAuthoringServerOptions): HostedAuthoringServer;

export { AUTHORING_LEDGER_SCHEMA, AUTHORING_MAX_RECORD_BYTES, AUTHORING_SCHEMA_VERSION, AUTHORING_TABLE_DEFINITIONS, HOSTED_ASSET_HEADERS, HOSTED_AUTHORING_DOMAINS, HOSTED_PROVIDER_DOMAINS, HOSTED_PROVIDER_WRITES, HostedAssetStore, HostedAuthoringError, WORKSPACE_CONTENT_PROVIDER_ID, applyWorkspaceStructure, authoringRecordTransactions, contentRecordsFromHostedProvider, contentRecordsFromSeed, createD1AuthoringLedger, createD1HostedAuthoringStore, createHostedAuthoringMcpHandler, createHostedAuthoringMcpSession, createHostedAuthoringReviewHandler, createHostedAuthoringServer, createHostedSitePages, existingAuthoringWorkspace, handleHostedAssetRequest, hostedAssetAction, hostedAssetObjectKey, hostedPageRequest, hostedProviderAction, hostedProviderFromContentRecords, recordDigest };
export type { AuthoringCommit, AuthoringGrant, AuthoringHead, AuthoringOptions, AuthoringReviewOptions, AuthoringSeed, HostedAssetStoreOptions, HostedAuthoringAction, HostedAuthoringPublishOptions, HostedAuthoringServer, HostedAuthoringServerOptions, HostedAuthoringStore, HostedPageIdentity, HostedPageRenderer, HostedPageRequest, HostedProviderDomain, HostedSitePages, HostedSitePagesOptions, HostedWorkspaceStructure, R2BucketLike, StructureOutcome };
