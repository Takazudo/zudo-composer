import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const STATIC = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/g;

/** Every package that `entry` needs before its first line runs; what is imported on demand is left out. */
function packagesBefore(entry: string): Set<string> {
  const packages = new Set<string>(), seen = new Set<string>(), waiting = [resolve(entry)];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue;
    seen.add(file);
    for (const [, target] of readFileSync(file, "utf8").matchAll(STATIC)) {
      if (!target!.startsWith(".")) { packages.add(target!.split("/").slice(0, target!.startsWith("@") ? 2 : 1).join("/")); continue; }
      const path = resolve(dirname(file), target!);
      const found = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
      if (found) waiting.push(found);
    }
  }
  return packages;
}

describe("what the editor loads before it can start", () => {
  it("leaves the source editor of Markdown for the moment a field needs it", () => {
    const packages = [...packagesBefore("src/App.tsx")];
    expect(packages).toContain("@takazudo/zfb");
    expect(packages.filter((name) => name.startsWith("@codemirror/") || name === "zod")).toEqual([]);
    expect([...packagesBefore("src/features/content/markdown-source.ts")]).toContain("@codemirror/view");
  });
});
