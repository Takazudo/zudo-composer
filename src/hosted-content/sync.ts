// Reviewed incremental publish from a local Composer workspace to an existing Hosted Content store (e.g. D1).
// The local workspace is the only editor; the store is its published copy. Planning is read-only and produces a plan
// with a digest for a person to review. Applying recomputes the plan, writes only with that exact digest, and commits
// only on top of the store head the plan was made against, so any write in between refuses. It never creates or
// seeds a store: the first copy is the host's one-way migration. Portable: no Node, filesystem or credentials.
import { buildContentGraphIndex } from "../content/library/graph";
import { diagnoseContentEntryCompleteness } from "../content/library/helpers";
import { canonicalSerialize } from "./canonical";
import { sameValue } from "./validation";
import { HostedContentError, incompleteEntriesMessage, stateIdentity } from "./types";
import type { ContentEntryRecord, ContentEntryRef, HostedHead, HostedIdentities, HostedProvider, HostedRevision, HostedState, HostedStateIdentity, HostedStorage } from "./types";

/** The receipt actor for publishes; the receipt key is the approved plan digest, so a retried apply is recognized. */
export const COMPOSER_PUBLISH_ACTOR = "composer-publish";

export interface ComposerPublishSource {
  /** Where the values come from, shown to the reviewer: e.g. `{ kind: "native-workspace", id, captureDigest }`. */
  origin: { kind: string; id: string; captureDigest: string };
  /** The host commit the workspace content belongs to. */
  gitSha: string;
  /** The host's hosted definition identity for these providers. */
  definition: string;
  /** The complete content to publish; Entries missing here are removed from the store. */
  providers: HostedProvider[];
  /** Optional: the store baseline this workspace last published or migrated from. Planning refuses when the store has moved since. */
  basedOn?: HostedIdentities["baseline"];
}
export interface ComposerPublishEntryChange {
  entry: ContentEntryRef;
  change: "added" | "changed" | "removed";
  /** Field ids whose values differ (every field for added and removed Entries). */
  fields: string[];
  lifecycle?: { from: ContentEntryRecord["lifecycle"] | null; to: ContentEntryRecord["lifecycle"] | null };
}
export interface ComposerPublishPlan {
  schemaVersion: 1;
  origin: ComposerPublishSource["origin"];
  /** The exact store head this plan applies on top of. */
  target: { headVersion: string; baseline: HostedIdentities["baseline"]; definition: string; integrationFence: number };
  next: { baseline: HostedIdentities["baseline"]; definition: string };
  models: { added: string[]; changed: string[]; removed: string[] };
  entries: ComposerPublishEntryChange[];
  counts: { added: number; changed: number; removed: number; unchanged: number };
  /** True when nothing would change; apply then writes nothing. */
  upToDate: boolean;
  /** Present only with `supersedeStoreDrafts`: the store-side drafts and pending changes this publish drops. */
  supersededStoreDrafts?: string[];
  digest: string;
}
export interface ComposerPublishOptions {
  storage: HostedStorage;
  /**
   * Replace drafts and pending unpublish/remove changes that were made in the store itself instead of refusing. Only
   * for a host whose store has no editor of its own any more, so those drafts can never be published or cleared there.
   * The plan names them, so the reviewed digest covers what is dropped. A running publication still refuses.
   */
  supersedeStoreDrafts?: boolean;
  /** Hex digest of a string, e.g. SHA-256. */
  digest(value: string): Promise<string>;
  /** Host validation of the complete content (definition, references, contentValidation); throw to refuse. */
  validate?(providers: HostedProvider[]): void | Promise<void>;
}
export interface ComposerPublishApplyOptions extends ComposerPublishOptions {
  createId(): string;
  now(): string;
  /** Trusted label recorded on the revisions this publish writes. Defaults to "composer-publish". */
  source?: string;
  /** The person who reviewed the plan, recorded on its revisions. */
  actorId?: string;
}
export type ComposerPublishResult =
  | { status: "applied"; digest: string; plan: ComposerPublishPlan; state: HostedStateIdentity; publishedBy: string | null }
  /** `publishedBy` is the member stored on the original receipt, never the retrying caller; null when none was given. */
  | { status: "already-applied"; digest: string; state: HostedStateIdentity; publishedBy: string | null }
  | { status: "up-to-date"; digest: string; plan: ComposerPublishPlan; state: HostedStateIdentity };

