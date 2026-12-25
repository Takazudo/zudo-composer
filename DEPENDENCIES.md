# Dependency pins

The manifests and lockfiles hold the numbers; this file holds the reasons.
Record a new reason when you add a pin; do not add dated upgrade logs.

## Install scopes

There are five independent install scopes: the root workspace (including
`doc/`), and `styleguide/{sample,shop,landing,blog}`, each with its own frozen
lockfile. They are separate on purpose: the zudo-sg engine must never enter the
root lockfile, and each catalog keeps its own preview toolchain. Run
`pnpm install --frozen-lockfile` and `pnpm dedupe --check` per scope; never
delete or hand-edit a lockfile, force an install or change hoisting.

Root `autoInstallPeers: false` is required: `packages/ui` declares the
unpublished contract as a peer only, and with auto-install pnpm would try to
fetch it from npm (reason in `pnpm-workspace.yaml`).

## Exact pins and why

- **ZFB family (`@takazudo/zfb`, `zfb-runtime`, `zfb-md-wasm`)** is exact
  everywhere, including the root and `packages/image-editor` peer. The tool, its
  editor and every pack must run on one zudo-react runtime instance, and the UI
  pack, `doc/` and `styleguide/sample` must resolve one md-wasm. Move the whole
  family together in every scope, including `packages/ui` (which needs a new
  handoff commit; see `packages/CLAUDE.md`).
- **zudo-doc / zudo-sg / zdtp** follow the ZFB family by peer coupling. `doc/`
  uses caret ranges; the styleguides pin Doc exactly. Check zudo-sg's peers
  before raising Doc or ZFB: a styleguide cannot move past what zudo-sg accepts.
- **Hosted public consumer** (`scripts/install-hosted-consumer.mjs`) installs
  with `strictPeerDependencies: true`, so every engine peer, including the five
  CodeMirror packages zudo-sg requires, is pinned exactly there. Update it with
  each ZFB/Doc/SG move.
- **`@takazudo/zudo-artifacts-store`** is exact and named by version in
  `docs/artifacts-sync.md`. No reason is recorded; it is a first-party 0.x
  package, so treat any bump as a possible sync format change and update that
  page with it.
- **`@anthropic-ai/sdk`** is exact: Content-AI calls the Messages API through
  "the pinned SDK" (`server/config/assistant.ts`), and the SDK decides the
  request contract. 1.x sends `anthropic-version: 2026-10-21` and the key as
  `Authorization: Bearer`, which a host's gateway sees. Treat a bump as a
  provider behavior change and test Content-AI.
- **`cf`** matches the exact pin in zudolab/zudo-doc; the hosted-demo pipeline
  depends on its `workers versions`/`deployments` commands.
- **Node and pnpm** come from `mise.toml`; `packageManager` and `engines.pnpm`
  must agree because `pnpm pack` strips `packageManager` (see `docs/creator.md`).
  Node 25+ ships a global `localStorage` that shadows jsdom's, so Vitest workers
  run with `--no-experimental-webstorage`.
- **TypeScript is two packages in the root**, as in zudo-sg. `@typescript/native`
  is TypeScript 7 and supplies `tsc`. `typescript` is an alias of
  `@typescript/typescript6`: version 7 has no JavaScript API yet, and
  typescript-eslint, `rollup-plugin-dts` and this repository's scripts import
  it. A created host gets version 7 only, as plain `typescript`.
- **The contract keeps its own TypeScript 6 and Vitest 4.** Its handoff is the
  exact `package.json` and `dist`, and version 7 writes other bytes into `dist`.
  `pnpm contract:build` uses the contract's own compiler. Do not make the
  contract a project reference of the root `tsconfig.json`: the root's `tsc -b`
  would rebuild it with version 7. Run its scripts with `pnpm --filter`, because
  `pnpm -C packages/component-contract` installs a second dependency tree there.
- **Git-hosted contract builds** are approved only by the repository-URL key in
  `allowBuilds` (pnpm 12 ignores the bare package name).

## minimumReleaseAge exclusions

Keep pnpm's default minimum release age. Add only exact
`minimumReleaseAgeExclude` entries for first-party releases newer than the
window, in the scope that installs them, and prune them once they age out. Never
adopt a scaffold's broad `minimumReleaseAge: 0`. To swap a version, list old and
new with `||`, install, then prune the old one (details in
`pnpm-workspace.yaml`).

## Scaffold-derived files

`doc/` started from `create-zudo-doc` (Drift theme, English, writing skill,
doc history, dynamic page transition). These files track the scaffold and must
be compared against a freshly generated reference project of the new version on
each zudo-doc bump: `doc/AUTHORING.md`, `doc/CLAUDE.md`, `doc/package.json`,
`doc/pages/docs/[[...slug]].tsx`, `doc/pages/index.tsx`,
`doc/scripts/check-links.js`, `doc/src/styles/global.css`, `doc/tsconfig.json`,
`doc/zfb.config.ts` and `.claude/skills/zudo-doc-writing/SKILL.md`. Deliberate
deviations: no nested `doc/` workspace (the root owns workspace and release-age
policy), no generated `trustPolicyExclude`, local brand favicons and social
card, and no MCP or agent-export features.

The styleguides' `package.json`, `zfb.config.ts`, `zudo-sg.config.mjs`,
`tsconfig.json`, `src/styles/global.css` and token-panel bootstrap track the
`create-zudo-sg` template, including its Vite and TypeScript versions
(`scripts/build-corpus.ts` needs the JavaScript API that TypeScript 7 lacks).
They deliberately keep a separate pack preview graph with its own Vite
configuration, browser-rendered thumbnails, a host-owned detail route and the
exact Git handoffs.
