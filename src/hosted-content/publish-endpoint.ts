// The remote side of the reviewed publish: an HTTP handler a host mounts behind its own authentication. A reviewer
// plans against this store (`POST <base>/plan`), approves the digest, and sends the same source with that digest
// (`POST <base>/apply`). The store is re-planned against its own head at apply, so the approved digest must still
// describe exactly what would be written. Portable: no Node, cookies, filesystem or credentials of its own.
import { applyComposerPublish, planComposerPublish, type ComposerPublishResult, type ComposerPublishSource } from "./sync";
import { HostedContentError, type HostedErrorCode, type HostedIdentities, type HostedProvider, type HostedStorage } from "./types";

export type ComposerPublishAction = "plan" | "apply";
/** Who is publishing, as the host's authentication established it for this one request. */
export interface ComposerPublishPrincipal { actorId: string }
/** `actorId` is the member who applied the digest (from its receipt), also when an `already-applied` retry came from someone else. */
export interface ComposerPublishRecord { status: "applied" | "already-applied"; digest: string; actorId: string }
export interface ComposerPublishEndpointOptions {
  /** The base path the endpoint is mounted at, e.g. `/api/publish`; it answers `<base>/plan` and `<base>/apply`. */
  path: string;
  /**
   * Authenticate every request before its body is read. Answer the principal, or a Response to send as is (401/403).
   * Never authenticate from cookies: this endpoint is for bearer clients.
   */
  authorize(request: Request, action: ComposerPublishAction): Promise<ComposerPublishPrincipal | Response> | ComposerPublishPrincipal | Response;
  /** The existing store, opened per request (e.g. `openExistingD1HostedStorage`, which refuses an empty database). */
  storage(): HostedStorage | Promise<HostedStorage>;
  /** Hex digest of a string, e.g. SHA-256. */
  digest(value: string): Promise<string>;
  /** Host validation of the complete content; throw to refuse. Its message is shown to the reviewer. */
  validate?(providers: HostedProvider[]): void | Promise<void>;
  createId(): string;
  now(): string;
  /** Trusted revision source label; defaults to `composer-publish`. */
  source?: string;
  /**
   * Called after an applied or already-applied publish, before the answer: record it (e.g. a team audit row keyed by
   * the digest, written once) and answer who published it. A failure answers 500; retrying the same publish then
   * reports `already-applied` and records again.
   */
  record?(record: ComposerPublishRecord): Promise<{ publishedBy?: string } | void> | { publishedBy?: string } | void;
  /** Largest accepted request body in bytes. Default 8 MiB. */
  maxBytes?: number;
}
export interface ComposerPublishReceipt {
  status: ComposerPublishResult["status"];
  digest: string;
  /**
   * The member who applied this digest, from the stored receipt (or the record hook's answer). On `already-applied`
   * it is the original publisher, not the requester; null only for a receipt written without a member (a local apply).
   * On `up-to-date` nothing was written and it is the requester.
   */
  publishedBy: string | null;
  baseline: HostedIdentities["baseline"];
  definition: string;
  counts?: { added: number; changed: number; removed: number; unchanged: number };
}

export const COMPOSER_PUBLISH_DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
const STATUS: Partial<Record<HostedErrorCode, number>> = {
  "invalid-request": 400, "invalid-value": 422, incomplete: 422, forbidden: 403, "not-found": 404, "baseline-conflict": 409, "revision-conflict": 409,
  "definition-conflict": 409, "publication-busy": 409, "operation-key-reuse": 409, "configuration-required": 503, unavailable: 503,
};
const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...headers } });
const failure = (status: number, code: string, message: string, headers?: Record<string, string>) => answer(status, { ok: false, error: { code, message } }, headers);
const TOO_LARGE = Symbol("too-large");