const copy = <T>(value: T): T => structuredClone(value);
function fail(code: ConstructorParameters<typeof HostedContentError>[0], message: string): never { throw new HostedContentError(code, message); }
const refKey = (ref: ContentEntryRef) => `${ref.providerId}\u0000${ref.modelId}\u0000${ref.recordId}`;
const byKey = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const label = (ref: ContentEntryRef) => `${ref.providerId}/${ref.modelId}/${ref.recordId}`;

function entryMap(providers: HostedProvider[]): Map<string, { ref: ContentEntryRef; entry: ContentEntryRecord }> {
  const map = new Map<string, { ref: ContentEntryRef; entry: ContentEntryRecord }>();
  for (const provider of providers) for (const entry of provider.entries) {
    const ref = { providerId: provider.providerId, modelId: entry.modelId, recordId: entry.id };
    if (map.has(refKey(ref))) fail("invalid-request", `Entry ${label(ref)} appears twice.`);
    map.set(refKey(ref), { ref, entry });
  }
  return map;
}
function modelMap(providers: HostedProvider[]): Map<string, unknown> {
  return new Map(providers.flatMap(provider => provider.models.map(model => [`${provider.providerId}/${model.id}`, model] as const)));
}
const changedFields = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(fieldId => !sameValue(before[fieldId] as never, after[fieldId] as never)).sort(byKey);

function assertSource(source: ComposerPublishSource): void {
  if (!source || typeof source !== "object" || !source.origin || typeof source.origin.kind !== "string" || typeof source.origin.id !== "string" || typeof source.origin.captureDigest !== "string"
    || typeof source.gitSha !== "string" || !source.gitSha || typeof source.definition !== "string" || !source.definition || !Array.isArray(source.providers)) {
    fail("invalid-request", "A publish source needs its origin, gitSha, definition and complete providers.");
  }
}

/**
 * Entries compared for publishing: what a visitor can tell apart (values, lifecycle, identity). `generation` and
 * `updatedAt` are the writing store's bookkeeping, restamped by seeding and saving, and never a change on their own.
 */
const publishedShape = (entry: ContentEntryRecord | undefined) => {
  if (!entry) return entry;
  const rest: Partial<ContentEntryRecord> = { ...entry };
  delete rest.generation;
  delete rest.updatedAt;
  return rest;
};
const sameEntry = (a: ContentEntryRecord | undefined, b: ContentEntryRecord | undefined) => sameValue(publishedShape(a) as never, publishedShape(b) as never);

function supersededStoreDrafts(head: HostedHead): string[] {
  const working = entryMap(head.state.providers), published = entryMap(head.baselineProviders);
  const drafts = [...new Set([...working.keys(), ...published.keys()])].filter(key => !sameEntry(working.get(key)?.entry, published.get(key)?.entry))
    .sort(byKey).map(key => `draft ${label(working.get(key)?.ref ?? published.get(key)!.ref)}`);
  const pending = (head.state.lifecycleChanges ?? []).map(item => `${item.change} ${label(item.entry)}`).sort(byKey);
  return [...drafts, ...pending];
}

/** The store must hold only published content: no hosted drafts, pending lifecycle changes or running publication. */
async function assertNotDiverged(storage: HostedStorage, head: HostedHead, supersedeStoreDrafts: boolean): Promise<void> {
  const working = entryMap(head.state.providers), published = entryMap(head.baselineProviders);
  const differing = [...new Set([...working.keys(), ...published.keys()])].filter(key => !sameEntry(working.get(key)?.entry, published.get(key)?.entry));
  if (differing.length && !supersedeStoreDrafts) {
    fail("baseline-conflict", `The store has ${differing.length} Entr${differing.length === 1 ? "y" : "ies"} edited there and never published (${differing.slice(0, 5).map(key => label(working.get(key)?.ref ?? published.get(key)!.ref)).join(", ")}). Publishing from Composer never overwrites them; nothing was written.`);
  }
  if (head.state.lifecycleChanges?.length && !supersedeStoreDrafts) fail("baseline-conflict", "The store has pending unpublish or remove changes made there; nothing was written.");
  if (head.activePublicationId) {
    const publication = await storage.readPublication(head.activePublicationId);
    if (publication && !["integrated", "deployed", "failed", "conflict"].includes(publication.status)) fail("publication-busy", "A hosted publication is still running in the store; nothing was written.");
  }
}

