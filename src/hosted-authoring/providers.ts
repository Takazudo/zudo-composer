// The hosted counterpart of the dev server's domain file-provider endpoints: the Composer app's own Content, Mapping
// and Sitemap browser providers talk to it unchanged, with the same headers, operations and `{ok}` envelopes, while the
// records live in the hosted authoring workspace on D1. The app runs one workspace here; structure (models, Mapping,
// Sitemap) stays code-owned, so only Entry values are written. Portable: no Node, filesystem or credentials.
import { ContentPersistenceError } from "../content/library/types";
import { createNativeContentEditorial, siteRefusal, type NativePublishedContent } from "../content/editorial";
import { EditorialError } from "../content/editorial/types";
import type { ContentValidationModule } from "../content/validation";
import { contentTokenOf, TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import { CONTENT_META_RECORD_ID } from "../content/storage/filesystem/types";
import { MappingPersistenceError } from "../mapping/model/types";
import { TransactionalMappingStore } from "../mapping/storage/filesystem/transactional-store";
import { SitemapPersistenceError } from "../sitemapper/library/types";
import { TransactionalSitemapStore } from "../sitemapper/storage/filesystem/transactional-store";
import {
  FILE_PROVIDER_MAX_BODY_BYTES,
  FILE_PROVIDER_OPERATION_HEADER,
  FILE_PROVIDER_WORKSPACE_HEADER,
} from "../shared/file-provider/protocol";
import type { RecordTransactionStorage } from "../shared/record-transaction-storage";
import { HostedAuthoringError, type HostedAuthoringStore } from "./store";
import { republishableEntry, restoredEntry, trashableEntry, unpublishableEntry } from "../site-project/source-entries";
import type { SiteProject } from "../site-project/model/types";

/** The wire domains, and the authoring-store domain each one's records live in. */
export const HOSTED_PROVIDER_DOMAINS = Object.freeze({ content: "content", mapping: "mapping", sitemapper: "sitemap" } as const);
export type HostedProviderDomain = keyof typeof HOSTED_PROVIDER_DOMAINS;

// The stores validate every argument themselves, exactly as behind the dev server's endpoints.
const field = (payload: unknown, key: string): never => (payload === null || typeof payload !== "object" ? undefined : (payload as Record<string, unknown>)[key]) as never;
type RecordStore = TransactionalMappingStore | TransactionalSitemapStore;

const CONTENT_OPERATIONS: Record<string, (store: TransactionalContentStore, payload: unknown) => unknown> = {
  "read-all": (store) => store.readAll(),
  transact: (store, payload) => store.transact(payload as never),
  "list-models": (store) => store.listModels(),
  "get-model": (store, payload) => store.getModel(field(payload, "id")),
  "count-entries": (store, payload) => store.countEntries(field(payload, "modelId")),
  "get-entry": (store, payload) => store.getEntry(field(payload, "id")),
  "page-entries": (store, payload) => store.pageEntries(field(payload, "modelId"), field(payload, "options") ?? {}),
  "scan-entries": (store, payload) => store.scanEntries(field(payload, "modelId")),
  "put-entry": (store, payload) => store.putEntry(field(payload, "record")),
  "delete-entry": (store, payload) => store.deleteEntry(field(payload, "id")),
  initialize: (store) => store.initialize(),
  // Content-AI has no model here: say so, so the editor hides it instead of reporting a failure.
  "content-ai-status": () => ({ ok: true, value: { configured: false } }),
};
/** Whether Content changed since a read. Every open editor asks this twice a minute, so it is answered from one record. */
const CONTENT_TOKEN_OPERATION = "mutation-token";
const RECORD_OPERATIONS: Record<string, (store: RecordStore, payload: unknown) => unknown> = {
  list: (store) => store.list(),
  "read-all": (store) => store.readAll(),
  snapshot: (store) => store.snapshot(),
  get: (store, payload) => store.get(field(payload, "id")),
  initialize: (store) => store.initialize(),
};
/** Taking an Entry offline, into the trash and back: the same rules and wire names as the local source-host editor. */
const LIFECYCLE_OPERATIONS = ["editorial-unpublish", "editorial-republish", "editorial-trash", "editorial-trash-list", "editorial-trash-restore"];
const EDITORIAL_OPERATIONS = ["editorial-read", "editorial-fields", "editorial-revisions", "editorial-revision", "editorial-compare", "editorial-validate", "editorial-check", "editorial-save", "editorial-restore", "editorial-publication", "editorial-operation"];
/** The only operations that write: Entry values. Models, Mapping and Sitemap are code-owned, so they are never offered. */
export const HOSTED_PROVIDER_WRITES: ReadonlySet<string> = new Set(["transact", "put-entry", "delete-entry", "editorial-save", "editorial-restore", "editorial-unpublish", "editorial-republish", "editorial-trash", "editorial-trash-restore"]);
const OPERATIONS: Record<HostedProviderDomain, ReadonlySet<string>> = {
  content: new Set([CONTENT_TOKEN_OPERATION, ...Object.keys(CONTENT_OPERATIONS), ...EDITORIAL_OPERATIONS, ...LIFECYCLE_OPERATIONS]),
  mapping: new Set(Object.keys(RECORD_OPERATIONS)),
  sitemapper: new Set(Object.keys(RECORD_OPERATIONS)),
};

/** Whether `operation` is served on this wire domain, and whether it writes. Undefined: not served. */
export function hostedProviderAction(domain: string, operation: string | null): "read" | "write" | undefined {
  if (!Object.hasOwn(OPERATIONS, domain) || !operation || !OPERATIONS[domain as HostedProviderDomain].has(operation)) return undefined;
  return HOSTED_PROVIDER_WRITES.has(operation) ? "write" : "read";
}

/**
 * One authoring domain as the stores' record seam. A commit plans on a fresh read and is applied only while the
 * domain is still at that read; a write that lands in between is retried on the newer read. An explicit expected
 * token that no longer matches is a conflict, never retried.
 */
export function authoringRecordTransactions(store: HostedAuthoringStore, domain: string, retries = 3): RecordTransactionStorage {
  return {
    root: `hosted-authoring:${domain}`,
    snapshot: () => store.snapshot(domain),
    async mutationToken() { return (await store.head(domain)).mutationToken; },
    async commit(plan, { expectedMutationToken, signal } = {}) {
      for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        const fresh = await store.snapshot(domain);
        if (expectedMutationToken !== undefined && expectedMutationToken !== fresh.mutationToken) {
          throw new HostedAuthoringError("conflict", "The workspace changed since it was read. Re-read and retry.");
        }
        const next = await plan(structuredClone(fresh));
        const before = new Map(fresh.records.map(record => [record.id, record.json]));
        const after = new Set(next.records.map(record => record.id));
        const upserts = next.records.filter(record => before.get(record.id) !== record.json);
        const deletes = fresh.records.filter(record => !after.has(record.id)).map(record => record.id);
        if (!upserts.length && !deletes.length) return next.result;
        try {
          await store.commit(domain, { expectedMutationToken: fresh.mutationToken, upserts, deletes });
          return next.result;
        } catch (error) {
          if (!(error instanceof HostedAuthoringError && error.code === "conflict") || expectedMutationToken !== undefined || attempt >= retries) throw error;
        }
      }
    },
  };
}

