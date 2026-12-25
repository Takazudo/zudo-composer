// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cloneJson, copyJson, isJsonSafe } from "../json";

describe("exact JSON safety", () => {
  it("rejects sparse arrays and custom array data", () => {
    const sparse = Array.from({ length: 1 });
    delete sparse[0];
    const custom = ["safe"] as unknown[] & { extra?: string };
    custom.extra = "lost";
    expect(isJsonSafe(sparse)).toBe(false);
    expect(isJsonSafe(custom)).toBe(false);
  });

  it("rejects symbols and non-enumerable object data", () => {
    const symbol = { safe: true } as Record<PropertyKey, unknown>;
    symbol[Symbol("lost")] = true;
    const hidden = { safe: true };
    Object.defineProperty(hidden, "lost", { value: true, enumerable: false });
    expect(isJsonSafe(symbol)).toBe(false);
    expect(isJsonSafe(hidden)).toBe(false);
  });

  it("accepts dense nested data and a shared branch, and rejects a cycle and every other kind of value", () => {
    const shared = { list: [1, "two", null, [true]] };
    expect(isJsonSafe({ first: shared, second: [shared, shared], empty: [], bare: Object.create(null) })).toBe(true);
    const cycle: unknown[] = [[]];
    (cycle[0] as unknown[]).push(cycle);
    expect(isJsonSafe(cycle)).toBe(false);
    for (const value of [undefined, () => 1, 1n, Number.NaN, Infinity, new Date(0), new Map()]) {
      expect(isJsonSafe([[value]]), String(value)).toBe(false);
      expect(isJsonSafe({ a: { b: value } }), String(value)).toBe(false);
    }
    // A hole that custom data makes up for in the number of keys.
    const holed = Object.assign([1, 2, 3], { extra: 4 });
    delete holed[1];
    expect(isJsonSafe(holed)).toBe(false);
  });

  it("refuses to clone values that would change during JSON serialization", () => {
    const sparse = Array.from({ length: 1 });
    delete sparse[0];
    expect(() => cloneJson(sparse)).toThrow(TypeError);
  });
});

describe("copying plain JSON", () => {
  it("copies what structuredClone copies and shares nothing with the source", () => {
    const branch = { deep: ["a", { b: null }] };
    const source = { text: "日本語", count: 0, off: false, none: null, absent: undefined, list: [[], [1, [2]]], branch, again: branch };
    const copy = copyJson(source);
    expect(copy).toStrictEqual(structuredClone(source));
    expect(Object.keys(copy)).toEqual(Object.keys(source));
    copy.branch.deep.push("changed");
    copy.list[0]!.push(9 as never);
    expect(source.branch.deep).toHaveLength(2);
    expect(source.list[0]).toEqual([]);
    for (const value of ["text", 1, true, null, undefined]) expect(copyJson(value)).toBe(value);
  });

  it("keeps a __proto__ key as data", () => {
    const source = JSON.parse('{"__proto__":{"polluted":true},"a":1}') as Record<string, unknown>;
    const copy = copyJson(source);
    expect(JSON.stringify(copy)).toBe(JSON.stringify(source));
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect((copy as { polluted?: unknown }).polluted).toBeUndefined();
  });
});
