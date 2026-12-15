import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export const policy = JSON.parse(readFileSync(new URL("policy.json", import.meta.url)));
const initial = { contract: "1.0.0", version: "0.1.0" };
const stage = "0.0.0-stage";

export function stable(version) {
  assert.equal(typeof version, "string");
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  assert(version.split(".").every(n => Number.isSafeInteger(Number(n))));
  assert.notEqual(version, "0.0.0");
  return version;
}

function checkOwners(record, plan) {
  assert(plan.maintainers.length && plan.maintainers.every(name => /^[a-z0-9_-]+$/.test(name)), "Confirm npm maintainers by reviewed PR");
  assert.deepEqual(record.maintainers.map(m => m.name).sort(), [...plan.maintainers].sort());
}

function checkArchive(version, p) {
  assert.equal(version.name, p.name);
  assert.equal(version.version, p.version);
  assert.match(p.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
  assert.equal(version.dist.integrity, p.integrity);
}

function firstRelease(plan) {
  assert.equal(plan.version, initial.version);
  assert.equal(plan.contract, initial.contract);
}

// Return the exact archive and source revision which must pass readback.
// Only a verified baseline permits a forward publish. A 404 never proves ownership.
export function classify(record, p, revision, plan = policy) {
  checkOwners(record, plan);
  assert.equal(record.name, p.name);
  const prior = plan.previous[p.name];
  const tags = record["dist-tags"] ?? {};
  const current = record.versions[p.version];
  const previous = prior?.version;
  if (prior?.kind === "placeholder") {
    firstRelease(plan);
    assert.equal(previous, stage);
    assert.match(prior.approval, /^https:\/\/github\.com\/Takazudo\/zudo-composer\/(issues|pull)\/\d+#issuecomment-\d+$/);
    if (!current) {
      assert.deepEqual(Object.keys(record.versions), [stage]);
      assert.deepEqual(tags, prior.tags);
      assert(Object.values(tags).every(value => value === stage));
      checkArchive(record.versions[stage], { ...prior, name: p.name });
      return { kind: "placeholder", version: record.versions[stage], integrity: prior.integrity, publish: true };
    }
  } else if (prior) {
    assert.equal(prior.kind, "oidc");
    stable(previous);
    assert.match(prior.sha, /^[a-f0-9]{40}$/);
    assert(previous.localeCompare(p.version, "en", { numeric: true }) <= 0, "Refuse rollback");
    if (previous === p.version) {
      assert.equal(p.name, "@takazudo/zudo-composer-component-contract");
      assert.equal(prior.integrity, p.integrity);
    }
  } else {
    firstRelease(plan);
    assert.deepEqual(Object.keys(record.versions), [p.version]);
  }
  const target = current ? p : { ...prior, name: p.name };
  assert.equal(tags.latest, target.version);
  const version = record.versions[target.version];
  checkArchive(version, target);
  assert.equal(version._npmUser.trustedPublisher.id, "github");
  for (const v of Object.keys(record.versions)) {
    if (v === stage && prior) continue;
    stable(v);
    assert(v.localeCompare(target.version, "en", { numeric: true }) <= 0);
  }
  assert(current || previous !== p.version, "Missing retained contract");
  return { kind: "oidc", version, integrity: target.integrity, publish: !current,
    sha: current && previous !== p.version ? revision : prior.sha };
}

// Offline evidence only. This function cannot authorize a publish or OIDC resume.
export function verifyManual(record, p, plan, approval) {
  firstRelease(plan);
  checkOwners(record, plan);
  assert.equal(record.name, p.name);
  assert.equal(p.version, p.name === "@takazudo/zudo-composer-component-contract" ? initial.contract : initial.version);
  assert.equal(approval.kind, "manual");
  assert.match(approval.approval, /^https:\/\/github\.com\/Takazudo\/zudo-composer\/(issues|pull)\/\d+#issuecomment-\d+$/);
  assert.deepEqual(approval.archive, p);
  assert.deepEqual(Object.keys(record.versions), [p.version]);
  assert.deepEqual(record["dist-tags"], { latest: p.version });
  const version = record.versions[p.version];
  checkArchive(version, p);
  assert(plan.maintainers.includes(version._npmUser.name));
  assert(!version._npmUser.trustedPublisher);
  assert(!version.dist.attestations?.provenance);
}