/** The stores read their records on opening and again for the question itself; within a request that is one read, until it writes. */
function readOnce(records: RecordTransactionStorage): RecordTransactionStorage {
  let read: ReturnType<RecordTransactionStorage["snapshot"]> | undefined;
  const snapshot = () => (read ??= records.snapshot());
  return {
    root: records.root,
    snapshot,
    mutationToken: async () => (await snapshot()).mutationToken,
    async commit(plan, options) {
      try { return await records.commit(plan, options); } finally { read = undefined; }
    },
  };
}

export interface HostedProviderRequest {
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

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const STATUS: Record<string, number> = { validation: 422, "unsupported-version": 422, blocked: 409, conflict: 409, "recovery-required": 409, "commit-uncertain": 409, "not-found": 404, unavailable: 503, "read-failed": 503, "write-failed": 500, "transaction-failed": 500 };
const DOMAIN_ERRORS: Record<HostedProviderDomain, abstract new (...args: never[]) => Error> = { content: ContentPersistenceError, mapping: MappingPersistenceError, sitemapper: SitemapPersistenceError };

function wireError(domain: HostedProviderDomain, operation: string, error: unknown): Response {
  if (error instanceof DOMAIN_ERRORS[domain]) {
    const { code, message, details, operation: own } = error as Error & { code?: unknown; details?: unknown; operation?: unknown };
    const wireCode = typeof code === "string" ? code : "unknown";
    return json(STATUS[wireCode] ?? 500, { ok: false, error: { domain, operation: typeof own === "string" ? own : operation, code: wireCode, message: String(message), ...(details === undefined ? {} : { details }) } });
  }
  if (error instanceof HostedAuthoringError) {
    const code = error.code === "conflict" ? "conflict" : error.code === "invalid" ? "validation" : "unavailable";
    return json(STATUS[code] ?? 503, { ok: false, error: { domain, operation, code, message: error.message } });
  }
  return json(500, { ok: false, error: { domain, operation, code: "unknown", message: `The hosted ${domain} provider failed unexpectedly. Retry, or reload the workspace.` } });
}
const refuse = (status: number, domain: string, operation: string, code: string, message: string) => json(status, { ok: false, error: { domain, operation, code, message } });

/** Answers one provider request. The caller has already checked the session and the action `hostedProviderAction` names. */
export async function handleHostedProviderRequest(input: HostedProviderRequest): Promise<Response> {
  const { request } = input;
  const operation = request.headers.get(FILE_PROVIDER_OPERATION_HEADER) ?? "";
  if (!Object.hasOwn(HOSTED_PROVIDER_DOMAINS, input.domain)) return refuse(404, input.domain, operation, "not-found", "No such provider.");
  const domain = input.domain as HostedProviderDomain;
  if (request.method !== "POST") return refuse(405, domain, operation, "invalid-request", "Provider requests are POST.");
  // A JSON content type cannot be sent by a cross-site form, so it doubles as the CSRF check for cookie sessions.
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return refuse(400, domain, operation, "invalid-request", "Send JSON with Content-Type: application/json.");
  if (request.headers.get(FILE_PROVIDER_WORKSPACE_HEADER) !== input.workspaceId) return refuse(400, domain, operation, "invalid-request", `A valid ${domain} workspace header is required.`);
  const action = hostedProviderAction(domain, operation);
  if (!action) return refuse(403, domain, operation, "blocked", "This operation is not offered here: models, Mapping and Sitemap are owned by the site's code.");
  const limit = input.maxBodyBytes ?? FILE_PROVIDER_MAX_BODY_BYTES;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > limit) return refuse(413, domain, operation, "body-too-large", `Request body exceeds the ${limit}-byte limit.`);
  let payload: unknown;
  try { payload = text === "" ? undefined : JSON.parse(text); } catch { return refuse(400, domain, operation, "malformed-json", "Request body is not valid JSON."); }

