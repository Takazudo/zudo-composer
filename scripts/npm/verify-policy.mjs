import assert from "node:assert/strict";
import { authorize, cleanConfig, poll, prefix, validate } from "./release.mjs";
import { classify, stable, verifyManual } from "./policy.mjs";

const sha = "b".repeat(40);
const old = "a".repeat(40);
const integrity = "sha512-" + "A".repeat(86) + "==";
const approval = "https://github.com/Takazudo/zudo-composer/issues/1#issuecomment-1";
const names = ["@takazudo/zudo-composer-component-contract", "@takazudo/zudo-composer", "@takazudo/create-zudo-composer"];
const initial = { version: "0.1.0", contract: "1.0.0", maintainers: ["owner"], previous: {} };
const subsequent = { ...initial, version: "0.1.1" };
const packages = names.map((name, i) => {
  const version = i ? subsequent.version : initial.contract;
  return { name, version, integrity, filename: name.slice(1).replace("/", "-") + "-" + version + ".tgz" };
});
const context = { GITHUB_REPOSITORY: "Takazudo/zudo-composer", REVISION: sha, GITHUB_SHA: sha,
  GITHUB_REF: "refs/heads/main", VERSION: subsequent.version };
validate(context, { sha, packages }, subsequent);
assert.throws(() => validate(context, { sha, packages }, initial));
for (const v of ["0.0.0", "01.0.0", "0.0.0-stage", "0.1", "0.1.0-beta", "latest"]) assert.throws(() => stable(v));

const p = { ...packages[1], version: initial.version };
const stage = "0.0.0-stage";
function record(version, tags = { latest: version }, name = p.name) {
  return { name, maintainers: [{ name: "owner" }], "dist-tags": tags,
    versions: { [version]: { name, version, dist: { integrity }, _npmUser: { name: "owner" } } } };
}
for (const tags of [{}, { latest: stage }, { stage }]) {
  const plan = { ...initial, previous: { [p.name]: { kind: "placeholder", version: stage, tags, integrity, approval } } };
  const item = record(stage, tags);
  assert(classify(item, p, sha, plan).publish);
  assert.throws(() => classify(item, p, sha, initial));
  for (const conflict of [record("0.0.0-beta"), record("0.0.1"), record(stage, { next: "0.1.0" }),
    { ...item, name: "different" }, { ...item, maintainers: [{ name: "stranger" }] },
    { ...item, versions: { ...item.versions, ...record("0.0.2").versions } }]) {
    assert.throws(() => classify(conflict, p, sha, plan));
  }
}
const manual = record(p.version);
const receipt = { kind: "manual", approval, archive: p };
verifyManual(manual, p, initial, receipt);
assert.throws(() => verifyManual(manual, p, initial, { ...receipt, approval: "" }));
assert.throws(() => classify(manual, p, sha, initial));
const trusted = record(p.version);
trusted.versions[p.version]._npmUser.trustedPublisher = { id: "github" };
assert.equal(classify(trusted, p, sha, initial).sha, sha);
assert.throws(() => classify(trusted, { ...p, integrity: integrity.replace("A", "C") }, sha, initial));
const plan = { ...subsequent, previous: { [p.name]: { kind: "oidc", version: p.version, sha: old, integrity } } };
assert.deepEqual(classify(trusted, packages[1], sha, plan), {
  kind: "oidc", version: trusted.versions[p.version], publish: true, sha: old, integrity,
});
assert.throws(() => classify(record("0.0.1"), packages[1], sha, plan));
const contract = packages[0];
const retained = record(contract.version, { latest: contract.version }, contract.name);
retained.versions[contract.version]._npmUser.trustedPublisher = { id: "github" };
plan.previous[contract.name] = { kind: "oidc", version: contract.version, sha: old, integrity };
assert.equal(classify(retained, contract, sha, plan).sha, old);

const digest = "d".repeat(64);
const env = { REVISION: sha, GITHUB_REF_PROTECTED: "true", EVIDENCE: "123", DIGEST: digest };
const evidence = {
  "actions/runs/123": { head_sha: sha, path: ".github/workflows/publish-composer.yml", event: "workflow_dispatch", head_branch: "main", conclusion: "success" },
  "actions/runs/123/artifacts": { artifacts: [{ name: "dry-" + digest, expired: false }] },
  ["actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=" + sha]: { workflow_runs: [{ conclusion: "success" }] },
  "branches/main": { protected: true, commit: { sha } },
};
const get = path => evidence[path];
await authorize(env, digest, get);
for (const change of [{ GITHUB_REF_PROTECTED: "false" }, { DIGEST: "wrong" }, { EVIDENCE: "" }, { REVISION: old }]) {
  await assert.rejects(authorize({ ...env, ...change }, digest, get));
}
for (const bad of [{ artifacts: [] }, { artifacts: [{ name: "publish-" + digest }] },
  { artifacts: [{ name: "dry-" + digest, expired: true }] }]) {
  await assert.rejects(authorize(env, digest, key => key.endsWith("/artifacts") ? bad : get(key)));
}
await assert.rejects(authorize(env, digest, key => key === "branches/main" ? { protected: false } : get(key)));
for (const key of ["NPM_TOKEN", "NODE_AUTH_TOKEN", "npm_config__authToken"]) assert.throws(() => cleanConfig({ [key]: "unexpected" }));
assert.deepEqual(cleanConfig({ npm_config_registry: "foreign", GH_TOKEN: "private", PATH: "ok" }), { PATH: "ok" });

const identity = value => value;
for (const states of [[false, false, false], [true, false, false], [true, true, false], [true, true, true]]) await prefix(states, identity);
await assert.rejects(prefix([true, false, true], identity));
let attempts = 0;
await poll(() => {
  attempts++;
  if (attempts === 1) throw new Error("metadata pending");
  return attempts === 3;
}, identity);
assert.equal(attempts, 3);
await assert.rejects(poll(() => false, identity));
console.log("Release policy, evidence, bootstrap and propagation checks passed");
