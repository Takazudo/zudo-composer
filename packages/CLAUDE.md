# Packages

`packages/component-contract` and `packages/ui` are package-only handoffs: the
root tree of each handoff branch must equal the package directory byte for byte.
Do not add files (including a CLAUDE.md) inside either package.

## Changing handoff bytes

A byte change under `packages/ui` (or `packages/component-contract`) needs a new
package commit, parented on the previous one so `package/ui-v1`
(`package/component-contract-v1`) fast-forwards. In the same change:

- record the new commit in `ui-handoff.json` (`contract-handoff.json`),
  `scripts/ui-pack-identity.mjs`, README and the root `CLAUDE.md`;
- bump the exact Git pins in `styleguide/sample/package.json` (and, for the
  contract, the three demo styleguides); `pnpm sg:pins` enforces them;
- run a clean frozen install, `pnpm contract:conformance`,
  `pnpm contract:negative-scan`, `pnpm contract:external-install -- --exact` /
  `pnpm ui:external-install -- --exact`, and the full unit/artifact/browser
  gates, which prove the 12-component runtime/CSS/WASM set;
- regenerate every demo host (`pnpm cms:regenerate`), because a pack change
  changes the build identity.

Stories never live under `packages/ui`; they belong to `styleguide/sample`.

## Demo hosts

`packages/demo-*` are consumer hosts discovered on disk. They never enter the
published tarball, and their generated `site-project.json`/CMS records are
regenerated, never hand-edited (see the root `CLAUDE.md`).
