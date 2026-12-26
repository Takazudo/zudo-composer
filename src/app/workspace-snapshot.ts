import type { WorkspaceSaveRegistry, WorkspaceSaveFailure } from "./workspace-sessions";

export type WorkspaceToken = string | number;
export interface WorkspaceSnapshotSource<T = unknown> {
  id: string;
  token(): Promise<WorkspaceToken>;
  read(): Promise<{ mutationToken: WorkspaceToken; value: T }>;
}
export interface WorkspaceCapture {
  workspaceId: string;
  sessionGeneration: number;
  tokens: Readonly<Record<string, WorkspaceToken>>;
  values: Readonly<Record<string, unknown>>;
}
export type WorkspaceCaptureOutcome =
  | { status: "ready"; capture: WorkspaceCapture }
  | { status: "changed"; sources: readonly string[] }
  | { status: "unavailable"; source: string; error: Error }
  | { status: "save-failed"; failures: readonly WorkspaceSaveFailure[] };

interface WorkspaceReading {
  status: "read";
  tokens: Readonly<Record<string, WorkspaceToken>>;
  values: Readonly<Record<string, unknown>>;
  /** The sources that were written while the others were read. */
  changed: readonly string[];
}

/**
 * Reads every source once, one after another. One that still has its token after the last read held its value at the
 * moment of that read; when none has changed, all of them held these values together at that moment.
 */
export async function readWorkspaceSources(sources: readonly WorkspaceSnapshotSource[]): Promise<WorkspaceReading | { status: "unavailable"; source: string; error: Error }> {
  const tokens: Record<string, WorkspaceToken> = {}, values: Record<string, unknown> = {}, changed: string[] = [];
  let current = "workspace";
  try {
    for (const source of sources) {
      current = source.id;
      const { mutationToken, value } = await source.read();
      tokens[source.id] = mutationToken;
      values[source.id] = value;
    }
    for (const source of sources.slice(0, -1)) {
      current = source.id;
      if (await source.token() !== tokens[source.id]) changed.push(source.id);
    }
    return { status: "read", tokens, values, changed };
  } catch (cause) {
    return { status: "unavailable", source: current, error: cause instanceof Error ? cause : new Error("Snapshot read failed.", { cause }) };
  }
}

/** Saves what is still being edited, then reads every source until all of them held still together. */
export async function captureWorkspaceSnapshot(workspaceId: string, sessions: WorkspaceSaveRegistry, sources: readonly WorkspaceSnapshotSource[], maxAttempts = 3): Promise<WorkspaceCaptureOutcome> {
  let changed: string[] = [];
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const flushed = await sessions.flush();
    if (flushed.status === "failed") return { status: "save-failed", failures: flushed.failures };
    if (flushed.status === "changed") return { status: "changed", sources: ["editor-sessions"] };
    const reading = await readWorkspaceSources(sources);
    if (reading.status === "unavailable") return reading;
    changed = [...reading.changed];
    if (sessions.generation !== flushed.generation) changed.push("editor-sessions");
    if (!changed.length) return { status: "ready", capture: { workspaceId, sessionGeneration: flushed.generation, tokens: reading.tokens, values: reading.values } };
  }
  return { status: "changed", sources: changed };
}

export async function checkWorkspaceCapture(capture: WorkspaceCapture, workspaceId: string, sessions: WorkspaceSaveRegistry, sources: readonly WorkspaceSnapshotSource[]): Promise<boolean> {
  if (capture.workspaceId !== workspaceId || capture.sessionGeneration !== sessions.generation || sources.length !== Object.keys(capture.tokens).length) return false;
  for (const source of sources) if (await source.token() !== capture.tokens[source.id]) return false;
  return capture.sessionGeneration === sessions.generation;
}
