// One Entry's AI proposal, from asking for it to undoing it.

import { signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { ContentEntryRecord, ContentEntryRef } from "../../content";
import { EditorialError, sameEditorialValue, type ContentAiPrepareResult, type ContentAiProposal, type EditorialReceipt, type RemoteContentAi } from "../../content/editorial";

/**
 * `applied` and `undone` come from the backend's receipts, so a reload or
 * restart reads them back rather than trusting memory. `render` is the
 * rendered-candidate approval: only an acknowledgement for the current token
 * and the proposal's exact digest makes a fresh Apply available.
 */
export interface ContentAiSession {
  readonly result: ContentAiPrepareResult;
  readonly applied: EditorialReceipt | null;
  readonly undone: EditorialReceipt | null;
  readonly recovered: "apply" | "undo" | null;
  readonly restored: boolean;
  readonly pending: "applying" | "undoing" | null;
  readonly render: { readonly token: number; readonly status: "rendering" | "ready" | "failed" | "blocked"; readonly digest: string | null; readonly message: string };
}

export interface EntryAi {
  readonly ref: ContentEntryRef;
  readonly contentAi: RemoteContentAi;
  readonly session: ReadonlySignal<ContentAiSession | null>;
  /** Asks for a proposal against the saved values; nothing is written. */
  prepare(instruction: string): Promise<ContentAiPrepareResult>;
  discard(): void;
  /** Reads back the proposal this browser last asked for, with whatever became of it. No model is called. */
  restore(): Promise<boolean>;
  /** A candidate starts rendering; any earlier acknowledgement stops counting. */
  beginCandidateRender(proposalId: string): number;
  /** Only the current token can approve, and only for the proposal's exact candidate. */
  recordCandidateRender(token: number, proposalId: string, outcome: { status: "ready"; digest: string } | { status: "failed" | "blocked"; message: string }): void;
  /**
   * Applies or undoes the proposal, then loads what is stored. A fresh Apply
   * needs the current candidate rendered and the Entry unchanged since the
   * proposal was made; one the backend already committed is recovered instead.
   */
  run(action: "apply" | "undo", proposalId: string): Promise<EditorialReceipt>;
}

export interface EntryAiOptions {
  readonly contentAi: RemoteContentAi;
  readonly ref: ContentEntryRef;
  /** The Entry as it is saved now. */
  entry(): ContentEntryRecord | undefined;
  reload(): Promise<unknown>;
}

export function createEntryAi({ contentAi, ref, entry, reload }: EntryAiOptions): EntryAi {
  const session = signal<ContentAiSession | null>(null);
  let renderToken = 0;
  const started = (result: ContentAiPrepareResult): ContentAiSession =>
    ({ result, applied: null, undone: null, recovered: null, restored: false, pending: null, render: { token: ++renderToken, status: "rendering", digest: null, message: "" } });
  const proposalOf = (current: ContentAiSession | null, proposalId: string) => (current?.result.status === "proposed" && current.result.proposal.id === proposalId ? current.result.proposal : null);
  const update = (proposalId: string, change: (current: ContentAiSession) => ContentAiSession) => {
    const current = session.value;
    if (!current || !proposalOf(current, proposalId)) return;
    const next = change(current);
    if (next !== current) session.value = next;
  };

  return {
    ref, contentAi, session,
    async prepare(instruction) {
      const result = await contentAi.prepare({ entry: ref, instruction });
      session.value = started(result);
      writeReference(ref, result.status === "proposed" ? result.proposal.id : null);
      return result;
    },
    discard() {
      writeReference(ref, null);
      session.value = null;
    },
    async restore() {
      if (session.value) return false;
      const proposalId = readReference(ref);
      if (!proposalId) return false;
      let operation;
      try { operation = await contentAi.read({ proposalId }); }
      catch (error) {
        // Only a proposal this backend no longer knows is forgotten; a transient failure keeps the reference for the next reload.
        if (error instanceof EditorialError && (error.code === "not-found" || error.code === "invalid-request")) writeReference(ref, null);
        return false;
      }
      if (session.value) return false;
      session.value = { ...started({ status: "proposed", proposal: operation.proposal }), applied: operation.applied, undone: operation.undone, recovered: operation.undone ? "undo" : operation.applied ? "apply" : null, restored: true };
      return true;
    },
    beginCandidateRender(proposalId) {
      const token = ++renderToken;
      update(proposalId, (current) => ({ ...current, render: { token, status: "rendering", digest: null, message: "" } }));
      return token;
    },
    recordCandidateRender(token, proposalId, outcome) {
      update(proposalId, (current) => {
        if (current.render.token !== token) return current;
        if (outcome.status !== "ready") return { ...current, render: { token, status: outcome.status, digest: null, message: outcome.message } };
        if (outcome.digest !== proposalOf(current, proposalId)?.candidateDigest) return { ...current, render: { token, status: "failed", digest: null, message: "The rendered page does not show this proposal." } };
        return { ...current, render: { token, status: "ready", digest: outcome.digest, message: "" } };
      });
    },
    async run(action, proposalId) {
      const current = session.value;
      const proposal = proposalOf(current, proposalId);
      if (!current || !proposal) throw new Error("This proposal is no longer open. Ask for it again.");
      update(proposalId, (value) => ({ ...value, pending: action === "apply" ? "applying" : "undoing" }));
      try {
        let outcome;
        if (action === "undo") outcome = await contentAi.undo({ proposalId });
        else if (current.render.status === "ready" && current.render.digest === proposal.candidateDigest && !aiProposalStale(entry(), proposal)) outcome = await contentAi.apply({ proposalId, renderedCandidate: proposal.candidateDigest });
        else {
          // Without an approved render only a recovery is possible: ask the backend whether this Apply already committed.
          const committed = (await contentAi.read({ proposalId })).applied;
          if (!committed) throw new Error(aiProposalStale(entry(), proposal) ? "The entry changed after this proposal was made. Ask for it again." : "The proposal has to be shown on its page before it can be applied.");
          outcome = { receipt: committed, recovered: true };
        }
        await reload();
        update(proposalId, (value) => ({ ...value, pending: null, recovered: outcome.recovered ? action : null, ...(action === "apply" ? { applied: outcome.receipt } : { undone: outcome.receipt }) }));
        return outcome.receipt;
      } catch (error) {
        update(proposalId, (value) => ({ ...value, pending: null }));
        throw error;
      }
    },
  };
}

/**
 * True once the Entry no longer holds the values the proposal was prepared
 * from: the candidate with each proposed field put back to its prior value.
 */
export function aiProposalStale(entry: ContentEntryRecord | undefined, proposal: ContentAiProposal): boolean {
  if (!entry || entry.id !== proposal.entry.recordId) return true;
  const base: Record<string, unknown> = { ...proposal.candidate };
  for (const difference of proposal.differences) {
    if (difference.before === undefined) delete base[difference.fieldId]; else base[difference.fieldId] = difference.before;
  }
  return !sameEditorialValue(entry.values, base);
}

/** Per-browser pointer to the last proposal for an Entry, so its outcome survives a reload. */
const referenceKey = (ref: ContentEntryRef) => `zudo-composer.content-ai.${ref.providerId}/${ref.modelId}/${ref.recordId}`;
function readReference(ref: ContentEntryRef): string | null {
  try { const value = JSON.parse(globalThis.localStorage?.getItem(referenceKey(ref)) ?? "null") as { proposalId?: unknown } | null; return typeof value?.proposalId === "string" ? value.proposalId : null; } catch { return null; }
}
function writeReference(ref: ContentEntryRef, proposalId: string | null): void {
  try {
    if (proposalId) globalThis.localStorage?.setItem(referenceKey(ref), JSON.stringify({ proposalId }));
    else globalThis.localStorage?.removeItem(referenceKey(ref));
  } catch { /* Storage is a convenience; the proposal itself is durable on the server. */ }
}
