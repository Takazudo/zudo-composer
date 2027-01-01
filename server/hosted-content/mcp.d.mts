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
interface ContentAiFieldPolicy {
    providerId: string;
    modelId: string;
    fieldIds: readonly string[];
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
interface HostedResult {
    state: HostedStateIdentity;
    createdEntry?: ContentEntryRef;
    snapshot?: HostedSnapshot;
    publication?: HostedPublication;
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
interface HostedActor {
    id: string;
}
/** Privileged host evidence that canonical Git content changed outside a publication. */
interface HostedCanonicalAdoption {
    /** The stored baseline and definition being replaced; a stale adoption is refused. */
    expected: {
        baseline: HostedIdentities["baseline"];
        definition: string;
    };
    baseline: HostedIdentities["baseline"];
    /** Complete canonical providers at that commit, valid under the service's current definition. */
    providers: HostedProvider[];
    /** `rebase` carries retained draft changes that still validate; `discard` resets the draft to canonical content. */
    draft: "rebase" | "discard";
    /** False reports what would be carried or dropped and writes nothing. */
    apply: boolean;
}
type HostedRebaseDropReason = "entry-removed" | "model-removed" | "field-removed" | "canonical-changed" | "invalid-value" | "forbidden" | "discarded";
interface HostedRebaseChange {
    entry: ContentEntryRef;
    fieldId: string;
}
interface HostedAdoptionResult {
    applied: boolean;
    /** The adopted state, or the state it would produce when not applied. */
    state: HostedState;
    carried: HostedRebaseChange[];
    dropped: (HostedRebaseChange & {
        reason: HostedRebaseDropReason;
    })[];
}
/** `working` is the retained draft; `published` is the active canonical baseline, never a lifecycle filter of the draft. */
type HostedPerspective = "working" | "published";
/** `new`: absent from the active baseline. `published`: working values equal it. `changed`: working values differ from it. */
type HostedEditorialStatus = "new" | "published" | "changed";
interface HostedModelSummary {
    providerId: string;
    model: ContentModelRecord;
    workingEntries: number;
    publishedEntries: number;
}
interface HostedEntryView {
    entry: ContentEntryRef;
    perspective: HostedPerspective;
    status: HostedEditorialStatus;
    lifecycle: ContentEntryRecord["lifecycle"];
    generation: number;
    updatedAt: string;
    values: Record<string, JsonValue>;
    /** A pending unpublish, removal or republish the next publication delivers (working perspective only). */
    lifecycleChange?: HostedLifecycleChange["change"];
    /** Head of the Entry's working history, the same in both perspectives; null before history begins. Guards history and restore. */
    workingRevisionId: string | null;
    /** What identifies the shown values: a working revision, or the activated baseline for published values (never a revision id). */
    valuesIdentity: HostedValuesIdentity;
    /** The identities this read was taken at; a command prepared from it quotes them as `expected`. */
    expected: HostedIdentities;
}
type HostedValuesIdentity = {
    perspective: "working";
    draftRevision: string;
    revisionId: string | null;
} | {
    perspective: "published";
    baseline: HostedState["baseline"];
    integrationFence: number;
};
interface HostedPage {
    cursor?: string;
    limit?: number;
}
interface HostedEntryPage {
    entries: HostedEntryView[];
    nextCursor: string | null;
}
interface HostedRevisionPage {
    revisions: HostedRevision[];
    nextCursor: string | null;
}
type HostedRevisionTarget = {
    revisionId: string;
} | {
    perspective: HostedPerspective;
};
interface HostedFieldDifference {
    fieldId: string;
    key: string;
    label: string;
    change: "added" | "removed" | "changed";
    before?: JsonValue;
    after?: JsonValue;
    /** True when the current definition no longer has this field. */
    removedFromDefinition: boolean;
}
/** A validated set-fields candidate that was not written. */
interface HostedFieldPreview {
    entry: ContentEntryRef;
    expected: HostedIdentities;
    values: Record<string, JsonValue>;
    differences: HostedFieldDifference[];
}
interface HostedComparison {
    entry: ContentEntryRef;
    from: HostedRevisionTarget;
    to: HostedRevisionTarget;
    differences: HostedFieldDifference[];
}
/** Each stage is reported separately; none implies the next. */
interface HostedPublicationOverview {
    /** The active canonical baseline that `published` reads return. */
    activated: {
        baseline: HostedIdentities["baseline"];
        definition: string;
        integrationFence: number;
    };
    /** The newest accepted submission, if any. */
    submission: {
        publicationId: string;
        snapshotId: string;
        status: HostedPublicationStage;
        statusVersion: number;
        message?: string;
    } | null;
    /** Host-recorded `artifact` fact of that submission, e.g. a local artifact id; null until the host records one. */
    artifact: string | null;
    deployed: boolean;
}
interface HostedService {
    readState(actor: HostedActor): Promise<HostedState>;
    listModels(actor: HostedActor): Promise<HostedModelSummary[]>;
    listEntries(actor: HostedActor, query: {
        perspective: HostedPerspective;
        providerId: string;
        modelId: string;
    } & HostedPage): Promise<HostedEntryPage>;
    readEntry(actor: HostedActor, query: {
        perspective: HostedPerspective;
        entry: ContentEntryRef;
    }): Promise<HostedEntryView>;
    listRevisions(actor: HostedActor, query: {
        entry: ContentEntryRef;
    } & HostedPage): Promise<HostedRevisionPage>;
    readRevision(actor: HostedActor, revisionId: string): Promise<HostedRevision>;
    compareRevisions(actor: HostedActor, query: {
        entry: ContentEntryRef;
        from: HostedRevisionTarget;
        to: HostedRevisionTarget;
    }): Promise<HostedComparison>;
    /** Run set-fields validation against the pinned identities and return the candidate without writing anything. */
    previewFields(actor: HostedActor, query: {
        entry: ContentEntryRef;
        values: Record<string, JsonValue>;
        clear: string[];
        expected: HostedIdentities;
    }): Promise<HostedFieldPreview>;
    readPublicationStatus(actor: HostedActor): Promise<HostedPublicationOverview>;
    execute(actor: HostedActor, request: unknown): Promise<HostedResult>;
    readReceipt(actor: HostedActor, operationKey: string): Promise<HostedReceipt | null>;
    readSnapshot(actor: HostedActor, snapshotId: string): Promise<HostedSnapshot>;
    getPublication(actor: HostedActor, publicationId: string): Promise<HostedPublication>;
    recordStatus(evidence: {
        publicationId: string;
        snapshotId: string;
        statusVersion: number;
        status: HostedPublicationStage;
        message?: string;
        facts?: Record<string, string>;
    }): Promise<HostedPublication>;
    recordConfirmedIntegration(evidence: {
        publicationId: string;
        snapshotId: string;
        expectedBaseline: HostedIdentities["baseline"];
        gitSha: string;
        contentDigest: string;
    }): Promise<HostedState>;
    /** Adopt an external canonical baseline and/or definition, rebasing or discarding the retained draft explicitly. */
    adoptCanonicalBaseline(evidence: HostedCanonicalAdoption): Promise<HostedAdoptionResult>;
}

/** Protocol versions this core speaks, newest first. */
declare const MCP_PROTOCOL_VERSIONS: readonly ["2025-11-25", "2025-06-18", "2025-03-26"];
/** Spec: a Streamable HTTP server that receives no MCP-Protocol-Version header assumes this version. */
declare const MCP_DEFAULT_HTTP_PROTOCOL_VERSION = "2025-03-26";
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
interface McpServerInfo {
    name: string;
    version: string;
}
type JsonRpcId = string | number | null;
type JsonRpcResponse = {
    jsonrpc: "2.0";
    id: JsonRpcId;
    result: unknown;
} | {
    jsonrpc: "2.0";
    id: JsonRpcId;
    error: {
        code: number;
        message: string;
    };
};
/** `accepted`: a notification or client response, no reply. `invalid`: the message itself was malformed. */
type McpReceipt = {
    kind: "accepted";
} | {
    kind: "reply";
    invalid: boolean;
    response: JsonRpcResponse;
};
interface McpDispatcherOptions {
    /**
     * `stateful`: one connection with the initialize → notifications/initialized handshake (stdio).
     * `stateless`: every message stands alone and initialize may come at any time (Streamable HTTP without sessions).
     */
    lifecycle: "stateful" | "stateless";
    serverInfo: McpServerInfo;
    instructions?: string;
    /** The tool session, or a function that creates it on first use. */
    session: McpToolSession | (() => McpToolSession | Promise<McpToolSession>);
    /** Treat an `id`-bearing message without a method (a client response) as accepted instead of invalid. */
    acceptResponses?: boolean;
}
interface McpDispatcher {
    receive(message: unknown): Promise<McpReceipt>;
}
/** The transport-neutral JSON-RPC dispatcher: initialize, ping, tools/list and tools/call. */
declare function createMcpDispatcher(options: McpDispatcherOptions): McpDispatcher;
interface StreamableHttpMcpOptions<Grant> {
    /** Host-owned authentication: a grant for a valid credential, or null. Called on every request. */
    authenticate(request: Request): Promise<Grant | null> | Grant | null;
    /** The tool session for one authenticated grant. */
    session(grant: Grant, context: {
        protocolVersion: string;
    }): McpToolSession | Promise<McpToolSession>;
    /** Exact origins a browser-based client may use. Requests without an Origin header (non-browser clients) pass. */
    allowedOrigins: readonly string[];
    /** WWW-Authenticate value sent with 401, or a function of the refused request (e.g. an RFC 9728 `resource_metadata` challenge). */
    challenge?: string | ((request: Request) => string);
    serverInfo?: McpServerInfo;
    instructions?: string;
    maxBodyBytes?: number;
    /** Opt-in strict responses for hosts enforcing per-tool OAuth permissions. */
    authoring?: boolean;
}
/**
 * MCP Streamable HTTP, stateless: one JSON-RPC message per POST with a JSON response, no Mcp-Session-Id and no
 * server stream (GET and DELETE answer 405). Every request is authenticated again, so a revoked or expired grant
 * stops working on the next call.
 */
declare function createStreamableHttpMcpHandler<Grant>(options: StreamableHttpMcpOptions<Grant>): (request: Request) => Promise<Response>;
type HostedMcpProfile = "read" | "propose";
declare const HOSTED_MCP_TOOLS: readonly (McpToolDescriptor & {
    profile: HostedMcpProfile;
})[];
declare const RECOVERY: Record<string, McpRecovery>;
/** The `{ ok: false }` envelope for a tool error code. The message never echoes request data. */
declare function mcpToolFailure(code: keyof typeof RECOVERY | string): McpToolEnvelope;
/** The kinds the Content-AI service writes; references and asset uses stay editor-only. */
declare const HOSTED_MCP_PROPOSABLE_KINDS: readonly string[];
/** A grant resolved by the host's own authentication. Nothing here comes from the request. */
interface HostedMcpGrant {
    actorId: string;
    profile: HostedMcpProfile;
    /**
     * The scopes this grant holds right now, for example from an OAuth access token. When present, each tool needs the
     * scope named by its profile (`read` tools need `read`, proposal tools need `propose`) on every list and call;
     * when absent, `profile` decides (`propose` includes the read tools).
     */
    scopes?: readonly HostedMcpProfile[];
    clientLabel?: string;
    /** Narrows the host's field policy per model; never widens it. */
    fields?: readonly ContentAiFieldPolicy[];
}
/** The activated baseline's projection, as the host's read API serves it. */
interface HostedMcpPublished {
    siteId: string;
    baseline: unknown;
    routes: unknown;
    renderData: JsonValue | unknown;
}
interface HostedMcpSessionOptions {
    grant: HostedMcpGrant;
    /** The site's service for a trusted source label; give MCP a role that cannot write Content. */
    serviceFor(source: string): HostedService;
    published(): Promise<HostedMcpPublished>;
    store: ContentAiProposalStore;
    /** Trusted proposal scope, the same one the editor reads proposals under. */
    owner: string;
    /** Origin of the authenticated editor that reviews proposals. */
    reviewOrigin: string;
    /** The host's Content-AI field policy, the same one its editor applies with. */
    contentFields: readonly ContentAiFieldPolicy[];
    /** Trusted provenance label for MCP reads and proposals. Default `remote-mcp`. */
    source?: string;
    createId?(): string;
}
/** The host policy, narrowed per model by a grant's own field list when it has one. A grant never adds a field. */
declare function narrowFieldPolicy(contentFields: readonly ContentAiFieldPolicy[], grantFields?: readonly ContentAiFieldPolicy[]): ContentAiFieldPolicy[];
/**
 * One grant's hosted tool session. Proposals are Content-AI proposals whose candidate comes from the MCP client
 * instead of a model; only a person in the authenticated editor can review and Apply them.
 */
declare function createHostedMcpSession(options: HostedMcpSessionOptions): McpToolSession;

export { HOSTED_MCP_PROPOSABLE_KINDS, HOSTED_MCP_TOOLS, MCP_DEFAULT_HTTP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSIONS, createHostedMcpSession, createMcpDispatcher, createStreamableHttpMcpHandler, mcpToolFailure, narrowFieldPolicy };
export type { HostedMcpGrant, HostedMcpProfile, HostedMcpPublished, HostedMcpSessionOptions, JsonRpcResponse, McpDispatcher, McpDispatcherOptions, McpReceipt, McpRecovery, McpServerInfo, McpToolDescriptor, McpToolEnvelope, McpToolSession, StreamableHttpMcpOptions };
