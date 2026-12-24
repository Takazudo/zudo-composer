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

/** Records every write rewrites from the fresh read (the domain's own bookkeeping), so they never mean "same record changed". */
declare const AUTHORING_BOOKKEEPING_RECORDS: readonly string[];
declare class HostedAuthoringConflict extends Error {
    readonly records: readonly string[];
    readonly code = "conflict";
    constructor(message: string, records?: readonly string[]);
}
interface RemoteRecordTransactionsOptions {
    /** The server's authoring base URL, for example `/projects/pinsel/api/authoring`. */
    base: string;
    domain: string;
    fetch?: typeof fetch;
    /** Retries when another write lands between the fresh read and the commit. Default 3. */
    retries?: number;
    bookkeeping?: readonly string[];
    /** The conflict a domain store already knows how to report, e.g. its own persistence error. */
    conflict?: (message: string, records: readonly string[]) => Error;
}
declare function createRemoteRecordTransactions(options: RemoteRecordTransactionsOptions): RecordTransactionStorage;

export { AUTHORING_BOOKKEEPING_RECORDS, HostedAuthoringConflict, createRemoteRecordTransactions };
export type { RemoteRecordTransactionsOptions };
