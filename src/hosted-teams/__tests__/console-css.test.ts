// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const own = read("src/hosted-teams/console/console.css");
const editor = read("src/styles/app-tokens.css");

const tokens = (block: string) => new Map([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
/** The declarations of every top-level block of `selector`. */
const block = (sheet: string, selector: string) => tokens(sheet.split(`\n${selector} {`).slice(1).map(rest => rest.slice(0, rest.indexOf("\n}"))).join("\n"));
const steps = (sheet: string) => new Map([...sheet.matchAll(/@media \(([^)]+)\) \{\s*:root \{([^}]*)\}\s*\}/g)].map(([, query, body]) => [query, tokens(body)]));

function sides(value: string): [string, string] {
  const inner = /^light-dark\((.*)\)$/s.exec(value)?.[1];
  if (inner === undefined) return [value, value];
  let depth = 0;
  const comma = [...inner].findIndex(char => {
    depth += char === "(" ? 1 : char === ")" ? -1 : 0;
    return char === "," && depth === 0;
  });
  return [inner.slice(0, comma).trim(), inner.slice(comma + 1).trim()];
}

describe("the team console's sheet", () => {
  it("has the editor's colours in both appearances, its type and its frame", () => {
    const shared = block(editor, ":root");
    const light = new Map([...shared, ...block(editor, `:root[data-theme="light"]`)]);
    const dark = new Map([...shared, ...block(editor, `:root[data-theme="dark"]`)]);
    const declared = [...block(own, ":root")].filter(([name]) => !name.startsWith("--shadow-"));
    expect(declared.length).toBeGreaterThan(25);
    for (const [name, value] of declared) expect([name, ...sides(value)]).toEqual([name, light.get(name), dark.get(name)]);
  });

  it("steps the frame down at the editor's window sizes", () => {
    const frame = (all: ReturnType<typeof steps>) => [...all].map(([query, values]) => [query, Object.fromEntries([...values].filter(([name]) => name !== "--zc-side"))] as const)
      .filter(([, values]) => Object.keys(values).length);
    expect(frame(steps(own))).toHaveLength(4);
    expect(frame(steps(own))).toEqual(frame(steps(editor)));
  });

  it("uses the editor's compact type on primary navigation through 500px", () => {
    const shared = block(editor, ":root");
    expect(shared.get("--zc-compact-nav-font")).toBe("540 12px/1.35 var(--font-sans)");
    expect(shared.get("--zc-compact-nav-spacing")).toBe("-.15px");
    const frame = read("src/app/frame/frame.css");
    const rule = (sheet: string, width: number, selector: string) =>
      sheet.split(`@media (max-width: ${width}px) {`)[1]?.split("\n}")[0]?.split(selector + " {")[1]?.split("}")[0];
    const link = rule(own, 500, ".zc-teams-nav__link");
    expect(link).toContain("font: var(--zc-compact-nav-font);");
    expect(link).toContain("letter-spacing: var(--zc-compact-nav-spacing);");
    expect(rule(frame, 500, ".cms-topnav a")).toContain("font: var(--zc-compact-nav-font);");
    expect(rule(frame, 600, ".cms-topnav a")).toContain("letter-spacing: var(--zc-compact-nav-spacing);");
  });

  it("follows the system until the reader chose an appearance", () => {
    expect(own).toMatch(/^:root \{\s*color-scheme: light dark;/m);
    expect(own).toContain(`:root[data-theme="light"] { color-scheme: light; }`);
    expect(own).toContain(`:root[data-theme="dark"] { color-scheme: dark; }`);
  });
});
