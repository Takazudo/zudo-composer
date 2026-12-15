import { policy } from "./policy.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "./release.mjs";

const manifest = JSON.parse(readFileSync(process.argv[2]));
const context = {
  GITHUB_REPOSITORY: "Takazudo/zudo-composer", GITHUB_REF: "refs/heads/main",
  REVISION: manifest.sha, GITHUB_SHA: manifest.sha, VERSION: policy.version,
};
validate(context, manifest);
for (const change of [{ GITHUB_REF: "refs/heads/other" }, { REVISION: "0".repeat(40) },
  { VERSION: "next" }, { GITHUB_REPOSITORY: "someone/fork" }]) {
  assert.throws(() => validate({ ...context, ...change }, manifest));
}
for (const field of ["name", "version", "filename"]) {
  const changed = globalThis.structuredClone(manifest);
  changed.packages[1][field] = "unexpected";
  assert.throws(() => validate(context, changed));
}
