import { z } from "zod";
import { contentEntryDigest } from "../content/library/publication";
import { diagnoseContentEntryCompleteness } from "../content/library/helpers";
import { COMPOSER_PUBLISH_ACTOR, applyComposerPublish, planComposerPublish, type ComposerPublishPlan } from "../hosted-content/sync";
import { HostedContentError, type HostedStorage } from "../hosted-content/types";
import { hostedProviderFromContentRecords } from "./content-records";
import { markWorkspaceEntriesPublished, promoteNewDrafts } from "./publish";
import type { HostedAuthoringPublishOptions } from "./server";
import { fingerprint, requireMcp, safePath, type AuthoringOptions } from "./mcp-access";
import { applySchema, claimPlan, createPlan, describePlan, finish, loadPlan, recheckReview } from "./mcp-changes";
import { source, tool, type ToolContext } from "./mcp-tool";
import { refOf } from "./mcp-workspace";
import type { ReviewPlan } from "./mcp-ledger";

export interface AuthoringPublisher extends HostedAuthoringPublishOptions {
  destination: string;
  providerId: string;
  /** Idempotent by publisher digest. */
  record(event: { actorId: string; digest: string }): Promise<void>;
}
type Publication = {
  plan: ComposerPublishPlan;
  promotions: { id: string; modelId: string; generation: number; digest: string }[];
};
const enabled = (o: AuthoringOptions) => !!o.publish && o.reviewOrigin === o.target.issuer && !!o.reviewerAllowed && !!o.ledger && !!o.workspace.commit && !!o.workspace.receipt;
const storageOf = async (publisher: AuthoringPublisher) => typeof publisher.storage === "function" ? publisher.storage() : publisher.storage;

