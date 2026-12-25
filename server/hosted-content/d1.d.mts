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

interface EditorialFieldDifference {
    fieldId: string;
    key: string;
    label: string;
    change: "added" | "removed" | "changed";
    before?: JsonValue;
    after?: JsonValue;
    /** True when the current definition no longer has this field. */
    removedFromDefinition: boolean;
}

interface ContentAiProposal {
    id: string;
    entry: ContentEntryRef;
    /** The precondition the proposal was validated against; Apply quotes it unchanged. */
    expected: string;
    summary: string;
    /** Field id → proposed value, scoped fields only. */
    values: Record<string, string>;
    differences: EditorialFieldDifference[];
    /** The exact working values Apply would write. */
    candidate: Record<string, unknown>;
    /** SHA-256 of the entry, precondition and candidate: what a rendered preview must acknowledge. */
    candidateDigest: string;
    /** Host policy graph under which this candidate was reviewed. */
    validationPolicy?: string;
    operationKey: string;
    provider: string;
    createdAt: string;
    /** After this a fresh Apply is refused; a committed Apply or Undo stays recoverable. */
    expiresAt: string;
}
/**
 * The immutable record of one prepared proposal. It is persisted before the
 * proposal is acknowledged, holds no editable Content, and is never updated:
 * whether it was applied or undone is read back from the owning backend's
 * receipts, so a crash between a commit and its response loses nothing.
 */
