# Composer stable npm release

This procedure covers public npm only. Leave hosted delivery stopped. A source PR,
its merge and a dry run grant no release authority. Keep Git consumers on their
existing commits until separate adoption approval.

## Reviewed release PR

On Linux change scripts/npm/policy.json by reviewed PR. Its version sets
both runtime and creator. Its contract must match the contract source manifest
and remain compatible with the Git peer range. Only stable versions are allowed.
The first release uses the following versions. The source manifests retain
the Git and workspace identities. The archives publish in this order.

| Registry identity | Stable version | Archive |
| --- | --- | --- |
| @takazudo/zudo-composer-component-contract | 1.0.0 | takazudo-zudo-composer-component-contract-1.0.0.tgz |
| @takazudo/zudo-composer | 0.1.0 | takazudo-zudo-composer-0.1.0.tgz |
| @takazudo/create-zudo-composer | 0.1.0 | takazudo-create-zudo-composer-0.1.0.tgz |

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
names verified for all three records. The empty list intentionally blocks
publication until the owner supplies that evidence. A 404 cannot prove ownership.

## Rehearsal and evidence

Use Node 24.22.3 with bundled npm 11.19.1 and pnpm 11.5.2. From a clean checkout
install frozen, run pnpm no-deploy:check, then run the following locally.

```sh
pnpm exec tsc -b packages/component-contract --force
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

## First package creation by the account owner or delegate

Check [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).
If a package record does not exist, stop before direct publication. Only the
owner or assigned account delegate may perform a separately approved bootstrap.
No CI step stages packages, manages trust, or creates placeholders.

**Preferred path for OIDC on all stable versions.** The
[npm staging documentation](https://docs.npmjs.com/staged-publishing/) describes
a public 0.0.0-stage placeholder for a new name. It does not guarantee a
particular tag map or trust configuration. Only with explicit approval for
that public side effect, the delegate may use the interactive first-name
procedure outside CI. Do not approve a staged stable release. Verify the
pending queue, package settings, ability to configure direct trust and
placeholder persistence after resolving the staged request. Stop if uncertain.
Record the full metadata and downloaded tarball digest. For each package add
a reviewed previous entry with kind `placeholder`, version `0.0.0-stage`,
integrity, exact observed tags ({} if absent), and approval linking to an
owner approval comment on this repository's issue or PR. Check the author
and scope of that comment during source review. Only the sole placeholder
version is allowed. Any tags must point to that version. Confirm all three
baselines and rerun integrated rehearsal after this policy PR.

**Separate manual exception.** If placeholder bootstrap is unavailable, obtain
specific owner authorization for the loss of Actions provenance before any
interactive stable publication. Use only the three verified rehearsal tarballs
in order, with browser authentication and 2FA on a trusted machine. Check each
download before continuing and sign out afterwards. For offline verification
place the reviewed manifest.json and registry-downloaded tarballs in a new
directory. Beside each archive save its full record as <filename>.record.json
and an approval file <filename>.approval.json containing kind `manual`, approval
comment URL, and archive equal to that entry in the approved manifest.
Run `node scripts/npm/verify-bootstrap.mjs DIRECTORY MANIFEST_SHA256`.
Verify comment authorship and scope separately. This offline check makes no
provenance claim and cannot authorize an OIDC skip. Never mix a manual prefix
with automatic resume. Before transitioning from a manual history, require
a separately reviewed trust transition and new version plan.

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
Commit the seed in a disposable project and clone it. Run corepack pnpm install
--frozen-lockfile, corepack pnpm check, corepack pnpm build:site and corepack
pnpm dev. Check cold optimization and the studio after startup. Record the
results before any downstream migration.