async function plan(source: ComposerPublishSource, options: ComposerPublishOptions, head: HostedHead): Promise<ComposerPublishPlan> {
  await assertNotDiverged(options.storage, head, options.supersedeStoreDrafts === true);
  if (source.basedOn && !sameValue(source.basedOn as never, head.state.baseline as never)) {
    fail("baseline-conflict", `The store moved since this workspace last published (store ${head.state.baseline.gitSha.slice(0, 12)}, workspace based on ${source.basedOn.gitSha.slice(0, 12)}); nothing was written.`);
  }
  // The same structural check the hosted service applies to every write: valid records, resolvable references.
  const graph = buildContentGraphIndex(source.providers.map(provider => ({ ...provider, mutationToken: 0 })));
  if (!graph.complete) fail("invalid-value", `The workspace content is not a complete, valid graph; nothing was written. ${graph.diagnostics.filter(issue => issue.code !== "incomplete").map(issue => `${issue.recordId}: ${issue.message}`).join(" ")}`.trim());
  try { await options.validate?.(copy(source.providers)); } catch (error) {
    // Name the Entries a host refusal is most likely about, so one empty Entry never reads as "the site is broken".
    // An Entry that is not published may lack anything, so it explains no refusal.
    const incomplete = source.providers.flatMap(provider => provider.entries.flatMap(entry => {
      const model = provider.models.find(item => item.id === entry.modelId);
      return model && entry.lifecycle === "published" ? diagnoseContentEntryCompleteness(model, entry) : [];
    }));
    if (!incomplete.length) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new HostedContentError("incomplete", incompleteEntriesMessage(`The host refused the content (${reason}); nothing was written. Incomplete Entries:`, incomplete), incomplete);
  }
  const before = entryMap(head.baselineProviders), after = entryMap(source.providers);
  const entries: ComposerPublishEntryChange[] = [];
  let unchanged = 0;
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort(byKey)) {
    const previous = before.get(key), next = after.get(key), ref = (next ?? previous)!.ref;
    if (previous && next && sameEntry(previous.entry, next.entry)) { unchanged++; continue; }
    const fields = changedFields(previous?.entry.values ?? {}, next?.entry.values ?? {});
    const lifecycle = previous?.entry.lifecycle !== next?.entry.lifecycle ? { lifecycle: { from: previous?.entry.lifecycle ?? null, to: next?.entry.lifecycle ?? null } } : {};
    entries.push({ entry: copy(ref), change: !previous ? "added" : !next ? "removed" : "changed", fields, ...lifecycle });
  }
  const modelsBefore = modelMap(head.baselineProviders), modelsAfter = modelMap(source.providers);
  const models = {
    added: [...modelsAfter.keys()].filter(key => !modelsBefore.has(key)).sort(byKey),
    changed: [...modelsAfter.keys()].filter(key => modelsBefore.has(key) && !sameValue(modelsBefore.get(key) as never, modelsAfter.get(key) as never)).sort(byKey),
    removed: [...modelsBefore.keys()].filter(key => !modelsAfter.has(key)).sort(byKey),
  };
  const contentDigest = await options.digest(canonicalSerialize(source.providers));
  const superseded = supersededStoreDrafts(head);
  const upToDate = !entries.length && !models.added.length && !models.changed.length && !models.removed.length && source.definition === head.state.definition && !superseded.length;
  const body = {
    schemaVersion: 1 as const, origin: copy(source.origin),
    target: { headVersion: head.version, baseline: copy(head.state.baseline), definition: head.state.definition, integrationFence: head.state.integrationFence },
    next: upToDate ? { baseline: copy(head.state.baseline), definition: head.state.definition } : { baseline: { gitSha: source.gitSha, contentDigest }, definition: source.definition },
    models, entries,
    // Drafts and pending unpublish/remove changes made in the store itself, which this publish replaces (opt-in).
    ...(superseded.length ? { supersededStoreDrafts: superseded } : {}),
    counts: { added: entries.filter(item => item.change === "added").length, changed: entries.filter(item => item.change === "changed").length, removed: entries.filter(item => item.change === "removed").length, unchanged },
    upToDate,
  };
  return { ...body, digest: await options.digest(canonicalSerialize(body)) };
}

