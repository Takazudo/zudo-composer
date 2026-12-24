import { afterEach, expect, it } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import * as tool from "@takazudo/zfb/zudo-react";
import { flush, h, signal } from "@takazudo/zfb/zudo-react";
import * as jsxRuntime from "@takazudo/zfb/zudo-react/jsx-runtime";
import { PackCard, packCount, packEvents, packRuntime } from "./fixtures/pack-card";
import { mountOwned, type OwnedRoot } from "../root";

const repo = resolve(import.meta.dirname, "../../..");
const roots: OwnedRoot[] = [];
const temp: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) root.stop();
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it("shares one module instance between a pack module and the tool: same namespace, scope owner and scheduler", async () => {
  expect(packRuntime).toBe(tool);
  expect(packRuntime.getScope).toBe(tool.getScope);
  expect(jsxRuntime.Fragment).toBe(tool.Fragment);
  packEvents.length = 0;
  const label = signal("tool");
  const root = mountOwned(PackCard, { label });
  roots.push(root);
  expect(root.handle).not.toBeNull();
  label.value = "tool2";
  packCount.value = 5;
  await flush();
  expect(root.host.textContent).toBe("tool2:5");
  root.stop();
  expect(packEvents).toEqual(["setup", "cleanup"]);
});

// The hazard behind the one-runtime guards in plugins/__tests__/zudo-react-identity.test.ts.
it("a duplicated runtime copy passes brand checks, fails getScope loudly and drops signal updates silently", async () => {
  const source = dirname(realpathSync(createRequire(join(repo, "package.json")).resolve("@takazudo/zfb/zudo-react")));
  // Inside the repo's ignored node_modules cache: the Vite module runner only
  // serves files under its fs.allow roots.
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "zr-dup-"));
  temp.push(dir);
  cpSync(source, dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  const dup = (await import(/* @vite-ignore */ join(dir, "index.js"))) as typeof tool;
  expect(dup).not.toBe(tool);
  // Brands are global strings/Symbol.for, so a version check or brand check alone
  // would NOT notice the duplicate: descriptions from either copy look valid.
  expect(dup.Fragment).toBe(tool.Fragment);
  expect(dup.isDescription(h("p", null))).toBe(true);

  function DupScopeCard() {
    dup.getScope();
    return h("p", null, "never");
  }
  const scoped = mountOwned(DupScopeCard, {}, { report: () => {} });
  roots.push(scoped);
  expect(scoped.handle).toBeNull();
  expect(scoped.diagnostics.map((d) => `${d.code}:${d.actual}`).join("\n")).toMatch(/ZR_NO_SCOPE/);

  const dupLabel = dup.signal("before");
  function DupSignalCard() {
    return h("p", null, dupLabel);
  }
  const bound = mountOwned(DupSignalCard, {});
  roots.push(bound);
  // Silent failure: it mounts, reports nothing, then never updates.
  expect(bound.handle).not.toBeNull();
  expect(bound.diagnostics).toEqual([]);
  expect(bound.host.textContent).toBe("before");
  dupLabel.value = "after";
  await dup.flush();
  await flush();
  expect(bound.host.textContent).toBe("before");
});
