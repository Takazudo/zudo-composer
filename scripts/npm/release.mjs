import { classify, policy, stable } from "./policy.mjs";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const repo = "Takazudo/zudo-composer";
const workflow = "publish-composer.yml";
const branch = "refs/heads/main";
const registry = "https://registry.npmjs.org";
const env = process.env;
const hash = (bytes, algorithm = "sha256", format = "hex") => createHash(algorithm).update(bytes).digest(format);
const api = async path => {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    headers: { Authorization: `Bearer ${env.GH_TOKEN}` }, redirect: "error",
  });
  assert(response.ok, path);
  return response.json();
};

export function validate(context, manifest, plan = policy) {
  assert.equal(context.GITHUB_REPOSITORY, repo);
  assert.equal(context.GITHUB_REF, branch);
  assert.match(context.REVISION, /^[0-9a-f]{40}$/);
  assert.equal(context.GITHUB_SHA, context.REVISION);
  assert.equal(manifest.sha, context.REVISION);
  assert.equal(context.VERSION, stable(plan.version));
  assert.deepEqual(manifest.packages.map(p => [p.name, p.version]), [
    ["@takazudo/zudo-composer-component-contract", stable(plan.contract)],
    ["@takazudo/zudo-composer", context.VERSION],
    ["@takazudo/create-zudo-composer", context.VERSION],
  ]);
  for (const p of manifest.packages) {
    assert.equal(p.filename, p.name.slice(1).replace("/", "-") + "-" + p.version + ".tgz");
  }
}

async function readback(p) {
  const response = await fetch(registry + "/" + p.name.replace("/", "%2f"), {
    redirect: "error", cache: "no-store", signal: globalThis.AbortSignal.timeout(15000),
  });
  assert(response.ok, `Cannot verify npm ownership for ${p.name}: ${response.status}`);
  const state = classify(await response.json(), p, env.REVISION);
  const { version } = state;
  const url = new URL(version.dist.tarball);
  assert.equal(url.origin, registry);
  const tar = await fetch(url, { redirect: "error", signal: globalThis.AbortSignal.timeout(15000) });
  assert(tar.ok);
  const bytes = Buffer.from(await tar.arrayBuffer());
  assert.equal("sha512-" + hash(bytes, "sha512", "base64"), state.integrity);
  if (state.kind === "placeholder") return false;
  const attest = new URL(version.dist.attestations.url);
  assert.equal(attest.origin, registry);
  const result = await fetch(attest, { redirect: "error", signal: globalThis.AbortSignal.timeout(15000) });
  assert(result.ok);
  const proof = (await result.json()).attestations.find(a => a.predicateType === "https://slsa.dev/provenance/v1");
  const statement = JSON.parse(Buffer.from(proof.bundle.dsseEnvelope.payload, "base64").toString());
  assert.equal(statement.subject[0].digest.sha512, hash(bytes, "sha512"));
  const build = statement.predicate.buildDefinition;
  assert.deepEqual(build.externalParameters.workflow, {
    repository: "https://github.com/" + repo, ref: branch, path: ".github/workflows/" + workflow,
  });
  assert.equal(build.resolvedDependencies[0].digest.gitCommit, state.sha);
  console.log("Verified", p.name, version.version, state.integrity, attest.href);
  return !state.publish;
}

export async function authorize(context, digest, get) {
  assert.equal(context.GITHUB_REF_PROTECTED, "true");
  assert.equal(context.DIGEST, digest);
  assert.match(context.EVIDENCE, /^\d+$/);
  const prior = await get("actions/runs/" + context.EVIDENCE);
  assert.equal(prior.head_sha, context.REVISION);
  assert.equal(prior.path, ".github/workflows/" + workflow);
  assert.equal(prior.event, "workflow_dispatch");
  assert.equal(prior.head_branch, "main");
  assert.equal(prior.conclusion, "success");
  const artifacts = await get("actions/runs/" + context.EVIDENCE + "/artifacts");
  assert(artifacts.artifacts.some(a => !a.expired && a.name === "dry-" + digest));
  const ci = await get("actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=" + context.REVISION);
  assert.equal(ci.workflow_runs[0]?.conclusion, "success");
  const main = await get("branches/main");
  assert(main.protected && main.commit.sha === context.REVISION);
}

export async function prefix(packages, read) {
  let missing = false;
  for (const p of packages) {
    if (!await read(p)) missing = true;
    else assert(!missing, "Registry versions are not a verified prefix");
  }
}

export async function poll(read, delay = wait) {
  for (let attempt = 0; attempt < 6; ++attempt) {
    if (attempt) await delay(5000);
    try {
      if (await read()) return;
    } catch (error) {
      if (attempt === 5) throw error;
    }
  }
  throw new Error("Stop and reconcile registry propagation");
}

export function cleanConfig(source) {
  for (const [key, value] of Object.entries(source)) {
    assert(!value || !/^(?:npm_token|node_auth_token|npm_config_.*(?:auth|token|password))$/i.test(key), "Unexpected npm credentials");
  }
  return Object.fromEntries(Object.entries(source).filter(([key]) => !/^npm_config_|^GH_TOKEN$|^GITHUB_TOKEN$/i.test(key)));
}

async function main() {
  assert(!existsSync(".npmrc"), "Release checkout must not supply npm config");
  const clean = cleanConfig(env);
  const config = mkdtempSync(join(tmpdir(), "composer-npm-"));
  clean.npm_config_userconfig = join(config, "user");
  clean.npm_config_globalconfig = join(config, "global");
  clean.npm_config_cache = join(config, "cache");
  const raw = readFileSync("archives/manifest.json");
  const manifest = JSON.parse(raw);
  validate(env, manifest);
  assert.equal(process.version, "v24.22.3");
  assert.equal(execFileSync("npm", ["--version"], { env: clean, encoding: "utf8" }).trim(), "11.19.1");
  const digest = hash(raw);
  console.log("Manifest SHA256", digest);
  const publish = process.argv[2] === "publish";
  assert(publish || process.argv[2] === "dry");
  const verified = manifest.packages.map(p => {
    const bytes = readFileSync("archives/" + p.filename);
    assert.equal("sha512-" + hash(bytes, "sha512", "base64"), p.integrity);
    return { p, bytes };
  });
  if (publish) {
    await authorize(env, digest, api);
    await prefix(manifest.packages, readback);
  } else {
    appendFileSync(env.GITHUB_OUTPUT, "digest=" + digest + "\n");
  }
  for (const { p, bytes } of verified) {
    writeFileSync("candidate.tgz", bytes);
    if (publish) {
      const main = await api("branches/main");
      assert(main.protected && main.commit.sha === env.REVISION);
      if (await readback(p)) continue;
      execFileSync("npm", ["publish", "./candidate.tgz", "--ignore-scripts", "--access=public", "--tag=latest", "--registry=https://registry.npmjs.org", "--fetch-retries=0", "--provenance"], { env: clean, stdio: "inherit" });
      await poll(() => readback(p));
    } else {
      execFileSync("npm", ["publish", "./candidate.tgz", "--ignore-scripts", "--access=public", "--tag=latest", "--registry=https://registry.npmjs.org", "--fetch-retries=0", "--dry-run"], { env: clean, stdio: "inherit" });
    }
  }
}
if (import.meta.main) await main();
