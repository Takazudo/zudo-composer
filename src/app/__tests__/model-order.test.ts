// @vitest-environment node
import { expect, it } from "vitest";
import { moveVisible, readOrder, reconcileOrder, saveOrder } from "../model-order";

const ids = ["a", "b", "c", "d", "e"];
it("keeps every hidden position across all filters and moves", () => {
  for (let mask = 1; mask < 32; mask++) {
    const visible = ids.filter((_, i) => mask & (1 << i));
    for (const id of visible) for (let to = 0; to < visible.length; to++) {
      const result = moveVisible(ids, visible, id, to);
      expect([...result].sort()).toEqual(ids);
      expect(result.filter(item => visible.includes(item))[to]).toBe(id);
      ids.forEach((item, index) => { if (!visible.includes(item)) expect(result[index]).toBe(item); });
    }
  }
});
it("ignores stale projections, invalid moves and removed models", () => {
  expect(moveVisible(ids, ["c", "a"], "a", 0)).toBe(ids);
  expect(moveVisible(ids, ids, "a", -1)).toBe(ids);
  expect(reconcileOrder(ids, ["b", "gone", "b", null, "a"])).toEqual(["b", "a", "c", "d", "e"]);
});
it("isolates preferences, resets and recovers from malformed storage", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  } as unknown as Storage;
  const scope = { project: "p", profile: "a", provider: "host" };
  expect(saveOrder(scope, ["e"], storage)).toBe(true);
  expect(readOrder(scope, ids, storage)[0]).toBe("e");
  for (const field of Object.keys(scope)) expect(readOrder({ ...scope, [field]: "other" }, ids, storage)).toEqual(ids);
  data.forEach((_, k) => data.set(k, "{"));
  expect(readOrder(scope, ids, storage)).toEqual(ids);
  expect(saveOrder(scope, null, storage)).toBe(true);
  expect(data.size).toBe(0);
  expect(saveOrder(scope, ids, null)).toBe(false);
});