async function readCapped(request: Request, limit: number): Promise<string | typeof TOO_LARGE> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) return TOO_LARGE;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) { await reader.cancel().catch(() => undefined); return TOO_LARGE; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** A fetch-style handler for the reviewed publish; answers null for paths outside `<path>/plan` and `<path>/apply`. */
export function createComposerPublishEndpoint(options: ComposerPublishEndpointOptions): (request: Request) => Promise<Response | null> {
  if (!/^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/.test(options.path)) throw new HostedContentError("configuration-required", "The publish endpoint needs an absolute base path without a trailing slash.");
  const limit = options.maxBytes ?? COMPOSER_PUBLISH_DEFAULT_MAX_BYTES;
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new HostedContentError("configuration-required", "maxBytes must be a positive integer.");
  const validate = options.validate && (async (providers: HostedProvider[]) => {
    try { await options.validate!(providers); }
    catch (error) {
      if (error instanceof HostedContentError) throw error;
      throw new HostedContentError("invalid-value", error instanceof Error && error.message ? error.message : "The host refused the content.");
    }
  });
  return async request => {
    const pathname = new URL(request.url).pathname;
    const action = pathname === `${options.path}/plan` ? "plan" : pathname === `${options.path}/apply` ? "apply" : null;
    if (!action) return null;
    if (request.method !== "POST") return failure(405, "invalid-request", "Use POST.", { allow: "POST" });
    const principal = await options.authorize(request, action);
    if (principal instanceof Response) return principal;
    if (!principal || typeof principal.actorId !== "string" || !principal.actorId) return failure(503, "configuration-required", "The host did not identify the publishing member.");
    if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return failure(415, "invalid-request", "Send application/json.");
    let body: unknown;
    try {
      const text = await readCapped(request, limit);
      if (text === TOO_LARGE) return failure(413, "invalid-request", `The request exceeds ${limit} bytes.`);
      body = JSON.parse(text);
    } catch {
      return failure(400, "invalid-request", "The request body is not valid JSON.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return failure(400, "invalid-request", "Send a JSON object.");
    const { source, digest } = body as { source?: ComposerPublishSource; digest?: unknown };
    const allowed = action === "plan" ? ["source"] : ["source", "digest"];
    if (Object.keys(body).some(key => !allowed.includes(key))) return failure(400, "invalid-request", `The ${action} request accepts only ${allowed.join(" and ")}.`);
    if (action === "apply" && (typeof digest !== "string" || !/^[A-Za-z0-9_-]{16,200}$/.test(digest))) return failure(400, "invalid-request", "Apply needs the approved plan digest.");
    let stage = "plan";
    try {
      const storage = await options.storage();
      if (action === "plan") {
        const plan = await planComposerPublish(source as ComposerPublishSource, { storage, digest: options.digest, ...(validate ? { validate } : {}) });
        return answer(200, { ok: true, plan });
      }
      stage = "apply";
      const result = await applyComposerPublish(source as ComposerPublishSource, digest as string, {
        storage, digest: options.digest, createId: options.createId, now: options.now, actorId: principal.actorId,
        ...(validate ? { validate } : {}), ...(options.source ? { source: options.source } : {}),
      });
      // The publisher is the member on the stored receipt; a retry by someone else never takes the credit.
      let publishedBy: string | null = result.status === "up-to-date" ? principal.actorId : result.publishedBy;
      if (result.status !== "up-to-date" && options.record && publishedBy) {
        stage = "record";
        const recorded = await options.record({ status: result.status, digest: result.digest, actorId: publishedBy });
        if (recorded && typeof recorded.publishedBy === "string" && recorded.publishedBy) publishedBy = recorded.publishedBy;
      }
      const receipt: ComposerPublishReceipt = { status: result.status, digest: result.digest, publishedBy, baseline: result.state.baseline, definition: result.state.definition,
        ...(result.status === "already-applied" ? {} : { counts: result.plan.counts }) };
      return answer(200, { ok: true, receipt });
    } catch (error) {
      if (error instanceof HostedContentError && stage !== "record") return failure(STATUS[error.code] ?? 400, error.code, error.message);
      if (stage === "record") return failure(500, "record-failed", "The publish applied, but recording it failed. Send the same publish again to complete the record.");
      return failure(500, "unavailable", stage === "apply" ? "The publish failed with an unknown outcome. Send the same publish again: it reports already-applied if it was written." : "Planning failed; nothing was written.");
    }
  };
}
