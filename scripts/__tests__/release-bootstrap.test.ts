// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";

type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
const file = new URL("../../.github/workflows/publish-composer.yml", import.meta.url);
const { jobs } = parse(readFileSync(file, "utf8")) as { jobs: Record<string, { steps: Step[] }> };

it.each(["prepare", "publish"])("sets up the mise.toml Node and pnpm in %s without a package-manager cache", job => {
  const { steps } = jobs[job];
  const setup = steps.filter(step => step.uses === "./.github/actions/setup-node-pnpm");
  expect(setup).toHaveLength(1);
  expect(setup[0]!.with?.cache).toBe("false");
  expect(steps.some(step => step.uses?.startsWith("actions/setup-node@") || step.uses?.startsWith("pnpm/action-setup@"))).toBe(false);
  const firstPnpm = steps.findIndex(step => step.run?.startsWith("pnpm "));
  if (job === "prepare") expect(firstPnpm).toBeGreaterThan(steps.indexOf(setup[0]!));
  else expect(firstPnpm).toBe(-1);
});
