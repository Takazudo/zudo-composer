// Every author keeps their own order of Content types in the rail. It is saved
// per project in this browser; types the saved order does not know yet follow
// in the project's own order.

import { signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { TypeInfo } from "./site-index";

const PREFIX = "zudo-composer:type-order:";

export interface TypeOrder {
  /** The saved keys; empty while the project's own order applies. */
  readonly keys: ReadonlySignal<readonly string[]>;
  open(projectId: string): void;
  arrange(types: readonly TypeInfo[]): readonly TypeInfo[];
  /** False when this browser could not keep the order; it still applies until the page is left. */
  save(keys: readonly string[]): boolean;
  reset(): boolean;
}

/**
 * The full order after the visible rows were rearranged. Rows a filter hides
 * keep their slots: only the slots of the visible rows are dealt out again.
 */
export function dealVisible(order: readonly string[], arranged: readonly string[]): readonly string[] {
  const visible = new Set(arranged);
  let next = 0;
  return order.map((key) => (visible.has(key) ? arranged[next++]! : key));
}

/** `visible` with one key moved to another position, or null when nothing would move. */
export function moveKey(visible: readonly string[], key: string, to: number): readonly string[] | null {
  const from = visible.indexOf(key);
  if (from < 0 || to === from || to < 0 || to >= visible.length) return null;
  const next = visible.filter((candidate) => candidate !== key);
  next.splice(to, 0, key);
  return next;
}

export function createTypeOrder(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> = () => window.localStorage): TypeOrder {
  const keys = signal<readonly string[]>([]);
  let name = "";
  const write = (next: readonly string[]) => {
    keys.value = next;
    if (!name) return false;
    try {
      if (next.length) storage().setItem(name, JSON.stringify(next));
      else storage().removeItem(name);
      return true;
    } catch { return false; }
  };
  return {
    keys,
    open(projectId) {
      const next = PREFIX + projectId;
      if (next === name) return;
      name = next;
      try {
        const saved: unknown = JSON.parse(storage().getItem(name) ?? "[]");
        keys.value = Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string") : [];
      } catch { keys.value = []; }
    },
    arrange(types) {
      const byKey = new Map(types.map((type) => [type.key, type]));
      const saved = [...new Set(keys.value)].flatMap((key) => byKey.get(key) ?? []);
      const placed = new Set(saved);
      return [...saved, ...types.filter((type) => !placed.has(type))];
    },
    save: write,
    reset: () => write([]),
  };
}
