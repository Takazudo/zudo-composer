// Read-only, offline inventory check. Never called by the publishing workflow.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { validate } from "./release.mjs";
import { policy, verifyManual } from "./policy.mjs";

const [directory, expected] = process.argv.slice(2);
const raw = readFileSync(join(directory, "manifest.json"));
assert.equal(createHash("sha256").update(raw).digest("hex"), expected);
const manifest = JSON.parse(raw);
validate({ GITHUB_REPOSITORY: "Takazudo/zudo-composer", GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: manifest.sha, REVISION: manifest.sha, VERSION: policy.version }, manifest);
for (const p of manifest.packages) {
  const read = suffix => readFileSync(join(directory, p.filename + suffix));
  const bytes = read("");
  assert.equal("sha512-" + createHash("sha512").update(bytes).digest("base64"), p.integrity);
  verifyManual(JSON.parse(read(".record.json")), p, policy, JSON.parse(read(".approval.json")));
}
console.log("Manual bootstrap inventory matches. No OIDC provenance claimed.");