async function prepare(context: ToolContext, source: string, storage: HostedStorage) {
  const snapshot = await context.read(source);
  const publisher = context.options.publish!;
  const input = await publisher.source(async domain => {
    requireMcp(domain === "content");
    return structuredClone(snapshot.original.records);
  });
  const provider = await hostedProviderFromContentRecords(snapshot.original.records, publisher.providerId);
  requireMcp(await fingerprint(input.providers) === await fingerprint([provider]), "stale_source");
  const head = await storage.readHead();
  const promoted = promoteNewDrafts(input, head);
  const plan = await planComposerPublish(promoted.source, { ...publisher, storage });
  requireMcp(plan.target.headVersion === head.version, "stale_source");
  const { policy } = context.auth;
  const versions = context.auth.has("mcp:assets") && context.options.assets ? await context.options.assets.list(source) : [];
  for (const pending of head.state.lifecycleChanges ?? []) {
    requireMcp(pending.entry.providerId === publisher.providerId && snapshot.visible(pending.entry.modelId, pending.entry.recordId));
  }
  // Replacement authority is all-or-nothing, including drafts being superseded.
  for (const group of [...head.baselineProviders, ...head.state.providers, ...promoted.source.providers]) {
    requireMcp(group.providerId === publisher.providerId && group.models.every(m => policy.model(m.id)));
    for (const row of group.entries) {
      requireMcp(snapshot.visible(row.modelId, row.id));
      const model = group.models.find(m => m.id === row.modelId)!;
      const visible = snapshot.values(model, row.id, row.values, group.providerId);
      requireMcp(Object.keys(row.values).every(key => Object.hasOwn(visible, key)));
      for (const field of model.document.fields) {
        if (field.kind !== "asset-use" || !row.values[field.id]) continue;
        const asset = (row.values[field.id] as { asset?: { providerId: string; assetId: string; versionId: string } }).asset;
        requireMcp(asset && versions.some(v => v.providerId === asset.providerId && v.assetId === asset.assetId && v.versionId === asset.versionId));
      }
      if (group === promoted.source.providers[0] && row.lifecycle === "published") requireMcp(!diagnoseContentEntryCompleteness(model, row).length, "validation");
    }
  }
  // The publisher's optional projection validator is separate from the editor's field policy.
  // Validate every selected field in workspace naming, including unchanged and newly promoted values.
  async function validatePublication() {
    if (!context.options.validateContentField) return;
    for (const row of promoted.source.providers[0]!.entries) {
      if (row.lifecycle !== "published") continue;
      const local = snapshot.saved.entries.find(e => e.id === row.id && e.modelId === row.modelId);
      const model = snapshot.saved.models.find(m => m.id === row.modelId);
      requireMcp(local && model, "stale_source");
      const issues = await snapshot.store.validateEntryValues({ ...local, lifecycle: "published" }, model, undefined, "publish");
      requireMcp(!issues.length, "validation");
    }
  }
  await validatePublication();
  const promotions = await Promise.all(promoted.promoted.map(async id => {
    const entry = snapshot.saved.entries.find(row => row.id === id)!;
    return { id, modelId: entry.modelId, generation: entry.generation, digest: await fingerprint(contentEntryDigest(entry)) };
  }));
  const diff: unknown[] = [];
  for (const change of plan.entries) {
    const uses = await context.options.usage?.(refOf(change.entry.modelId, change.entry.recordId), source);
    requireMcp(uses?.complete && uses.paths.every(p => safePath(p) && policy.path(p)));
    const values = (rows: typeof provider.entries) => {
      const row = rows.find(r => r.id === change.entry.recordId && r.modelId === change.entry.modelId);
      return row ? { lifecycle: row.lifecycle,
        values: Object.fromEntries(change.fields.filter(key => Object.hasOwn(row.values, key)).map(key => [key, row.values[key]])) } : null;
    };
    diff.push({ ...change, paths: uses.paths, before: values(head.baselineProviders[0]?.entries ?? []), after: values(promoted.source.providers[0]!.entries) });
  }
  if (plan.supersededStoreDrafts?.length) {
    diff.push({ superseded: plan.supersededStoreDrafts });
    const working = head.state.providers[0]?.entries ?? [];
    const baseline = head.baselineProviders[0]?.entries ?? [];
    for (const id of new Set([...working, ...baseline].map(row => row.id))) {
      const old = working.find(row => row.id === id);
      const prior = baseline.find(row => row.id === id);
      if (await fingerprint(old?.values ?? null) === await fingerprint(prior?.values ?? null) && old?.lifecycle === prior?.lifecycle) continue;
      const modelId = (old ?? prior)!.modelId;
      const uses = await context.options.usage?.(refOf(modelId, id), source);
      requireMcp(uses?.complete && uses.paths.every(p => safePath(p) && policy.path(p)));
      const replacement = promoted.source.providers[0]!.entries.find(row => row.id === id);
      const side = (row: typeof old) => row ? { values: row.values, lifecycle: row.lifecycle } : null;
      diff.push({ kind: "supersede", modelId, recordId: id, paths: uses.paths, before: side(old), after: side(replacement) });
    }
  }
  diff.push({ models: plan.models, target: plan.target, next: plan.next });
  requireMcp(!/data:|<\/?[a-z][^>]*>|bearer\s|https?:\/\/[^/\s"]+@/i.test(JSON.stringify(diff)));
  return { candidate: { plan, promotions }, diff, input: promoted.source, token: snapshot.original.mutationToken, validatePublication };
}

export async function publicationCurrent(context: ToolContext, plan: ReviewPlan) {
  const publisher = context.options.publish;
  if (!publisher || publisher.destination !== plan.destination) return false;
  const prepared = await prepare(context, plan.source, await storageOf(publisher));
  return await fingerprint(prepared.candidate) === await fingerprint(plan.candidate) && await fingerprint(prepared.diff) === await fingerprint(plan.diff);
}

/** CMS publication and editor bookkeeping are different commits. A retry here never calls the publisher. */
async function reconcile(context: ToolContext, storage: HostedStorage, plan: ReviewPlan, version: string) {
  const { options, recheck } = context;
  const { plan: publication, promotions } = plan.candidate as Publication;
  const digest = publication.digest;
  const receipt = await storage.readReceipt(COMPOSER_PUBLISH_ACTOR, digest);
  if (!receipt || receipt.fingerprint !== digest || receipt.result.publishedBy !== plan.actor)
    return finish(context, plan, version, "unknown", "check_publisher_receipt");
  try {
    await recheck();
    await options.publish!.record({ actorId: receipt.result.publishedBy, digest });
    if (promotions.length && await options.workspace.receipt!(plan.id) !== plan.digest) {
      const snapshot = await context.read();
      const current = await storage.readHead();
      requireMcp(current.state.integrationFence === receipt.result.state.integrationFence &&
        current.state.baseline.contentDigest === receipt.result.state.baseline.contentDigest);
      for (const prior of promotions) {
        const row = snapshot.saved.entries.find(entry => entry.id === prior.id && entry.modelId === prior.modelId);
        requireMcp(row && row.lifecycle === "draft" && row.generation === prior.generation && await fingerprint(contentEntryDigest(row)) === prior.digest);
      }
      await markWorkspaceEntriesPublished(snapshot.store, promotions.map(p => p.id), 1);
      const before = new Map(snapshot.original.records.map(row => [row.id, row.json]));
      const upserts = snapshot.candidate().records.filter(row => before.get(row.id) !== row.json);
      requireMcp(upserts.length);
      await options.workspace.commit!({ expectedMutationToken: snapshot.original.mutationToken, upserts, deletes: [] }, { id: plan.id, digest: plan.digest }, recheck);
    }
  } catch {
    return finish(context, plan, version, "reconciliation-needed", "applied-to-CMS");
  }
  return finish(context, plan, version, "succeeded", "applied-to-CMS");
}
export const publishTools = [
  tool("publish_plan", "Review all pending changes to the entire CMS projection.", z.strictObject({ source }), async ({ source }, context) => {
    const publisher = context.options.publish!;
    const { candidate, diff } = await prepare(context, source, await storageOf(publisher));
    if (candidate.plan.upToDate) return { state: "up-to-date", counts: candidate.plan.counts };
    return createPlan(context, { source, kind: "publish", destination: publisher.destination, diff, candidate, counts: candidate.plan.counts }, true);
  }, { enabled, scopes: ["mcp:publish"], writes: true }),
  tool("publish_apply", "Apply one independently reviewed whole CMS publication. Build and deployment require separate evidence.", applySchema, async (input, context) => {
    const publisher = context.options.publish!;
    const { plan, version } = await loadPlan(context, input.operationId, input.digest);
    requireMcp(plan.kind === "publish" && plan.destination === publisher.destination && plan.reviewer);
    const storage = await storageOf(publisher);
    if (plan.key) {
      requireMcp(plan.key === await fingerprint([plan.target, plan.actor, input.idempotencyKey]), "key_reuse");
      if (plan.state === "succeeded" || plan.state === "failed") return describePlan(plan, {});
      return reconcile(context, storage, plan, version);
    }
    const prepared = await prepare(context, plan.source, storage);
    requireMcp(await fingerprint(prepared.candidate) === await fingerprint(plan.candidate) &&
      await fingerprint(prepared.diff) === await fingerprint(plan.diff), "stale_source");
    const claim = await claimPlan(context, plan, version, input.idempotencyKey);
    let refusedByPolicy = false;
    const guarded: HostedStorage = {
      readHead: () => storage.readHead(),
      readReceipt: (actor, key) => storage.readReceipt(actor, key),
      readSnapshot: id => storage.readSnapshot(id),
      readPublication: id => storage.readPublication(id),
      readRevision: id => storage.readRevision(id),
      listRevisions: (entry, page) => storage.listRevisions(entry, page),
      async commit(change) {
        try { await prepared.validatePublication(); }
        catch (error) { refusedByPolicy = true; throw error; }
        requireMcp(await context.options.workspace.current() === prepared.token, "stale_source");
        await recheckReview(context, plan);
        return storage.commit(change);
      },
    };
    try {
      await applyComposerPublish(prepared.input, prepared.candidate.plan.digest, { ...publisher, storage: guarded, source: "hosted-authoring-mcp", actorId: plan.actor });
    } catch (error) {
      if (refusedByPolicy) return finish(context, claim.plan, claim.version, "failed", "validation");
      if (error instanceof HostedContentError && error.code === "baseline-conflict")
        return finish(context, claim.plan, claim.version, "failed", "stale_source");
    }
    return reconcile(context, storage, claim.plan, claim.version);
  }, { enabled, scopes: ["mcp:publish"], writes: true, destructive: true, idempotent: true }),
];
