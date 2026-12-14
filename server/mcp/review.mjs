// Host-only. Authentication comes from the local editor session, never from an MCP grant.
// A provider must fence the base revision, entry generations and asset pins atomically
// with its own mutation and durable receipt. Unsupported providers must omit this adapter.
export function humanReview(store, host) {
  async function authorize(id) {
    const actor = await host.editor(id);
    if (typeof actor !== "string" || !actor) throw new Error("access_denied");
    return actor;
  }
  async function finish(body, result) {
    const { operationKey } = body.review;
    if (result?.operationKey !== operationKey || !["applied", "rejected"].includes(result.status))
      throw new Error("commit_uncertain");
    return store.resolve(body.draftId, operationKey, result.status);
  }
  return {
    async inspect(id) {
      const actor = await authorize(id);
      const body = store.get(id);
      const inspection = await host.inspect?.(actor, body);
      const revision = inspection?.revision ?? await host.revision();
      if (actor !== await authorize(id)) throw new Error("access_denied");
      const latest = store.get(id);
      if (latest.generation !== body.generation || latest.review?.state !== body.review?.state) throw new Error("conflict");
      const context = inspection?.disclose();
      const { title, changes, images = [] } = body.overlay;
      return { title, generation: body.generation, baseRevision: body.baseRevision, stale: revision !== body.baseRevision,
        state: body.review?.state ?? "open", changes: Object.values(changes).map(item => item.diff),
        images: images.map(item => item.staged), ...(context && { context }) };
    },
    async decide(id, generation, decision) {
      const actor = await authorize(id);
      const revision = await host.revision();
      if (actor !== await authorize(id)) throw new Error("access_denied");
      host.checkScope?.(actor, store.get(id));
      if (decision === "accept" && (!host.apply || !host.receipt)) throw new Error("unsupported");
      if (decision === "accept") host.validate?.(store.get(id));
      const body = store.decide(id, generation, revision, actor, decision);
      if (decision === "reject") return body.review;
      let result;
      try { result = await host.apply(globalThis.structuredClone(body)); }
      catch { throw new Error("commit_uncertain"); }
      return finish(body, result);
    },
    async reconcile(id) {
      await authorize(id);
      const body = store.pending(id);
      const result = await host.receipt(body.review.operationKey, body);
      await authorize(id);
      return finish(body, result);
    },
  };
}

// Only one existing native entry is atomic. Refuse mixed providers, creation and
// media promotion before freezing a decision. Never approximate a multi-write batch.
function singleEntry(body) {
  const { changes, images, creations } = body.overlay;
  const items = Object.values(changes);
  if (!items.length || images?.length || creations?.length) throw new Error("unsupported");
  const { entry } = items[0].diff;
  const { expectedEntryGeneration } = items[0];
  const values = [];
  const clear = [];
  for (const item of items) {
    const { diff } = item;
    if (item.expectedEntryGeneration !== expectedEntryGeneration ||
      diff.entry.providerId !== entry.providerId || diff.entry.modelId !== entry.modelId ||
      diff.entry.recordId !== entry.recordId || !["set", "clear"].includes(diff.kind)) throw new Error("unsupported");
    if (diff.kind === "clear") clear.push(diff.fieldId);
    else values.push([diff.fieldId, diff.after]);
  }
  return { entry, expectedEntryGeneration, values: Object.fromEntries(values), clear, baseRevision: body.baseRevision };
}

export async function nativeReview(store, host) {
  const { captureAuthoringWorkspace, reviewSourceFields, readSourceReceipt, projectSavedRead } = await import("../authoring.mjs");
  function checkScope(actor, body) {
    for (const { diff } of Object.values(body.overlay.changes)) {
      if (host.source.permits(actor, diff.entry, [diff.fieldId]) !== true) throw new Error("access_denied");
    }
    for (const { staged } of body.overlay.images ?? []) {
      if (host.permitsImage?.(actor, body.draftId, staged.asset) !== true) throw new Error("access_denied");
    }
  }
  return humanReview(store, {
    checkScope,
    async inspect(actor, body) {
      checkScope(actor, body);
      const snapshot = await captureAuthoringWorkspace(host.source);
      const items = Object.values(body.overlay.changes);
      const models = new Map();
      for (const { diff: { entry, fieldId } } of items) {
        const { providerId, modelId, recordId } = entry;
        const key = JSON.stringify([providerId, modelId]);
        const rule = models.get(key) ?? { providerId, modelId, recordIds: [], fieldIds: [] };
        rule.recordIds.push(recordId);
        rule.fieldIds.push(fieldId);
        models.set(key, rule);
      }
      const paths = () => new Set(host.reviewPaths?.(actor, body.draftId) ?? []);
      const projection = await projectSavedRead({ ...host.source, snapshot }, {
        workspaceId: snapshot.workspaceId, principal: actor, grantId: body.draftId, permissionRevision: snapshot.digest,
        site: "Review", pages: [...paths()].map(path => ({ path, label: path })), models: [...models.values()], assets: [],
      });
      // Recheck after the last asynchronous boundary. Never return the projection itself.
      return { revision: snapshot.digest, disclose() {
        checkScope(actor, body);
        const allowed = paths();
        const fields = items.map(({ diff: { entry, fieldId }, expectedEntryGeneration }) => {
          const row = projection.entries.find(({ record }) => record.entry.providerId === entry.providerId &&
            record.entry.modelId === entry.modelId && record.entry.recordId === entry.recordId);
          const available = row?.fields.some(field => field.fieldId === fieldId) === true;
          const usages = (row?.impact.locations ?? []).filter(use => allowed.has(use.path) && use.fieldIds.includes(fieldId))
            .map(({ path, label }) => ({ path, label }));
          return { available, current: available && Object.hasOwn(row.values, fieldId) ? row.values[fieldId] : null,
            changed: row?.record.generation !== expectedEntryGeneration, usages };
        });
        const diagnostics = [];
        if (snapshot.digest !== body.baseRevision) diagnostics.push("Source changed. Prepare a new proposal from the current revision.");
        if (fields.some(field => field.changed || !field.available)) diagnostics.push("Entry generation changed or field unavailable.");
        if (body.overlay.images?.length) diagnostics.push("Staged images require separate review. Promotion is unavailable.");
        if (body.overlay.creations?.length || items.length) {
          try { singleEntry({ ...body, overlay: { ...body.overlay, images: [] } }); }
          catch { diagnostics.push("Only changes to one existing entry can be accepted."); }
        }
        return { fields, diagnostics };
      } };
    },
    editor: id => host.editor(id),
    revision: async () => (await captureAuthoringWorkspace(host.source)).digest,
    validate: singleEntry,
    async apply(body) {
      const { operationKey, actor } = body.review;
      const receipt = await reviewSourceFields({ ...host.source, actorId: actor }, { ...singleEntry(body), operationKey });
      return { operationKey: receipt.operationKey, status: "applied" };
    },
    async receipt(operationKey, body) {
      const { entry } = singleEntry(body);
      const receipt = await readSourceReceipt({ ...host.source, actorId: body.review.actor }, { entry, operationKey });
      return receipt ? { operationKey: receipt.operationKey, status: "applied" } : null;
    },
  });
}
