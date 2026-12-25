import { describe, expect, it } from "vitest";
import type { TypeInfo } from "../site-index";
import { createTypeOrder, dealVisible, moveKey } from "../type-order";

const types = ["a", "b", "c", "d"].map((key) => ({ key }) as TypeInfo);
const names = (list: readonly TypeInfo[]) => list.map((type) => type.key).join("");

function memory(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); } };
}

describe("Content type order", () => {
  it("moves only among the visible rows and leaves hidden ones in their slots", () => {
    expect(moveKey(["a", "c"], "c", 0)).toEqual(["c", "a"]);
    expect(dealVisible(["a", "b", "c", "d"], ["c", "a"])).toEqual(["c", "b", "a", "d"]);
    expect(moveKey(["a", "c"], "a", 0)).toBeNull();
    expect(moveKey(["a", "c"], "a", 2)).toBeNull();
    expect(moveKey(["a", "c"], "b", 0)).toBeNull();
  });

  it("keeps the order per project and adds types it does not know at the end", () => {
    const storage = memory({ "zudo-composer:type-order:site": JSON.stringify(["d", "gone", "b"]), "zudo-composer:type-order:broken": "{" });
    const order = createTypeOrder(() => storage);
    expect(names(order.arrange(types))).toBe("abcd");
    order.open("site");
    expect(names(order.arrange(types))).toBe("dbac");
    expect(order.save(["c", "a", "b", "d"])).toBe(true);
    expect(JSON.parse(storage.map.get("zudo-composer:type-order:site")!)).toEqual(["c", "a", "b", "d"]);
    order.open("broken");
    expect(names(order.arrange(types))).toBe("abcd");
    order.open("site");
    expect(names(order.arrange(types))).toBe("cabd");
    expect(order.reset()).toBe(true);
    expect(storage.map.has("zudo-composer:type-order:site")).toBe(false);
  });

  it("still applies an order the browser refuses to keep", () => {
    const order = createTypeOrder(() => { throw new Error("blocked"); });
    order.open("site");
    expect(order.save(["b", "a"])).toBe(false);
    expect(names(order.arrange(types))).toBe("bacd");
  });
});
