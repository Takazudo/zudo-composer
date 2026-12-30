// Synthetic, process-local example only. A real host resolves the actor from the request.
export function exampleService(session) {
  const items = [{ id: "pencils", label: "Pencils", count: 24, revision: 1 }, { id: "paper", label: "Paper", count: 6, revision: 1 }];
  return {
    async authorize(request, pageId, operation) {
      const identity = await session(request);
      if (!identity || identity.projectId !== "stationery") return null;
      if (operation === null) return identity;
      if (pageId !== "inventory") return null;
      if (operation === "list") return { ...identity, execute: async () => globalThis.structuredClone(items) };
      if (operation !== "update" || !identity.grants.includes("stock.write")) return null;
      return { ...identity, async execute({ id, count, revision }) {
        const item = items.find(row => row.id === id);
        if (!item || !Number.isSafeInteger(count) || count < 0) throw new Error("Invalid item.");
        if (revision !== item.revision) return { conflict: true };
        item.count = count;
        item.revision++;
        return { ...item };
      } };
    },
  };
}
