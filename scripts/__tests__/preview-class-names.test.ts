// @vitest-environment node
import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
// A plain module inside a feature's own spec directory: `check-class-names.mjs`
// treats every file under a `__tests__/` directory as a spec, while vitest
// collects only `*.test.ts`, so a probe left behind by a hard kill cannot turn
// into a failing test.
const probe = join(root, "src/features/delivery/__tests__/class-name-gate-probe.ts");

const gate = () =>
  promisify(execFile)(process.execPath, [join(root, "scripts/check-class-names.mjs")], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
  });

afterEach(async () => { await rm(probe, { force: true }); });

// The visitor document's sheet is reachable from no editor module (#717). The
// gate builds its known-name universe by walking `src/**/*.css` on disk rather
// than any import graph, so its classes must keep counting as tool-owned, never
// as names the gate cannot see because the editor does not load the sheet.
it("knows the classes of a sheet the editor never loads", async () => {
  expect((await gate()).stdout).toContain("Class-name gate passed");

  await writeFile(probe, 'export const visitor = ".site-root__skip .site-delivery__component-error";\n');
  expect((await gate()).stdout).toContain("Class-name gate passed");

  await writeFile(probe, 'export const retired = ".site-retired-notice";\n');
  await expect(gate()).rejects.toThrow("site-retired-notice");
});
