import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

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

export function validate(context, manifest) {
  assert.equal(context.GITHUB_REPOSITORY, repo);
  assert.equal(context.GITHUB_REF, branch);
  assert.match(context.REVISION, /^[0-9a-f]{40}$/);
  assert.equal(context.GITHUB_SHA, context.REVISION);
  assert.equal(manifest.sha, context.REVISION);
  assert.equal(context.VERSION, "0.1.0");
  assert.deepEqual(manifest.packages.map(p => [p.name, p.version]), [
    ["@takazudo/zudo-composer-component-contract", "1.0.0"],
    ["@takazudo/zudo-composer", context.VERSION],
    ["@takazudo/create-zudo-composer", context.VERSION],
  ]);
  for (const p of manifest.packages) {
    assert.equal(p.filename, p.name.slice(1).replace("/", "-") + "-" + p.version + ".tgz");
  }
}

// A registry 404 is the only absence signal. Never infer success from npm's exit status.
async function readback(p) {
  const response = await fetch(registry + "/" + p.name.replace("/", "%2f"), { redirect: "error" });
  if (response.status === 404) return false;
  assert(response.ok);
  const record = await response.json();
  assert.equal(record.name, p.name);
  const latest = record["dist-tags"].latest;
  const version = record.versions[p.version];
  if (!version) {
    assert.match(latest, /^\d+\.\d+\.\d+$/);
    assert(latest.localeCompare(p.version, "en", { numeric: true }) < 0, "Refuse latest rollback");
    return false;
  }
  assert.equal(latest, p.version);
  assert.equal(version.dist.integrity, p.integrity);
  assert.equal(version._npmUser.trustedPublisher.id, "github");
  const url = new URL(version.dist.tarball);
  assert.equal(url.origin, registry);
  const tar = await fetch(url, { redirect: "error" });
  assert(tar.ok);
  const bytes = Buffer.from(await tar.arrayBuffer());
  assert.equal("sha512-" + hash(bytes, "sha512", "base64"), p.integrity);
  const attest = new URL(version.dist.attestations.url);
  assert.equal(attest.origin, registry);
  const result = await fetch(attest, { redirect: "error" });
  assert(result.ok);
  const proof = (await result.json()).attestations.find(a => a.predicateType === "https://slsa.dev/provenance/v1");
  const statement = JSON.parse(Buffer.from(proof.bundle.dsseEnvelope.payload, "base64").toString());
  assert.equal(statement.subject[0].digest.sha512, hash(bytes, "sha512"));
  const build = statement.predicate.buildDefinition;
  assert.deepEqual(build.externalParameters.workflow, {
    repository: "https://github.com/" + repo, ref: branch, path: ".github/workflows/" + workflow,
  });
  assert.equal(build.resolvedDependencies[0].digest.gitCommit, env.REVISION);
  console.log("Verified", p.name, p.version, p.integrity, attest.href);
  return true;
}

async function main() {
  const raw = readFileSync("archives/manifest.json");
  const manifest = JSON.parse(raw);
  validate(env, manifest);
  assert.equal(process.version, "v24.22.3");
  assert.equal(execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(), "11.19.1");
  const digest = hash(raw);
  console.log("Manifest SHA256", digest);
  const publish = process.argv[2] === "publish";
  assert(publish || process.argv[2] === "dry");
  if (publish) {
    assert.equal(env.GITHUB_REF_PROTECTED, "true");
    assert.equal(env.DIGEST, digest);
    assert.match(env.EVIDENCE, /^\d+$/);
    const prior = await api("actions/runs/" + env.EVIDENCE);
    assert.equal(prior.head_sha, env.REVISION);
    assert.equal(prior.path, ".github/workflows/" + workflow);
    assert.equal(prior.event, "workflow_dispatch");
    assert.equal(prior.head_branch, "main");
    assert.equal(prior.conclusion, "success");
    const artifacts = await api("actions/runs/" + env.EVIDENCE + "/artifacts");
    assert(artifacts.artifacts.some(a => !a.expired && a.name === "dry-" + digest));
    const ci = await api("actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=" + env.REVISION);
    assert.equal(ci.workflow_runs[0]?.conclusion, "success");
  } else {
    appendFileSync(env.GITHUB_OUTPUT, "digest=" + digest + "\n");
  }
  for (const p of manifest.packages) {
    const bytes = readFileSync("archives/" + p.filename);
    assert.equal("sha512-" + hash(bytes, "sha512", "base64"), p.integrity);
    writeFileSync("candidate.tgz", bytes);
    if (publish) {
      const main = await api("branches/main");
      assert(main.protected && main.commit.sha === env.REVISION);
      if (await readback(p)) continue;
      execFileSync("npm", ["publish", "./candidate.tgz", "--ignore-scripts", "--access=public", "--tag=latest", "--registry=https://registry.npmjs.org", "--fetch-retries=0", "--provenance"], { stdio: "inherit" });
      assert(await readback(p), "Stop and reconcile registry propagation");
    } else {
      execFileSync("npm", ["publish", "./candidate.tgz", "--ignore-scripts", "--access=public", "--tag=latest", "--registry=https://registry.npmjs.org", "--fetch-retries=0", "--dry-run"], { stdio: "inherit" });
    }
  }
}
if (import.meta.main) await main();
