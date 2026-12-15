// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";

type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
const file = new URL("../../.github/workflows/publish-composer.yml", import.meta.url);
const { jobs } = parse(readFileSync(file, "utf8")) as { jobs: Record<string, { steps: Step[] }> };

it.each(["prepare", "publish"])("sets up Node in %s without requiring pnpm on PATH", job => {
  const { steps } = jobs[job];
  const setup = steps.filter(step => step.uses?.startsWith("actions/setup-node@"));
  expect(setup).toHaveLength(1);
  expect(setup[0]!.with?.["package-manager-cache"]).toBe(false);
  expect(setup[0]!.with?.cache).toBeUndefined();

  const pnpm = steps.findIndex(step => step.uses?.startsWith("pnpm/action-setup@"));
  if (job === "prepare") {
    expect(pnpm).toBeGreaterThan(steps.indexOf(setup[0]!));
    expect(steps.findIndex(step => step.run?.startsWith("pnpm "))).toBeGreaterThan(pnpm);
  } else {
    expect(pnpm).toBe(-1);
  }
});
