import { z } from "zod";
import { createContentAiStager, type ContentAiProposalRecord } from "../content/editorial/ai";
import { fingerprint, requireMcp, type AuthoringOptions } from "./mcp-access";
import { bytes, limits, operation, prepareContent, type Operation } from "./mcp-content";
import type { ReviewPlan } from "./mcp-ledger";
import { refOf } from "./mcp-workspace";
import { id, source, page, paging, tool, type ToolContext } from "./mcp-tool";
import { HostedAuthoringError } from "./store";

const duration = 15 * 60 * 1000;
const enabled = (options: AuthoringOptions) => !!options.ledger;
const writer = (o: AuthoringOptions) => enabled(o) && !!o.workspace.commit && !!o.workspace.receipt;
const uuid = z.uuid();
const planId = { operationId: uuid, digest: source };
export const applySchema = z.strictObject({ ...planId, idempotencyKey: id });
const stage = { batchId: uuid, parts: z.int().min(1).max(250) };
const part = z.strictObject({ ...stage, source, index: z.int().min(0).max(249), operations: z.array(operation).min(1).max(25) });
type Batch = { source: string; parts: number; expires: number; chunks: Operation[][] };
const proposalId = z.string().regex(/^stage-[a-f0-9]{64}$/);
const select = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("operations"), operations: z.array(operation).min(1).max(250) }),
  z.strictObject({ kind: z.literal("batch"), ...stage, fingerprint: source }),
  z.strictObject({ kind: z.literal("proposal"), proposalId, digest: source }),
]);
async function batchKey(context: ToolContext, batchId: string) {
  return "batch-" + await fingerprint([context.auth.binding, batchId]);
}
async function proposal(context: ToolContext, id: string) {
  const record = (await context.options.ledger!.read(id))?.value as ContentAiProposalRecord | undefined;
  requireMcp(record && record.owner === context.auth.binding && record.actorId === context.auth.grant.userId && record.proposal.id === id, "not_found");
  const p = record.proposal;
  requireMcp(Date.parse(p.expiresAt) > Date.now(), "expired");
  return p;
}
export async function planDigest(plan: ReviewPlan) {
  return fingerprint({ actor: plan.actor, grantId: plan.grantId, clientId: plan.clientId, target: plan.target, scopes: plan.scopes, policy: plan.policy,
    kind: plan.kind, source: plan.source, destination: plan.destination, binding: plan.binding,
    candidate: plan.candidate, counts: plan.counts, diff: plan.diff, expires: plan.expires, id: plan.id });
}
export async function createPlan(context: ToolContext, data: Pick<ReviewPlan, "kind" | "source" | "destination" | "counts" | "diff" | "candidate">, review: boolean) {
  const { options, auth } = context;
  requireMcp(!review || (options.reviewOrigin === options.target.issuer && options.reviewerAllowed), "configuration_required");
  const plan: ReviewPlan = { ...data, target: options.target, id: crypto.randomUUID(), actor: auth.grant.userId, clientId: auth.grant.clientId,
    grantId: auth.grant.grantId, policy: auth.policy.revision, scopes: auth.scopes, binding: auth.binding, expires: Date.now() + duration,
    state: review ? "pending" : "ready", digest: "" };
  plan.digest = await planDigest(plan);
  requireMcp(bytes(plan) <= 1890000 && plan.diff.every(row => bytes(row) < 90000), "too_large");
  await context.recheck();
  requireMcp(await options.ledger!.write(plan.id, null, plan, plan.expires), "conflict");
  return describePlan(plan, {});
}
export function describePlan(plan: ReviewPlan, paging: { offset?: number; limit?: number }) {
  const { id: operationId, source, destination, counts, digest, expires, kind, state, outcome } = plan;
  const status = expires <= Date.now() && ["pending", "ready", "approved"].includes(state) ? "expired" : state;
  const diff = page(plan.diff, paging);
  while (bytes(diff.items) > 90000 && diff.items.length > 1) {
    diff.items.pop();
    diff.nextOffset = (paging.offset ?? 0) + diff.items.length;
  }
  const warnings = kind === "publish" ? ["This replaces the entire CMS projection."] : [];
  if (plan.diff.some(row => row && typeof row === "object" && Object.hasOwn(row, "superseded")))
    warnings.push("This publication discards pending changes in the destination.");
  return { operationId, kind, state: status, counts, digest, expires, source, destination, outcome, diff, warnings };
}
export async function loadPlan(context: ToolContext, id: string, digest?: string) {
  const row = await context.options.ledger!.read(id);
  const plan = row?.value as ReviewPlan | undefined;
  requireMcp(row && plan?.id === id && plan.binding === context.auth.binding && (!digest || digest === plan.digest), "not_found");
  requireMcp(await planDigest(plan) === plan.digest, "stale_source");
  return { plan, version: row.version };
}
export async function recheckReview(context: ToolContext, plan: ReviewPlan) {
  const verify = context.options.reviewerAllowed;
  if (plan.reviewer) requireMcp(verify && await verify(plan.reviewer, structuredClone(plan)));
  await context.recheck();
  requireMcp(plan.expires > Date.now(), "expired");
}
function audit(plan: ReviewPlan, state: ReviewPlan["state"], outcome: string | null) {
  const affected = ["added", "removed", "changed"].reduce((sum, key) => sum + (plan.counts[key] ?? 0), 0);
  return { recorded: Date.now(), actor: plan.actor, reviewer: plan.reviewer ?? null, scopes: plan.scopes, source: plan.source,
    digest: plan.digest, affected, state, outcome };
}
export async function claimPlan(context: ToolContext, plan: ReviewPlan, version: string, idempotencyKey: string) {
  const ledger = context.options.ledger!;
  const key = await fingerprint([plan.target, plan.actor, idempotencyKey]);
  requireMcp(plan.expires > Date.now() && (plan.state === "ready" || (plan.state === "approved" && plan.reviewer)), "review_required");
  await recheckReview(context, plan);
  const claiming = { ...plan, key, state: "applying", audit: audit(plan, "applying", null) };
  requireMcp(await ledger.write(plan.id, version, claiming, plan.expires, key), "conflict");
  return loadPlan(context, plan.id, plan.digest);
}
export async function finish(context: ToolContext, plan: ReviewPlan, version: string, state: ReviewPlan["state"], outcome: string) {
  const result = { ...plan, state, outcome, audit: audit(plan, state, outcome) };
  if (!await context.options.ledger!.write(plan.id, version, result, plan.expires)) return describePlan((await loadPlan(context, plan.id)).plan, {});
  return describePlan(result, {});
}
// A claimed operation is never submitted again. Its receipt can outlive the approval
// deadline and the host's current batch size limits. Status reads leave the ledger alone.
export async function contentOutcome(context: Pick<ToolContext, "auth" | "options">, plan: Readonly<ReviewPlan>) {
  if (plan.kind !== "content" || !plan.key || (plan.state !== "applying" && plan.state !== "unknown")) return;
  requireMcp(context.auth.has("mcp:edit") && plan.destination === context.options.target.workspaceId);
  const receipt = await context.options.workspace.receipt?.(plan.id).catch(() => null);
  if (receipt === plan.digest) return { state: "succeeded", outcome: "saved" } as const;
  if (plan.state === "applying" && (receipt != null || plan.expires <= Date.now())) return { state: "unknown", outcome: "check_receipt" } as const;
}
async function applyContent(input: z.infer<typeof applySchema>, context: ToolContext) {
  const { options } = context;
  const { plan, version } = await loadPlan(context, input.operationId, input.digest);
  requireMcp(plan.kind === "content");
  if (plan.key) {
    requireMcp(plan.key === await fingerprint([plan.target, plan.actor, input.idempotencyKey]), "key_reuse");
    const result = await contentOutcome(context, plan);
    if (!result) return describePlan(plan, {});
    await context.recheck();
    return finish(context, plan, version, result.state, result.outcome);
  }
  const { ops, forceReview } = plan.candidate as { ops: Operation[]; forceReview: boolean };
  const snapshot = await context.read(plan.source);
  const prepared = await prepareContent(context, snapshot, ops, forceReview);
  requireMcp(await fingerprint(prepared.diff) === await fingerprint(plan.diff), "stale_source");
  requireMcp(!prepared.review || plan.state === "approved", "review_required");
  const claim = await claimPlan(context, plan, version, input.idempotencyKey);
  try {
    await options.workspace.commit!(prepared.change, { id: plan.id, digest: plan.digest }, async () => {
      await recheckReview(context, plan);
    });
  } catch (error) {
    if (error instanceof HostedAuthoringError && error.code === "conflict") return finish(context, claim.plan, claim.version, "failed", "stale_source");
    if (await options.workspace.receipt!(plan.id) !== plan.digest) return finish(context, claim.plan, claim.version, "unknown", "check_receipt");
  }
  return finish(context, claim.plan, claim.version, "succeeded", "saved");
}

