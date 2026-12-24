// @vitest-environment node
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";

const root = join(import.meta.dirname, "../..");
type Job = { "runs-on"?: string; "timeout-minutes"?: number; env?: Record<string, string>; steps: { run?: string; name?: string; uses?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> }[] };
const runs = (job: Job) => job.steps.map(step => step.run?.trim()).filter((run): run is string => run !== undefined);

it("keeps every validation command, each after its own preparation, within validate's 45-minute budget", async () => {
  const workflow = parse(await readFile(join(root, ".github/workflows/ci.yml"), "utf8")) as { jobs: Record<string, Job> };
  const all = Object.values(workflow.jobs).flatMap(runs);
  for (const command of ["pnpm contract:external-install", "pnpm ui:external-install"]) {
    expect(all.filter(run => run === command)).toHaveLength(1);
  }
  const handoffs = runs(workflow.jobs["package-handoffs"]!);
  expect(handoffs.indexOf("node scripts/prepare-packed-pnpm.mjs")).toBeLessThan(handoffs.indexOf("pnpm install --frozen-lockfile"));
  expect(handoffs.indexOf("pnpm install --frozen-lockfile")).toBeLessThan(handoffs.indexOf("pnpm contract:external-install"));
  expect(workflow.jobs["assistant-browser"]).toBeUndefined();
  expect(workflow.jobs.validate!["timeout-minutes"]).toBe(45);
  // Branch protection requires `validate`, so it must aggregate every validation job and fail unless all succeed.
  const validate = workflow.jobs.validate as Job & { needs: string[]; if?: string };
  expect(validate.if).toBe("always()");
  const validation = validate.needs.flatMap(name => runs(workflow.jobs[name]!));
  const required = ["pnpm no-deploy:check", "node scripts/npm/verify-policy.mjs", "pnpm public:check", "pnpm hosted:check", "pnpm hosted-teams:check",
    "pnpm hosted:durable", "pnpm sample:check", "pnpm cms:check", "pnpm consumer:boundary", "pnpm lint", "pnpm typecheck", "pnpm headless:negative-scan",
    "pnpm runtime:negative-scan", "pnpm site-project:boundary", "pnpm contract:conformance", "pnpm contract:negative-scan", "pnpm handoff:boundary",
    "pnpm styles:class-names", "pnpm provider:boundary", "pnpm ui:pack-check", "pnpm build", "pnpm dist:boundary", "pnpm edit:installed",
    "pnpm test:browser:host", "pnpm demo:build-sites", "pnpm styles:isolation", "pnpm test:browser:site-project", "pnpm test:browser:demos",
    "pnpm test:browser:hosted-teams"];
  for (const command of required) expect(validation.filter(run => run === command), command).toHaveLength(1);
  const unit = workflow.jobs.unit as Job & { strategy: { matrix: { shard: number[] } } };
  expect(validate.needs).toContain("unit");
  const shards = unit.strategy.matrix.shard;
  expect(shards).toEqual(Array.from({ length: shards.length }, (_, index) => index + 1));
  expect(runs(unit)).toContain(`pnpm test --shard=\${{ matrix.shard }}/${shards.length}`);
  const build = runs(workflow.jobs["build-lanes"]!);
  for (const [before, after] of [["pnpm build", "pnpm dist:boundary"], ["pnpm build", "pnpm styles:isolation"], ["pnpm demo:build-sites", "pnpm styles:isolation"]]) {
    expect(build.indexOf(before!)).toBeLessThan(build.indexOf(after!));
  }
  expect(runs(validate)).toEqual(["node scripts/check-ci-results.mjs"]);
  expect(validate.steps.find(step => step.run === "node scripts/check-ci-results.mjs")?.env).toEqual({ RESULTS: "${{ join(needs.*.result, ' ') }}" });
  const check = (RESULTS: string) => spawnSync(process.execPath, [join(root, "scripts/check-ci-results.mjs")], { env: { ...process.env, RESULTS } }).status;
  expect(check("success success")).toBe(0);
  for (const failing of ["", "success failure", "success skipped", "cancelled success"]) expect(check(failing), failing).toBe(1);
});

