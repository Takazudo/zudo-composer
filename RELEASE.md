# Composer stable npm release

This procedure covers public npm only. Hosted-demo delivery is separate: it is
enabled (`scripts/hosted-demo/delivery-state.mjs`), so every successful `main` CI
run redeploys the hosted targets; a release neither needs nor changes it. A
source PR, its merge and a dry run grant no release authority. Keep Git
consumers on their existing commits until separate adoption approval.

## Reviewed release PR

On Linux change scripts/npm/policy.json by reviewed PR. Its version sets
both runtime and creator. Its contract must match the contract source manifest
and remain compatible with the Git peer range. Only stable versions are allowed.
The source manifests retain the Git and workspace identities. The archives
publish in this order: `@takazudo/zudo-composer-component-contract`,
`@takazudo/zudo-composer`, `@takazudo/create-zudo-composer`.

The runtime installs the contract directly through an exact npm alias. Hosts
use matching aliases to preserve import keys and the CLI bin. The creator
provides the runtime's exact zfb peer and imports the installed runtime. Keep
the contract's MIT notice and public fixtures. Review the entire inventory
including the starter test, public testing exports and image editor sources.
Reject local paths, stray packages, credentials or owner data. No UI package
is released. Compare the archive digests from two fresh clean checkouts.
For each later release set previous to an object keyed by the three full
package names. Each entry records the prior verified latest as
`{"kind":"oidc","version":"<stable>","integrity":"<SHA512 SRI>","sha":"<original main SHA>"}`.
Use the original source SHA for an unchanged contract. Its rebuilt bytes must
still match. Advance both other packages together. Change the contract version
if its archive changes. Every prior baseline is checked against the npm tarball
and GitHub provenance. Reject an unrecognized prerelease or rollback.

Require independent review of release code and ownership evidence, protected
main with required CI, restricted dispatch, and npm-production restricted to
main. Keep existing repository and environment rules in force. This workflow
does not require an additional per-release reviewer. Check maintainers, scope
access and each registry version. Set maintainers to the exact sorted npm account
names verified for all three records; an empty list blocks publication. A 404
cannot prove ownership.

## Rehearsal and evidence

Use Node 26.15.0 with bundled npm 11.21.3 and pnpm 12.30.1 (the root mise.toml). From a clean checkout
install frozen, run pnpm no-deploy:check, then run the following locally.

```sh
pnpm --filter @zudo-composer/component-contract exec tsc -b --force
node scripts/npm/verify-policy.mjs
node scripts/npm/pack.mjs archives
node scripts/npm/check.mjs archives/manifest.json
sha256sum archives/manifest.json
for archive in archives/*.tgz
do
  tar tvzf "$archive"
done
```

On integrated main after green push CI dispatch publish-composer.yml in dry
mode with the full reviewed main revision and the policy version. The preparation
job explicitly builds the contract and inspects both runtime and declaration
exports in the archives. It serves those exact bytes on loopback, runs npm
create in an isolated directory, clones the generated seed, installs frozen,
checks alias resolution, builds and opens the populated cold studio in Chromium.
Synthetic package timestamps avoid the minimum age delay only in that fixture.
The dry artifact uploads only after this proof and the script-free npm dry runs.
A local branch result cannot substitute for the integrated run. Record CI and rehearsal
run IDs, SHA, dry artifact ID, manifest SHA256, each SHA512 integrity and the
reviewers. Download and verify the artifact against those values. Retain evidence
externally before artifact expiry. Rehearse again after any change to main.
A skipped job, missing evidence or mismatch is a stop.

## Package records and trusted publishing

All three package records already exist as owner-approved `0.0.0-stage`
placeholders, recorded as `kind: "placeholder"` entries in policy.json
`previous`. Only the sole placeholder version is allowed there, and any tags
must point to it. No CI step stages packages, manages trust, or creates
placeholders. If a package record is ever missing, stop: only the owner or an
assigned delegate may bootstrap it with separate approval.

An interactive stable publication without Actions provenance needs specific
owner authorization. It uses only the three verified rehearsal tarballs, in
order, with 2FA on a trusted machine, and is checked offline with
`node scripts/npm/verify-bootstrap.mjs DIRECTORY MANIFEST_SHA256` (each archive
beside its `<filename>.record.json` and a `kind: "manual"`
`<filename>.approval.json`). That check makes no provenance claim and cannot
authorize an OIDC skip. Never mix a manual prefix with automatic resume; moving
from a manual history needs a separately reviewed trust transition.

In each package's settings add GitHub Actions with owner Takazudo, repository
zudo-composer, workflow filename publish-composer.yml and environment
npm-production. Enable direct publishing only. Verify all bindings and require
2FA with traditional tokens disallowed according to owner policy.

## Direct OIDC release and recovery

Only on explicit authorization dispatch the same workflow on main in publish
mode with identical revision and version, dry run ID and manifest SHA256.
Honor any environment protections already configured. The Linux build
recreates the dry bytes, and only the isolated publisher has id-token write.
No tag, GitHub release or deployment is needed.

All package states must form a verified prefix before writes begin. After a
successful write the job makes at most six read-only verification attempts
five seconds apart. There are no automatic publish retries.
After a timeout or partial success stop. Inspect npm for each exact version,
dist-tags, downloaded SHA512, trusted publisher and provenance subject,
workflow, branch and SHA. Record URLs and verify signatures with
`npm audit signatures` in the installed npm consumer. Do not retry on ambiguous
absence, delayed propagation, conflicting bytes, a moved branch or wrong
provenance. After independently confirming the missing suffix and obtaining
approval, a new publish dispatch against the same evidence skips only verified
versions. Never overwrite or move tags to repair drift.

## Clean public acceptance

After propagation and any package-manager minimum age, use empty directories,
clean caches, the public registry and no overrides. Use distinct destinations.

```sh
npm create @takazudo/zudo-composer@latest -- my-site
npm create @takazudo/zudo-composer@0.1.0 -- pinned-site
npx @takazudo/create-zudo-composer@0.1.0 another-site
```

Repeat on an occupied destination and verify no changes. Inspect the populated
CMS, identical source and delivered asset bytes, exact aliases, one physical
contract and runtime, no creator dependency, no Git or local lockfile paths.
Commit the seed in a disposable project and clone it. Run pnpm install
--frozen-lockfile, pnpm check, pnpm build:site and pnpm dev. Check cold optimization and the studio after startup. Record the
results before any downstream migration.
