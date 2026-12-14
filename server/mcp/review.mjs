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
      await authorize(id);
      const body = store.get(id);
      const revision = await host.revision();
      await authorize(id);
      const { title, changes, images = [] } = body.overlay;
      return { title, generation: body.generation, baseRevision: body.baseRevision, stale: revision !== body.baseRevision,
        state: body.review?.state ?? "open", changes: Object.values(changes).map(item => item.diff),
        images: images.map(item => item.staged) };
    },
    async decide(id, generation, decision) {
      const actor = await authorize(id);
      const revision = await host.revision();
      if (actor !== await authorize(id)) throw new Error("access_denied");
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
  const { captureAuthoringWorkspace, reviewSourceFields, readSourceReceipt } = await import("../authoring.mjs");
  return humanReview(store, {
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
