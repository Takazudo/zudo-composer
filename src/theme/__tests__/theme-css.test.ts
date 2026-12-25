// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(resolve(path), "utf8");

describe("application theme CSS contract", () => {
  it("declares both themes on the root attribute", () => {
    const theme = read("src/styles/app-tokens.css");
    expect(theme).toContain(':root[data-theme="light"]');
    expect(theme).toContain(':root[data-theme="dark"]');
    expect(theme).toMatch(/:root\[data-theme="light"\][\s\S]*color-scheme: light/);
    expect(theme).toMatch(/:root\[data-theme="dark"\][\s\S]*color-scheme: dark/);
    expect(theme).not.toContain("!important");
    expect(theme).not.toMatch(/transition:\s*all/);
    expect(theme).not.toMatch(/filter:\s*invert/);
  });

  it("owns the structural colors and the state roles the editor speaks", () => {
    const theme = read("src/styles/app-tokens.css");
    for (const token of ["bg", "surface", "surface-2", "border", "fg", "muted", "accent", "accent-hover", "on-accent", "focus"]) {
      expect(theme).toContain(`--color-${token}:`);
    }
    // The pack's CSS is the host's to import and may ship none of these names
    // (Takazudo/zudo-composer#264), so each theme declares its own.
    for (const scheme of ["light", "dark"] as const) {
      const start = theme.indexOf(`:root[data-theme="${scheme}"] {`);
      const block = theme.slice(start, theme.indexOf("\n}", start));
      for (const state of ["danger", "success", "warning", "info"]) expect(block).toContain(`--color-${state}:`);
    }
  });

  it("leaves the provider Tier-1 palette alone", () => {
    // The provider's contract is that only its own sheet writes --palette-*;
    // the app maps semantic roles, never raw rungs.
    expect(read("src/styles/app-tokens.css")).not.toContain("--palette-");
  });
});