  const provenance = { actor: { id: input.actorId }, source: "hosted-authoring" };
  try {
    const records = readOnce(authoringRecordTransactions(input.store, HOSTED_PROVIDER_DOMAINS[domain]));
    let result: unknown;
    if (domain === "content" && operation === CONTENT_TOKEN_OPERATION) {
      result = contentTokenOf(await input.store.record(HOSTED_PROVIDER_DOMAINS.content, CONTENT_META_RECORD_ID));
    } else if (domain === "content") {
      const { validateContentField } = input;
      const store = await TransactionalContentStore.fromRecords(records, undefined, provenance, validateContentField && { validateContentField });
      result = EDITORIAL_OPERATIONS.includes(operation)
        ? await editorial(store, operation, payload, provenance, input.readPublished)
        : LIFECYCLE_OPERATIONS.includes(operation)
          ? await lifecycle(store, operation, payload, input)
          : await CONTENT_OPERATIONS[operation]!(store, payload);
    } else {
      const store = domain === "mapping" ? await TransactionalMappingStore.fromRecords(records) : await TransactionalSitemapStore.fromRecords(records);
      result = await RECORD_OPERATIONS[operation]!(store, payload);
    }
    return json(200, { ok: true, result: result === undefined ? null : result });
  } catch (error) {
    return wireError(domain, operation, error);
  }
}

async function editorial(store: TransactionalContentStore, operation: string, payload: unknown, provenance: { actor: { id: string }; source: string }, readPublished: HostedProviderRequest["readPublished"]) {
  const boundary = createNativeContentEditorial({
    store, provenance,
    readPublished: async () => {
      const published = await readPublished?.();
      return published ? { ...published, fence: await store.activationFence() } : null;
    },
  });
  const request = (payload ?? {}) as never;
  try {
    switch (operation) {
      case "editorial-read": return { ok: true, value: await boundary.readEntry(request) };
      case "editorial-fields": return { ok: true, value: await boundary.readFields(request) };
      case "editorial-revisions": return { ok: true, value: await boundary.listRevisions(request) };
      case "editorial-revision": return { ok: true, value: await boundary.readRevision(request) };
      case "editorial-compare": return { ok: true, value: await boundary.compare(request) };
      case "editorial-validate": return { ok: true, value: await boundary.validateFields(request) };
      case "editorial-check": return { ok: true, value: await boundary.checkValues!(request) };
      case "editorial-save": return { ok: true, value: await boundary.saveFields(request) };
      case "editorial-restore": return { ok: true, value: await boundary.restoreRevision(request) };
      case "editorial-publication": return { ok: true, value: await boundary.publicationStatus() };
      default: return { ok: true, value: await boundary.readOperation(request) };
    }
  } catch (error) {
    if (!(error instanceof EditorialError)) throw error;
    return { ok: false, error: { code: error.code, message: error.message, diagnostics: error.diagnostics } };
  }
}

