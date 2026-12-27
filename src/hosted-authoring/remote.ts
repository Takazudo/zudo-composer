// A browser `RecordTransactionStorage` for one authoring domain, backed by the hosted authoring server.
// A commit runs the store's plan on a fresh read, so a write never undoes another person's saved change. It refuses only
// when a record the plan changes was itself changed since the caller's read: another person's save elsewhere in the
// domain never blocks this one.
import type { RecordTransactionStorage } from "../shared/record-transaction-storage";
import type { RecordEnvelope, RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";

/** Records every write rewrites from the fresh read (the domain's own bookkeeping), so they never mean "same record changed". */
export const AUTHORING_BOOKKEEPING_RECORDS: readonly string[] = ["meta"];

export class HostedAuthoringConflict extends Error {
  readonly code = "conflict";
  constructor(message: string, readonly records: readonly string[] = []) { super(message); this.name = "HostedAuthoringConflict"; }
}
export interface RemoteRecordTransactionsOptions {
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

const encoder = new TextEncoder();
function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function digests(records: readonly RecordEnvelope[]): Promise<Map<string, string>> {
  return new Map(await Promise.all(records.map(async record =>
    [record.id, hex(await crypto.subtle.digest("SHA-256", encoder.encode(record.json)))] as const)));
}

export function createRemoteRecordTransactions(options: RemoteRecordTransactionsOptions): RecordTransactionStorage {
  const request = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const base = `${options.base.replace(/\/+$/, "")}/domains/${encodeURIComponent(options.domain)}`;
  const bookkeeping = new Set(options.bookkeeping ?? AUTHORING_BOOKKEEPING_RECORDS);
  const conflict = options.conflict ?? ((message: string, records: readonly string[]) => new HostedAuthoringConflict(message, records));
  // The caller holds its own baseline. Authenticate it with a private key per adapter so neither a
  // modified digest nor a token from another session can authorize a rebase. Only the server's
  // fresh, unmodified head ever goes on the wire. Cache one identity for cheap unchanged head polls.
  const key = crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  let latest: { head: string; token: string; hashes: Map<string, string> } | undefined;
  let longestToken = 0;
  async function identify(head: string, records: readonly RecordEnvelope[]) {
    if (latest?.head === head) return latest;
    const hashes = await digests(records);
    const payload = JSON.stringify([head, [...hashes]]);
    const signature = await crypto.subtle.sign("HMAC", await key, encoder.encode(payload));
    const token = hex(signature) + payload;
    longestToken = Math.max(longestToken, token.length);
    latest = { head, token, hashes };
    return latest;
  }
  async function baseline(token: string): Promise<Map<string, string>> {
    const invalid = () => conflict("The workspace changed since it was read. Re-read and retry.", []);
    if (typeof token !== "string" || token.length > longestToken || !/^[0-9a-f]{64}\[/.test(token)) throw invalid();
    const signature = Uint8Array.from(token.slice(0, 64).match(/../g)!, byte => parseInt(byte, 16));
    const payload = token.slice(64);
    if (!await crypto.subtle.verify("HMAC", await key, signature, encoder.encode(payload))) throw invalid();
    return new Map(JSON.parse(payload)[1]);
  }
  async function json<T>(response: Response): Promise<T> {
    const body = await response.json().catch(() => null) as T & { message?: string } | null;
    if (!response.ok) {
      if (response.status === 409) throw conflict(body?.message ?? "The workspace changed. Re-read and retry.", []);
      throw new Error(body?.message ?? `The authoring server answered ${response.status}.`);
    }
    return body as T;
  }
  async function read(signal?: AbortSignal) {
    const snapshot = await json<RecordTransactionSnapshot>(await request(base, { headers: { accept: "application/json" }, credentials: "same-origin", signal }));
    const head = snapshot.mutationToken;
    const { token, hashes } = await identify(head, snapshot.records);
    return { head, hashes, snapshot: { ...snapshot, mutationToken: token } };
  }
  return {
    root: `hosted-authoring:${options.domain}`,
    snapshot: async () => (await read()).snapshot,
    async mutationToken() {
      const head = (await json<{ mutationToken: string }>(await request(`${base}/head`, { headers: { accept: "application/json" }, credentials: "same-origin" }))).mutationToken;
      return latest?.head === head ? latest.token : (await read()).snapshot.mutationToken;
    },
    async commit(plan, { expectedMutationToken, signal } = {}) {
      const attempts = Math.max(1, (options.retries ?? 3) + 1);
      for (let attempt = 1; ; attempt++) {
        signal?.throwIfAborted();
        const { head, hashes, snapshot: fresh } = await read(signal);
        const next = await plan(structuredClone(fresh));
        signal?.throwIfAborted();
        const nextById = new Map(next.records.map(record => [record.id, record.json]));
        const freshById = new Map(fresh.records.map(record => [record.id, record.json]));
        const upserts = next.records.filter(record => freshById.get(record.id) !== record.json);
        const deletes = fresh.records.filter(record => !nextById.has(record.id)).map(record => record.id);
        if (expectedMutationToken !== undefined && expectedMutationToken !== fresh.mutationToken) {
          const baseDigests = await baseline(expectedMutationToken);
          const changed = [...upserts.map(record => record.id), ...deletes].filter(id => !bookkeeping.has(id) && baseDigests.get(id) !== hashes.get(id));
          if (changed.length) throw conflict(`Someone else changed ${changed.length === 1 ? "this record" : "these records"} since it was read: ${changed.slice(0, 5).join(", ")}.`, changed);
        }
        signal?.throwIfAborted();
        if (!upserts.length && !deletes.length) return structuredClone(next.result);
        const response = await request(`${base}/commit`, {
          method: "POST", credentials: "same-origin", signal,
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ expectedMutationToken: head, upserts, deletes }),
        });
        if (response.status === 409 && attempt < attempts) continue;
        await json<{ mutationToken: string }>(response);
        return structuredClone(next.result);
      }
    },
  };
}