/** Read-only: what publishing `source` would change in the store, with the digest a reviewer approves. */
export async function planComposerPublish(source: ComposerPublishSource, options: ComposerPublishOptions): Promise<ComposerPublishPlan> {
  assertSource(source);
  return plan(copy(source), options, copy(await options.storage.readHead()));
}

/**
 * Applies a reviewed plan. The plan is recomputed from the current source and store; a different digest refuses
 * (the workspace or the store changed since review). The commit is conditional on the planned head version and is
 * never retried, so a write that lands in between refuses with nothing written. A retry after an unknown outcome
 * is recognized by its receipt and reports `already-applied`.
 */
export async function applyComposerPublish(source: ComposerPublishSource, approvedDigest: string, options: ComposerPublishApplyOptions): Promise<ComposerPublishResult> {
  assertSource(source);
  if (typeof approvedDigest !== "string" || !approvedDigest) fail("invalid-request", "Applying needs the digest of the reviewed plan.");
  const receipt = await options.storage.readReceipt(COMPOSER_PUBLISH_ACTOR, approvedDigest);
  if (receipt) return { status: "already-applied", digest: approvedDigest, state: stateIdentity(receipt.result.state), publishedBy: typeof receipt.result.publishedBy === "string" && receipt.result.publishedBy ? receipt.result.publishedBy : null };
  const head = copy(await options.storage.readHead());
  const current = await plan(copy(source), options, head);
  if (current.digest !== approvedDigest) fail("baseline-conflict", `The workspace or the store changed since review (plan ${current.digest.slice(0, 12)}, approved ${approvedDigest.slice(0, 12)}); plan and review again. Nothing was written.`);
  if (current.upToDate) return { status: "up-to-date", digest: approvedDigest, plan: current, state: stateIdentity(head.state) };

  const providers = copy(source.providers), createdAt = options.now(), revisionSource = options.source ?? "composer-publish";
  const before = entryMap(head.state.providers), revisions: HostedRevision[] = [];
  for (const { entry: ref } of current.entries) {
    const next = entryMap(providers).get(refKey(ref))?.entry, previous = before.get(refKey(ref))?.entry;
    if (!next || (previous && sameValue(previous.values as never, next.values as never))) continue;
    let parent: HostedRevision | null = (await options.storage.listRevisions(ref, { limit: 1 }))[0] ?? null;
    if (!parent && previous) {
      parent = { id: options.createId(), entry: copy(ref), sequence: 1, parentId: null, values: copy(previous.values), definition: head.state.definition, createdAt, actor: null, source: revisionSource, operation: { kind: "initial", key: null } };
      revisions.push(parent);
    }
    revisions.push({ id: options.createId(), entry: copy(ref), sequence: (parent?.sequence ?? 0) + 1, parentId: parent?.id ?? null, values: copy(next.values), definition: source.definition, createdAt,
      actor: options.actorId ? { id: options.actorId } : null, source: revisionSource, operation: { kind: "composer-publish", key: approvedDigest } });
  }
  const state: HostedState = { draftRevision: options.createId(), baseline: copy(current.next.baseline), definition: current.next.definition, integrationFence: head.state.integrationFence + 1, providers };
  const version = options.createId();
  if (version === head.version) fail("configuration-required", "The host ID factory returned the current store version.");
  const committed = await options.storage.commit({
    expectedVersion: head.version,
    head: { version, state, baselineProviders: copy(providers), activePublicationId: head.activePublicationId },
    receipt: { actorId: COMPOSER_PUBLISH_ACTOR, operationKey: approvedDigest, fingerprint: approvedDigest, result: { state: stateIdentity(state), ...(options.actorId ? { publishedBy: options.actorId } : {}) } },
    ...(revisions.length ? { revisions } : {}),
  });
  if (!committed) fail("baseline-conflict", "The store changed after planning; nothing was written. Plan and review again.");
  return { status: "applied", digest: approvedDigest, plan: current, state: stateIdentity(state), publishedBy: options.actorId ?? null };
}