interface ContentAiProposalRecord {
    schemaVersion: 1;
    /** The trusted backend scope (store or site) the proposal belongs to; never taken from a request. */
    owner: string;
    actorId: string | null;
    proposal: ContentAiProposal;
    /** Internal deterministic staging replay fingerprint; absent for ordinary proposals. */
    preparation?: {
        keyDigest: string;
        payloadDigest: string;
    };
}
interface ContentAiProposalStore {
    /** Create-only: an existing id is never overwritten. */
    create(record: ContentAiProposalRecord): Promise<void>;
    read(id: string): Promise<ContentAiProposalRecord | null>;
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
/** Complete logical content of one site's storage, for seeding and fixture inspection only. The service never loads it whole. */
interface HostedDatabase {
    state: HostedState;
    baselineProviders: HostedProvider[];
    activePublicationId?: string | null;
    receipts: HostedReceipt[];
    snapshots: HostedSnapshot[];
    publications: HostedPublication[];
    revisions: HostedRevision[];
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
type Row = Record<string, unknown>;
interface Statement {
    sql: string;
    values: unknown[];
}
type HostedD1Outcome = "limit" | "failed" | "unknown" | "incompatible";
interface HostedD1Classification {
    kind: "empty" | "current" | "foreign";
    problems: string[];
}
interface HostedD1Options {
    hostTables?: readonly (readonly [string, string])[];
}
interface ProofGate {
    entered(): void;
    wait: Promise<unknown>;
}
/** Conformance-proof hooks only; a host never passes them. */
interface HostedD1ProofHooks {
    takeFault?(): "before-commit" | "receipt-persistence" | "lost-acknowledgement" | undefined;
    takeGate?(): ProofGate | undefined;
    takeSubmitDelay?(): ProofGate | undefined;
    submitted?(submission: Promise<unknown>): void;
}
/**
 * Documented D1 limits (developers.cloudflare.com/d1/platform/limits, checked 2026-11-01). A commit that would
 * exceed one is refused before anything is sent, so atomicity is never weakened by splitting one command.
 * `maxBoundBytes` is the row/string limit applied conservatively to the sum of one statement's bound text.
 */
declare const D1_LIMITS: Readonly<{
    maxBoundBytes: 2000000;
    maxBoundParameters: 100;
    maxSqlBytes: 100000;
    maxBatchMilliseconds: 30000;
}>;
declare const D1_SCHEMA_VERSION = "hosted-d1-v1";
/**
 * `failed`: D1 reported a statement error, so the batch rolled back and nothing was written.
 * `unknown`: the outcome is not known (timeout, lost response, transport error); the write may have committed.
 * `limit`: refused locally before anything was sent.
 * `incompatible`: initialization refused a database it does not own; nothing was created or changed.
 */
declare class HostedD1Error extends Error {
    readonly outcome: HostedD1Outcome;
    readonly code: string;
    constructor(outcome: HostedD1Outcome, message: string, cause?: unknown);
}
declare const D1_INTERNAL_PREFIX = "_cf_";
/** The store's exact table definitions, for documentation and refusal proofs. */
declare const D1_TABLE_DEFINITIONS: Readonly<{
    [k: string]: string;
}>;
declare const isD1Refusal: (error: unknown) => boolean;
/** The complete static statement list of one accepted command; sent as exactly one D1 batch(). */
declare function d1CommitStatements(change: HostedCommit): Statement[];
/** Refuse, before sending anything, a statement D1 would reject for size. */
declare function assertD1Limits(statements: readonly Statement[]): void;
/**
 * Read-only classification of an existing database; it never creates, alters or writes anything.
 * - `empty`: no schema objects apart from D1's own metadata, so explicit initialization may create the store.
 * - `current`: exactly the tables of this store (plus the host's declared tables) with identical definitions, their
 *   implicit unique indexes and nothing else; one marker row naming the current schema; one head row.
 * - `foreign`: anything else (unknown objects, a missing or altered table, an older or malformed marker, a missing
 *   head). `problems` says why. A foreign database is never initialized, stamped, repaired or reset.
 */
declare function classifyD1Database(db: D1DatabaseLike, { hostTables }?: HostedD1Options): Promise<HostedD1Classification>;
/**
 * Explicit local initialization. The database is classified read-only first: a `current` store reopens without any
 * write, a `foreign` one is refused unchanged, and only an `empty` one is created. Creation is one batch (one
 * transaction): the tables, the host's declared tables, the marker and the complete seed, behind a guard that aborts
 * it if any other object appeared since the classification. Plain CREATE TABLE makes a racing initializer's batch fail
 * whole; the loser then reclassifies and reopens the winner's complete store, so two seeds never mix.
 * `hostTables` are `[name, exact CREATE TABLE text]` pairs owned by the host (for example the Article artifact table).
 */
declare function initializeD1Database(db: D1DatabaseLike, seed: HostedDatabase, { hostTables }?: HostedD1Options): Promise<{
    seeded: boolean;
    classification: "empty" | "current";
}>;
/**
 * Opens an existing, current store and never creates one: an empty database is refused because only the host's
 * reviewed migration seeds a store, and a foreign one is refused unchanged. Use it for incremental publishing.
 */
declare function openExistingD1HostedStorage(db: D1DatabaseLike, { hostTables, ...options }?: HostedD1Options & Parameters<typeof createD1HostedStorage>[1]): Promise<HostedStorage>;
/**
 * Evidence capture for refusal proofs: every schema object (including D1's metadata table) and the full contents
 * of every other table, read in one batch so all of it comes from one state.
 */
declare function snapshotD1Database(db: D1DatabaseLike): Promise<{
    schema: Row[];
    tables: Record<string, Row[]>;
}>;
/** Coherent capture: one batch of reads is one D1 transaction, so every table comes from the same state. */
declare function dumpD1Database(db: D1DatabaseLike): Promise<HostedDatabase>;
/**
 * HostedStorage over one D1 binding. Reads are keyed and detached (parsed per call). Every commit is one
 * `batch()`: the version precondition guard, the head UPDATE and its row-count guard, insert-only
 * receipt/snapshot/revisions and the publication upsert commit together or not at all. No JavaScript lock and no transaction spans an await.
 *
 * Consistency: no Sessions API and no read replicas; every query goes to the primary, so reads after a
 * committed batch observe it.
 *
 * `proof` is for the conformance proofs only and is never passed by a host: `takeFault()` returns the next
 * fault, `takeGate()` a gate held before submission, `takeSubmitDelay()` a gate that holds the real batch while
 * the adapter's own timeout runs (the uncertain-outcome case), and `submitted(promise)` observes it.
 */
declare function createD1HostedStorage(db: D1DatabaseLike, { timeoutMs, proof }?: {
    timeoutMs?: number;
    proof?: HostedD1ProofHooks;
}): HostedStorage;
/**
 * The Content-AI create/read contract on the same D1 database. Bound to one trusted owner: a record for another
 * owner is refused on create and not found on read. Proposal rows never touch Content, history or publication.
 */
declare function createD1ProposalStore(db: D1DatabaseLike, { owner }: {
    owner: string;
}): ContentAiProposalStore;

export { D1_INTERNAL_PREFIX, D1_LIMITS, D1_SCHEMA_VERSION, D1_TABLE_DEFINITIONS, HostedD1Error, assertD1Limits, classifyD1Database, createD1HostedStorage, createD1ProposalStore, d1CommitStatements, dumpD1Database, initializeD1Database, isD1Refusal, openExistingD1HostedStorage, snapshotD1Database };
export type { D1DatabaseLike, D1PreparedStatementLike, HostedD1Classification, HostedD1Options, HostedD1Outcome, HostedD1ProofHooks };
