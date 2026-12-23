import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isRetryableClass, nextDeliveryState,
  type ArtifactsErrorClass, type CommittedPathAssignment, type DeliveryEvent, type DeliveryIntent, type DeliveryJobState, type DeliveryLease,
  type DeliveryReceipt, type DeliveryStore, type GitObjectId, type ReconciliationVerdict, type UnknownDelivery,
} from "@takazudo/zudo-artifacts-store";

export interface SyncRemote {
  /** Git smart HTTP URL of the repository. */
  url: string;
  namespace: string;
  name: string;
}
export interface SyncBase {
  /** The commit the local data equalled when it was last pushed or pulled. */
  commit: GitObjectId;
  /** `snapshotManifestDigest` of the local data at that commit. */
  digest: string;
}
export interface SyncBackup { path: string; createdAt: string; reason: "pull" | "discard-local"; digest: string }

export interface DeliveryJobRecord {
  intent: DeliveryIntent;
  state: DeliveryJobState;
  retryAt: number | null;
  receipt: DeliveryReceipt | null;
  errorClass: ArtifactsErrorClass | null;
  attempts: number;
  /** Set when the user resolved a conflict with --on-top or --discard-local. */
  abandoned?: "on-top" | "discard-local";
}
interface RepoRecord { head: GitObjectId | null; lease: { token: string; expiresAt: number; operationIds: string[] } | null }

export interface SyncStateV1 {
  schema: "zudo-composer/artifacts-sync-state";
  version: 1;
  remote: SyncRemote | null;
  base: SyncBase | null;
  assignments: [string, CommittedPathAssignment][];
  sequence: number;
  tokens: number;
  repos: Record<string, RepoRecord>;
  jobs: DeliveryJobRecord[];
  backups: SyncBackup[];
}

export const STATE_FILE = "state.json";
const emptyState = (): SyncStateV1 => ({ schema: "zudo-composer/artifacts-sync-state", version: 1, remote: null, base: null, assignments: [], sequence: 0, tokens: 0, repos: {}, jobs: [], backups: [] });

async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  const handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
  await rename(temporary, path);
  const directory = await open(dirname(path), constants.O_RDONLY);
  try { await directory.sync(); } finally { await directory.close(); }
}

/**
 * The sync state of one data root, including a `DeliveryStore` implemented on
 * one JSON file. Every change is a read-modify-atomic-rename of that file, so
 * enqueueing an intent is one durable step. Callers serialize processes with
 * the sync lock; this object serializes calls within one process.
 */
export class FileSyncStore implements DeliveryStore {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(readonly directory: string) {}
  get path(): string { return join(this.directory, STATE_FILE); }

  async read(): Promise<SyncStateV1> {
    let text: string;
    try { text = await readFile(this.path, "utf8"); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
      throw error;
    }
    const state = JSON.parse(text) as SyncStateV1;
    if (state?.schema !== "zudo-composer/artifacts-sync-state" || state.version !== 1) throw new Error(`Unsupported Artifacts sync state: ${this.path}.`);
    return state;
  }

  /** Runs `change` on the current state and persists it unless it throws. */
  mutate<T>(change: (state: SyncStateV1) => T): Promise<T> {
    const run = this.tail.then(async () => {
      const state = await this.read();
      const result = change(state);
      await writeAtomic(this.path, `${JSON.stringify(state, null, 2)}\n`);
      return result;
    });
    this.tail = run.catch(() => {});
    return run;
  }

  // Application-side operations (the capture transaction and conflict resolution).

  enqueue(intent: DeliveryIntent): Promise<void> {
    return this.mutate(state => {
      if (state.jobs.some(job => job.intent.operationId === intent.operationId)) return;
      state.jobs.push({ intent, state: "queued", retryAt: null, receipt: null, errorClass: null, attempts: 0 });
    });
  }
  async job(operationId: string): Promise<DeliveryJobRecord | undefined> {
    return (await this.read()).jobs.find(job => job.intent.operationId === operationId);
  }
  async head(repositoryKey: string): Promise<GitObjectId | null> {
    return (await this.read()).repos[repositoryKey]?.head ?? null;
  }

  // DeliveryStore port, ported from the package's reference memory store.