export const changeTools = [
  tool("proposal_create", "Prepare a private text proposal for review. No draft is saved.", z.strictObject({ source, modelId: id, recordId: id,
    values: z.record(id, z.string().max(50000)), summary: z.string().min(1).max(1000), idempotencyKey: id }), async (input, context) => {
    const { auth, options } = context;
    const snapshot = await context.read(input.source);
    const { modelId, recordId, values, summary } = input;
    requireMcp(snapshot.visible(modelId, recordId));
    const entry = refOf(modelId, recordId);
    const model = snapshot.saved.models.find(m => m.id === modelId);
    requireMcp(model);
    const fieldIds = model.document.fields.filter(f => ["text", "markdown", "long-text"].includes(f.kind) &&
      auth.policy.field(modelId, f.id, "read", recordId) && auth.policy.field(modelId, f.id, "propose", recordId)).map(f => f.id);
    const stager = createContentAiStager({ owner: auth.binding, providerLabel: "hosted-authoring-mcp", actor: { id: auth.grant.userId },
      boundary: () => snapshot.editorial, validationIdentity: async () => input.source, proposer: null, canApply: false, createId: () => crypto.randomUUID(),
      contentFields: [{ providerId: entry.providerId, modelId, fieldIds }], ttlMs: duration, store: {
        async create(record) { requireMcp(await options.ledger!.write(record.proposal.id, null, record, Date.parse(record.proposal.expiresAt)), "conflict"); },
        async read(id) { return (await options.ledger!.read(id))?.value as ContentAiProposalRecord ?? null; },
      } });
    const result = await stager.stage({ entry, expected: String(snapshot.saved.mutationToken), values, summary, preparationKey: input.idempotencyKey }, { beforePersist: context.recheck });
    requireMcp(result.status === "proposed" && result.proposal.validationPolicy === input.source, "validation");
    return { proposalId: result.proposal.id, digest: result.proposal.candidateDigest, expires: result.proposal.expiresAt };
  }, { enabled, writes: true, scopes: ["mcp:propose"], idempotent: true }),
  tool("proposal_get", "Read the status of this grant's private proposal.", z.strictObject({ proposalId }), async (input, context) => {
    const p = await proposal(context, input.proposalId);
    return { proposalId: p.id, digest: p.candidateDigest, expires: p.expiresAt, state: p.validationPolicy === (await context.read()).source ? "open" : "stale" };
  }, { enabled, scopes: ["mcp:propose"] }),
  tool("bulk_stage", "Stage one immutable ordered part of a private content plan.", part, async (input, context) => {
    const { options } = context;
    await context.read(input.source);
    const key = await batchKey(context, input.batchId);
    const prior = await options.ledger!.read(key);
    const batch = prior ? prior.value as Batch : { source: input.source, parts: input.parts, expires: Date.now() + duration, chunks: [] };
    requireMcp(batch.expires > Date.now() && batch.source === input.source && batch.parts === input.parts &&
      input.index <= batch.chunks.length && input.index < batch.parts, "stale_source");
    const previous = batch.chunks[input.index];
    if (previous) requireMcp(await fingerprint(previous) === await fingerprint(input.operations), "conflict");
    else {
      batch.chunks.push(input.operations);
      limits(context, batch.chunks.flat());
      await context.recheck();
      requireMcp(await options.ledger!.write(key, prior?.version ?? null, batch, batch.expires), "conflict");
    }
    return { index: input.index, partFingerprint: await fingerprint(input.operations), fingerprint: await fingerprint(batch), expires: batch.expires, complete: batch.chunks.length === batch.parts };
  }, { enabled: writer, writes: true, scopes: ["mcp:edit", "mcp:bulk"], idempotent: true }),
  tool("content_plan", "Validate one atomic saved-content plan, without publishing.", z.strictObject({ source, selection: select }), async ({ source, selection }, context) => {
    const snapshot = await context.read(source);
    let ops: Operation[];
    if (selection.kind === "batch") {
      requireMcp(context.auth.has("mcp:bulk"));
      const batch = (await context.options.ledger!.read(await batchKey(context, selection.batchId)))?.value as Batch | undefined;
      requireMcp(batch && batch.expires > Date.now() && batch.source === source && batch.parts === selection.parts && batch.chunks.length === batch.parts &&
        await fingerprint(batch) === selection.fingerprint, "stale_source");
      ops = batch.chunks.flat();
    } else if (selection.kind === "proposal") {
      requireMcp(context.auth.has("mcp:propose"));
      const p = await proposal(context, selection.proposalId);
      requireMcp(p.candidateDigest === selection.digest && p.validationPolicy === source && p.expected === String(snapshot.saved.mutationToken), "stale_source");
      const old = snapshot.saved.entries.find(e => e.id === p.entry.recordId && e.modelId === p.entry.modelId);
      requireMcp(old);
      ops = [{ kind: "set-fields", modelId: old.modelId, recordId: old.id, generation: old.generation, values: p.values }];
    } else ops = selection.operations;
    const forceReview = selection.kind !== "operations";
    const { counts, diff, review } = await prepareContent(context, snapshot, ops, forceReview);
    return createPlan(context, { kind: "content", source, destination: context.options.target.workspaceId, counts, diff, candidate: { ops, forceReview } }, review);
  }, { enabled: writer, writes: true, scopes: ["mcp:edit"] }),
  tool("content_apply", "Save the exact validated plan once. Never publishes.", applySchema, applyContent,
    { enabled: writer, writes: true, scopes: ["mcp:edit"], destructive: true, idempotent: true }),
  tool("operation_get", "Read a private operation status and one page of its exact diff.", z.strictObject({ operationId: uuid, ...paging }), async (input, context) => {
    const { plan } = await loadPlan(context, input.operationId);
    return describePlan({ ...plan, ...await contentOutcome(context, plan) }, input);
  }, { enabled, anyScope: ["mcp:edit", "mcp:publish"] }),
  tool("review_request", "Return a private link. Only the signed-in reviewer can approve.", z.strictObject(planId), async (input, context) => {
    const { plan } = await loadPlan(context, input.operationId, input.digest);
    requireMcp(plan.state === "pending" && plan.expires > Date.now(), "expired");
    const origin = new URL(context.options.reviewOrigin!);
    requireMcp(origin.origin === context.options.reviewOrigin && origin.origin === plan.target.issuer);
    return { operationId: plan.id, expires: plan.expires, reviewUrl: origin.origin + "/projects/" + encodeURIComponent(plan.target.projectId) + "/mcp/reviews/" + plan.id };
  }, { enabled: o => enabled(o) && o.reviewOrigin === o.target.issuer && !!o.reviewerAllowed, anyScope: ["mcp:edit", "mcp:publish"] }),
];