// The code's project with this workspace's Content in place of its own; the code names its provider differently, so its
// references are renamed to the workspace provider first.
export async function workspaceProject(store: TransactionalContentStore, sourceProject: HostedProviderRequest["sourceProject"]): Promise<SiteProject> {
  const { models, entries } = await store.readAll();
  const code = sourceProject ? structuredClone(await sourceProject()) : undefined;
  const codeProviderId = code?.providers.content[0]?.id;
  const structure = code && codeProviderId && codeProviderId !== store.provider.id ? renameProvider(code, codeProviderId, store.provider.id) : code;
  return {
    ...(structure ?? {}),
    providers: {
      ...(structure?.providers ?? { compositions: [], mappings: [], sitemaps: [] }),
      content: [{ id: store.provider.id, models: [...models], entries: [...entries] }],
    },
    collectionAttachments: structure?.collectionAttachments ?? [],
  } as SiteProject;
}
function renameProvider<T>(value: T, from: string, to: string): T {
  if (Array.isArray(value)) return value.map(item => renameProvider(item, from, to)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "providerId" && item === from ? to : renameProvider(item, from, to)])) as T;
}

async function lifecycle(store: TransactionalContentStore, operation: string, payload: unknown, input: HostedProviderRequest) {
  const request = (payload ?? {}) as never;
  // `decide` checks the Entry's own generation, so a write to any other one in between only asks for another look.
  const change = async (decide: (project: SiteProject) => Parameters<TransactionalContentStore["transact"]>[0]["operations"][number], retries = 3) => {
    for (let attempt = 0; ; attempt++) {
      const { mutationToken } = await store.readAll();
      const step = decide(await workspaceProject(store, input.sourceProject));
      try {
        await store.transact({ expectedMutationToken: mutationToken, operations: [step] });
        return;
      } catch (error) {
        if (!(error instanceof ContentPersistenceError && error.code === "conflict") || attempt >= retries) throw error;
      }
    }
  };
  try {
    switch (operation) {
      case "editorial-unpublish": {
        let id = "";
        await change(project => ({ kind: "unpublish-entry", id: (id = unpublishableEntry(project, request).id) }));
        return { ok: true, value: { id, lifecycle: "draft" } };
      }
      case "editorial-republish": {
        let id = "";
        await change(project => ({ kind: "publish-entry", id: (id = republishableEntry(project, request).id) }));
        return { ok: true, value: { id, lifecycle: "published" } };
      }
      case "editorial-trash": {
        let id = "";
        await change(project => ({ kind: "delete-entry", id: (id = trashableEntry(project, request).id) }));
        return { ok: true, value: { id } };
      }
      case "editorial-trash-list": {
        const modelId = field(payload, "modelId") as unknown;
        if (typeof modelId !== "string" || !modelId) throw new EditorialError("invalid-request", "Choose a content type.");
        return { ok: true, value: (await store.listRemovedEntries(modelId)).map(revision => ({ recordId: revision.entry.recordId, revisionId: revision.id, values: revision.values, editedAt: revision.createdAt })) };
      }
      default: {
        const { entry } = request as { entry?: { modelId?: unknown } };
        const removed = typeof entry?.modelId === "string" ? await store.listRemovedEntries(entry.modelId) : [];
        const createLimits = await input.createLimits?.();
        let id = "";
        try {
          await change(project => { const record = restoredEntry(project, request, removed, createLimits); id = record.id; return { kind: "put-entry", record }; });
        } catch (error) {
          if (error instanceof ContentPersistenceError && error.code === "validation" && !error.issues.length) throw new EditorialError("invalid-value", `The entry no longer fits its content type: ${error.message}`);
          throw error;
        }
        return { ok: true, value: { id, lifecycle: "draft" } };
      }
    }
  } catch (cause) {
    const error = siteRefusal(cause) ?? cause;
    if (!(error instanceof EditorialError)) throw error;
    return { ok: false, error: { code: error.code, message: error.message, diagnostics: error.diagnostics } };
  }
}