it("runs both Content browser journeys serially in their own job, prepared, on the mise.toml Node 26.15.0 and pnpm 12.29.0, with failure artifacts", async () => {
  const workflow = parse(await readFile(join(root, ".github/workflows/ci.yml"), "utf8")) as { jobs: Record<string, Job> };
  const all = Object.values(workflow.jobs).flatMap(runs);
  for (const command of ["pnpm test:browser:content-history", "pnpm test:browser:content-ai"]) expect(all.filter(run => run === command)).toHaveLength(1);
  const job = workflow.jobs["content-browser"]!;
  const steps = runs(job);
  expect(steps.indexOf("pnpm install --frozen-lockfile")).toBeLessThan(steps.indexOf("pnpm exec playwright install --with-deps chromium"));
  expect(steps.indexOf("pnpm exec playwright install --with-deps chromium")).toBeLessThan(steps.indexOf("pnpm test:browser:content-history"));
  expect(steps.indexOf("pnpm test:browser:content-history")).toBeLessThan(steps.indexOf("pnpm test:browser:content-ai"));
  expect(job["runs-on"]).toBe("ubuntu-24.04");
  expect(job.steps.some(step => step.uses === "./.github/actions/setup-node-pnpm")).toBe(true);
  const upload = job.steps.find(step => step.uses?.startsWith("actions/upload-artifact@"));
  expect(upload?.if).toBe("failure()");
  expect(job.env?.BLOG_PROOF_ARTIFACTS && String(upload?.with?.path)).toMatch(/^test-results\//);
  expect(job.env?.BLOG_PROOF_ARTIFACTS).toMatch(/^test-results\//);
  const scripts = JSON.parse(await readFile(join(root, "package.json"), "utf8")).scripts as Record<string, string>;
  expect(scripts["test:browser:content-history"]).toBe("node verification/content-editorial/blog-history-proof.mjs");
  expect(scripts["test:browser:content-ai"]).toBe("node verification/content-editorial/blog-ai-proof.mjs");
  expect(runs(workflow.jobs.validate!)).not.toContain("pnpm test:browser:content-ai");
});

it("installs Node.js and pnpm in every job from the root mise.toml, matching zudolab/zudo-doc", async () => {
  expect(await readFile(join(root, "mise.toml"), "utf8")).toMatch(/\[tools\]\nnode = "26\.15\.0"\npnpm = "12\.29\.0"\n/);
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { packageManager: string; engines: Record<string, string> };
  expect(manifest.packageManager).toMatch(/^pnpm@12\.29\.0\+sha512\.[0-9a-f]{128}$/);
  expect(manifest.engines).toEqual({ node: ">=26.15.0 <27", pnpm: "12.29.0" });
  const action = parse(await readFile(join(root, ".github/actions/setup-node-pnpm/action.yml"), "utf8")) as { runs: { steps: { uses?: string }[] } };
  expect(action.runs.steps.map(step => step.uses).filter(Boolean)).toEqual([
    expect.stringMatching(/^jdx\/mise-action@[0-9a-f]{40}$/), expect.stringMatching(/^actions\/cache@[0-9a-f]{40}$/),
  ]);
  for (const name of ["ci.yml", "publish-composer.yml", "hosted-demo-deploy.yml"]) {
    const source = await readFile(join(root, ".github/workflows", name), "utf8");
    expect(source, name).not.toMatch(/pnpm\/action-setup|actions\/setup-node@|node-version|corepack/);
  }
  const workflow = parse(await readFile(join(root, ".github/workflows/ci.yml"), "utf8")) as { jobs: Record<string, Job> };
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (!job.steps.some(step => step.run?.includes("pnpm"))) continue;
    expect(job.steps.some(step => step.uses === "./.github/actions/setup-node-pnpm"), name).toBe(true);
  }
});