  async claim(key: string, now: number, leaseMs: number, maxIntents: number): Promise<DeliveryLease | null> {
    return this.mutate(state => {
      expire(state, key, now);
      const target = repo(state, key);
      if (target.lease) return null;
      const prefix: DeliveryJobRecord[] = [];
      for (const job of outstanding(state, key)) {
        if (job.state === "retry-wait" && job.retryAt !== null && job.retryAt <= now) move(job, { type: "retry-due" });
        if (job.state !== "queued" || prefix.length >= maxIntents) break;
        prefix.push(job);
      }
      if (prefix.length === 0) return null;
      const token = `lease-${++state.tokens}`;
      for (const job of prefix) { move(job, { type: "claim" }); job.attempts += 1; }
      target.lease = { token, expiresAt: now + leaseMs, operationIds: prefix.map(job => job.intent.operationId) };
      return { repositoryKey: key, token, expiresAt: now + leaseMs, expectedHead: target.head, intents: prefix.map(job => job.intent), attempt: prefix[0]!.attempts };
    });
  }
  async release(lease: DeliveryLease, keep: number): Promise<boolean> {
    return this.mutate(state => {
      const current = leased(state, lease);
      if (!current || !Number.isSafeInteger(keep) || keep < 0 || keep > current.operationIds.length) return false;
      if (current.operationIds.some(id => byId(state, id).state !== "leased")) return false;
      for (const id of current.operationIds.slice(keep)) {
        const job = byId(state, id);
        move(job, { type: "released" });
        job.attempts = Math.max(0, job.attempts - 1);
      }
      current.operationIds = current.operationIds.slice(0, keep);
      if (keep === 0) repo(state, lease.repositoryKey).lease = null;
      return true;
    });
  }
  async markDispatched(lease: DeliveryLease): Promise<boolean> {
    return this.mutate(state => {
      const current = leased(state, lease);
      if (!current) return false;
      for (const id of current.operationIds) move(byId(state, id), { type: "dispatch" });
      return true;
    });
  }
  async finish(lease: DeliveryLease, receipts: DeliveryReceipt[]): Promise<boolean> {
    return this.mutate(state => {
      const current = leased(state, lease);
      const target = repo(state, lease.repositoryKey);
      if (!current || target.head !== lease.expectedHead || receipts.length !== current.operationIds.length) return false;
      if (receipts.some((receipt, index) => receipt.operationId !== current.operationIds[index])) return false;
      receipts.forEach((receipt, index) => { const job = byId(state, current.operationIds[index]!); move(job, { type: "acknowledged" }); job.receipt = receipt; });
      target.head = receipts.at(-1)!.commit;
      target.lease = null;
      return true;
    });
  }
  async markUnknown(lease: DeliveryLease): Promise<boolean> {
    return this.mutate(state => {
      const current = leased(state, lease);
      if (!current) return false;
      for (const id of current.operationIds) move(byId(state, id), { type: "outcome-unknown" });
      repo(state, lease.repositoryKey).lease = null;
      return true;
    });
  }
  async fail(lease: DeliveryLease, errorClass: ArtifactsErrorClass, retryAt: number | null): Promise<boolean> {
    if (isRetryableClass(errorClass) !== (retryAt !== null)) throw new TypeError("retry-at-required-for-retryable-only");
    return this.mutate(state => {
      const current = leased(state, lease);
      if (!current) return false;
      for (const id of current.operationIds) {
        const job = byId(state, id);
        move(job, { type: "refused", errorClass });
        job.errorClass = errorClass; job.retryAt = retryAt;
      }
      repo(state, lease.repositoryKey).lease = null;
      return true;
    });
  }
  async due(now: number, limit: number): Promise<string[]> {
    return this.mutate(state => {
      for (const key of Object.keys(state.repos)) expire(state, key, now);
      const keys = [...new Set(state.jobs.map(job => job.intent.repositoryKey))];
      return keys.map(key => outstanding(state, key)[0])
        .filter((job): job is DeliveryJobRecord => job !== undefined && !repo(state, job.intent.repositoryKey).lease)
        .filter(job => job.state === "queued" || (job.state === "retry-wait" && job.retryAt !== null && job.retryAt <= now))
        .sort((a, b) => a.intent.sequence - b.intent.sequence)
        .slice(0, limit).map(job => job.intent.repositoryKey);
    });
  }
  async needsReconciliation(now: number, limit: number): Promise<UnknownDelivery[]> {
    return this.mutate(state => {
      const result: UnknownDelivery[] = [];
      for (const key of new Set(state.jobs.map(job => job.intent.repositoryKey))) {
        expire(state, key, now);
        const unknown: DeliveryIntent[] = [];
        for (const job of outstanding(state, key)) { if (job.state !== "unknown") break; unknown.push(job.intent); }
        if (unknown.length > 0) result.push({ repositoryKey: key, expectedHead: repo(state, key).head, intents: unknown });
      }
      return result.sort((a, b) => a.intents[0]!.sequence - b.intents[0]!.sequence).slice(0, limit);
    });
  }
  async resolveUnknown(unknown: UnknownDelivery, verdict: ReconciliationVerdict): Promise<boolean> {
    return this.mutate(state => {
      const target = repo(state, unknown.repositoryKey);
      const ids = unknown.intents.map(intent => intent.operationId);
      const current = ids.map(id => state.jobs.find(job => job.intent.operationId === id));
      const front = outstanding(state, unknown.repositoryKey).slice(0, ids.length).map(job => job.intent.operationId);
      if (target.lease || target.head !== unknown.expectedHead || current.some(job => job?.state !== "unknown") || front.join("\n") !== ids.join("\n")) return false;
      const jobs = current as DeliveryJobRecord[];
      if (verdict.verdict === "present") {
        const { receipts } = verdict;
        if (receipts.length !== ids.length || receipts.some((receipt, index) => receipt.operationId !== ids[index] || !receipt.recovered)) return false;
        jobs.forEach((job, index) => { move(job, { type: "reconciled-present" }); job.receipt = receipts[index]!; });
        target.head = receipts.at(-1)!.commit;
      } else if (verdict.verdict === "absent") {
        if (verdict.observedHead !== unknown.expectedHead) return false;
        for (const job of jobs) { move(job, { type: "reconciled-absent" }); job.retryAt = verdict.retryAt; }
      } else {
        for (const job of jobs) { move(job, { type: "reconciled-diverged" }); job.errorClass = "destination-conflict"; }
      }
      return true;
    });
  }
  async operatorRetry(key: string): Promise<number> {
    return this.mutate(state => {
      let count = 0;
      for (const job of outstanding(state, key)) {
        if (job.state === "unknown" || job.state === "leased" || job.state === "dispatched") break;
        if (job.state === "queued") continue;
        move(job, { type: "operator-retry" });
        job.retryAt = null; job.errorClass = null; job.attempts = 0;
        count += 1;
      }
      return count;
    });
  }
}

