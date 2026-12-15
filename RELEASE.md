# Composer stable npm release

This procedure covers public npm only. Leave hosted delivery stopped. A source PR,
its merge and a dry run grant no release authority. Keep Git consumers on their
existing commits until separate adoption approval.

## Reviewed release PR

On Linux review the values in scripts/npm/pack.mjs and the independent ordered
allowlist in release.mjs and check.mjs. Bump by PR. The source manifests retain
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
For later runtime-only releases review and pin a previously published contract's
original evidence separately before changing the release allowlist. The current
verifier requires provenance from the candidate revision for every existing item.

Require independent review of the release scripts, runbook, workflow and archives,
current-head checks and repository approvals. Require protected main with PR
review and successful CI, review of workflow changes, restricted dispatch,
and the GitHub environment npm-production restricted to main with independent
review and self-approval disabled. Confirm these settings before enabling trust.
Verify maintainers, scope access and each version on npm. A public 404 alone
cannot establish ownership or reserve a name. Stop for any conflict.

## Rehearsal and evidence

Use Node 24.22.3 with bundled npm 11.19.1 and pnpm 11.5.2. From a clean checkout
install frozen, run pnpm no-deploy:check, then run the following locally.

```sh
node scripts/npm/pack.mjs archives
node scripts/npm/check.mjs archives/manifest.json
sha256sum archives/manifest.json
for archive in archives/*.tgz
do
  tar tvzf "$archive"
done
```

On integrated main after green push CI dispatch publish-composer.yml in dry
mode with the full reviewed main revision and 0.1.0. Record CI and rehearsal
run IDs, SHA, dry artifact ID, manifest SHA256, each SHA512 integrity and the
reviewers. Download and verify the artifact against those values. Retain evidence
externally before artifact expiry. Rehearse again after any change to main.
A skipped job, missing evidence or mismatch is a stop.

## First package creation by the account owner or delegate

Check [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
and package settings for each name. If npm supports configuring trust before
the first version, configure all three as below. Otherwise use the authorized
one-time interactive path for the real reviewed archives in order. On a trusted
machine use npm login via the browser with 2FA, confirm the intended account
with npm whoami, and for each verified file use
`npm publish ./<archive>.tgz --access public --tag latest --ignore-scripts --fetch-retries=0 --registry=https://registry.npmjs.org`.
Confirm the exact name, latest, downloaded integrity and maintainer before the
next file. Logout afterwards. Never create a placeholder, stage a release,
bypass 2FA, or put a credential into Actions. Interactive publication lacks
Actions provenance. Require explicit acceptance of that exception or stop.
Do not feed a manually created prefix to the OIDC resume path.

In each package's settings add GitHub Actions with owner Takazudo, repository
zudo-composer, workflow filename publish-composer.yml and environment
npm-production. Enable direct publishing only. Verify all bindings and require
2FA with traditional tokens disallowed according to owner policy.

## Direct OIDC release and recovery

Only on explicit authorization dispatch the same workflow on main in publish
mode with identical revision and version, dry run ID and manifest SHA256.
Review the environment request against the recorded evidence. The Linux build
recreates the dry bytes, and only the isolated publisher has id-token write.
No tag, GitHub release or deployment is needed.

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
