import { preferenceStorage } from "./navigation-preferences";

export interface OrderScope { project: string; profile: string; provider: string }

function key({ project, profile, provider }: OrderScope) {
  return "zudo-composer-model-order-v1:" + JSON.stringify([project, profile, provider]);
}

export function reconcileOrder(schema: readonly string[], saved: unknown): string[] {
  const remaining = new Set(schema);
  const ordered: string[] = [];
  if (Array.isArray(saved)) {
    for (const id of saved) if (typeof id === "string" && remaining.delete(id)) ordered.push(id);
  }
  return [...ordered, ...remaining];
}

export function readOrder(scope: OrderScope, schema: readonly string[], storage = preferenceStorage()) {
  try { return reconcileOrder(schema, JSON.parse(storage?.getItem(key(scope)) ?? "null")); }
  catch { return [...schema]; }
}

export function saveOrder(scope: OrderScope, ids: readonly string[] | null, storage = preferenceStorage()) {
  if (!storage) return false;
  try {
    if (ids === null) storage.removeItem(key(scope));
    else storage.setItem(key(scope), JSON.stringify(ids));
    return true;
  } catch { return false; }
}

/** Move within the current projection, keeping every hidden slot occupied by its original model. */
export function moveVisible(order: readonly string[], visible: readonly string[], id: string, to: number) {
  const from = visible.indexOf(id);
  const shown = new Set(visible);
  const subset = order.filter(item => shown.has(item));
  if (from < 0 || !Number.isInteger(to) || to < 0 || to >= visible.length || from === to ||
      subset.length !== visible.length || subset.some((item, index) => item !== visible[index])) return order;
  subset.splice(from, 1);
  subset.splice(to, 0, id);
  let index = 0;
  return order.map(item => shown.has(item) ? subset[index++]! : item);
}