/** Outstanding (not delivered, not abandoned) jobs of one repository in commit order. */
export function outstanding(state: SyncStateV1, key: string): DeliveryJobRecord[] {
  return state.jobs.filter(job => job.intent.repositoryKey === key && job.state !== "delivered" && !job.abandoned).sort((a, b) => a.intent.sequence - b.intent.sequence);
}
function repo(state: SyncStateV1, key: string): RepoRecord {
  return state.repos[key] ??= { head: null, lease: null };
}
function byId(state: SyncStateV1, id: string): DeliveryJobRecord {
  const job = state.jobs.find(entry => entry.intent.operationId === id);
  if (!job) throw new Error(`Unknown delivery job ${id}.`);
  return job;
}
function move(job: DeliveryJobRecord, event: DeliveryEvent): void {
  const next = nextDeliveryState(job.state, event);
  if (next === null) throw new Error(`illegal-transition:${job.state}:${event.type}`);
  job.state = next;
}
function leased(state: SyncStateV1, lease: DeliveryLease) {
  const current = state.repos[lease.repositoryKey]?.lease;
  return current && current.token === lease.token ? current : null;
}
function expire(state: SyncStateV1, key: string, now: number): void {
  const target = repo(state, key);
  if (!target.lease || target.lease.expiresAt > now) return;
  for (const id of target.lease.operationIds) {
    const job = byId(state, id);
    if (job.state === "leased" || job.state === "dispatched") move(job, { type: "lease-expired" });
  }
  target.lease = null;
}
