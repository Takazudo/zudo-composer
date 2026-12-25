// The browser half of the native editorial boundary: every method is one
// request to the dev server, which answers it with the same native adapter the
// scenario tests run.
import type { ContentAiStatus, ContentAiWireOperation } from "./ai-operations";
import { EditorialError, type ContentEditorialBoundary, type EditorialErrorCode, type EditorialFieldDiagnostic } from "./types";

export type EditorialWireOperation =
  | "editorial-read" | "editorial-fields" | "editorial-revisions" | "editorial-revision" | "editorial-compare"
  | "editorial-validate" | "editorial-check" | "editorial-save" | "editorial-restore" | "editorial-unpublish" | "editorial-republish" | "editorial-trash" | "editorial-trash-list" | "editorial-trash-restore" | "editorial-publication" | "editorial-operation";
export type EditorialWireCall = (operation: EditorialWireOperation, payload: unknown) => Promise<unknown>;

const CODES: readonly EditorialErrorCode[] = ["invalid-request", "not-found", "forbidden", "invalid-value", "revision-conflict", "operation-key-reuse", "restore-incompatible", "configuration-required", "unavailable"];

export function unwrapEditorial<T>(result: unknown): T {
  if (result && typeof result === "object" && "ok" in result) {
    if (result.ok === true && "value" in result) return result.value as T;
    const error = (result as { error?: { code?: unknown; message?: unknown; diagnostics?: unknown } }).error;
    if (error && typeof error.message === "string") {
      const code = CODES.includes(error.code as EditorialErrorCode) ? error.code as EditorialErrorCode : "unavailable";
      const diagnostics = Array.isArray(error.diagnostics) ? error.diagnostics.filter((item): item is EditorialFieldDiagnostic => !!item && typeof item === "object" && typeof (item as EditorialFieldDiagnostic).fieldId === "string") : [];
      throw new EditorialError(code, error.message, diagnostics);
    }
  }
  throw new EditorialError("unavailable", "The server's answer could not be read. Reload this page, then try again.");
}

export function createRemoteContentEditorial(call: EditorialWireCall): ContentEditorialBoundary {
  const send = async <T>(operation: EditorialWireOperation, payload: unknown = {}): Promise<T> => unwrapEditorial<T>(await call(operation, payload));
  return {
    backend: "native",
    readEntry: (query) => send("editorial-read", query),
    readFields: (query) => send("editorial-fields", query),
    listRevisions: (query) => send("editorial-revisions", query),
    readRevision: (query) => send("editorial-revision", query),
    compare: (query) => send("editorial-compare", query),
    validateFields: (request) => send("editorial-validate", request),
    checkValues: (request) => send("editorial-check", request),
    saveFields: (request) => send("editorial-save", request),
    restoreRevision: (request) => send("editorial-restore", request),
    publicationStatus: () => send("editorial-publication"),
    readOperation: (query) => send("editorial-operation", query),
  };
}

export interface RemoteContentAi {
  status(): Promise<ContentAiStatus>;
  scope(entry: import("../model").ContentEntryRef): Promise<import("./types").EditorialField[]>;
  prepare(request: { entry: import("../model").ContentEntryRef; instruction: string }): Promise<import("./ai").ContentAiPrepareResult>;
  read(request: { proposalId: string }): Promise<import("./ai").ContentAiOperation>;
  apply(request: { proposalId: string; renderedCandidate?: string }): Promise<import("./ai").ContentAiOutcome>;
  undo(request: { proposalId: string }): Promise<import("./ai").ContentAiOutcome>;
}

/** The browser half of Content-AI. Provenance and the proposer stay on the server. */
export function createRemoteContentAi(call: (operation: ContentAiWireOperation, payload: unknown) => Promise<unknown>): RemoteContentAi {
  const send = async <T>(operation: ContentAiWireOperation, payload: unknown = {}): Promise<T> => unwrapEditorial<T>(await call(operation, payload));
  return {
    status: () => send("content-ai-status"),
    scope: (entry) => send("content-ai-scope", { entry }),
    prepare: (request) => send("content-ai-prepare", request),
    read: (request) => send("content-ai-read", request),
    apply: (request) => send("content-ai-apply", request),
    undo: (request) => send("content-ai-undo", request),
  };
}
