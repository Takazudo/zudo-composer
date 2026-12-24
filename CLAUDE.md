# Repository guidance

## Composer adoption

Load `docs/structural-authoring.md` before ownership, host rendering, capture, AI
or consumer acceptance work. Pinsel is the acceptance consumer
(https://github.com/zudolab/pinsel/issues/51). The clean-break authority below
does not apply to consumer drafts or recovery stores.

## Ownership boundaries

This repository is the permanent home of `zudo-composer`, an installable
authoring **tool**, not an application with its own content. It owns the
Composer document model, source generation, reuse rules, chrome, preview
renderer and same-origin iframe protocol; the Content model, Entry library and
authoring UI; the Mapping binding model, resolver and authoring UI; the
Sitemapper page-tree model, library, authoring UI and Composer-catalog
integration; and the Assets metadata model, library route and upload/delivery
boundaries.

A host project installs this tool, writes one `zudo-composer.config.ts` at its
own root, and owns everything the tool authors into that host: its
**components** (code: host-local source through the host's own `exports`
self-reference, or an installed themeset package; never a path), its
**templates** (data: a Composition with `publication.kind` `"global-template"`;
there is no templates directory or template file format) and its **CMS data**
(rooted at `dataDir`/`assetsDir`).

The repository owns its dogfood pack in `packages/ui` (`@zudo-composer/ui@0.1.0`,
pack identity `@zudo-composer/ui@1.0.0`). Its focused `@takazudo/zfb-md-wasm`
dependency is allowed for `ProseMd` in `packages/ui` only. No zudo-doc, zfb
application runtime/config, virtual-zfb or styleguide registry may enter the
tool. The tool never lists, bundles or falls back to the pack: there is no dual
provider and no fallback registry.

Authoring routes are `/`, `/composer`, same-origin `/composer/preview`,
`/content`, `/mapping`, `/sitemapper` and `/assets`. `/site` and
`/website-preview` are visitor documents that always open in their own tab.
Emitted files live under `/assets/`; host public assets under
`/uploaded-assets/`. Upload authoring is dev-only. Keep Vite base `/` and keep
the preview graph isolated from a consuming host's file-provider plumbing.

SiteProject (provider-scoped graph, whole-project apply, active identity/CAS
revisions, immutable builds, diagnostics) is specified in
[`docs/site-project.md`](./docs/site-project.md). Hosted Content adapters live
under `src/hosted-content` (see `docs/hosted-content.md`); the host owns
authentication, D1 persistence and production providers.

## Clean-break authority

There are no users or persisted production data. Prefer one current schema and
replace provisional routes, storage/source layouts and file-provider formats
outright. Do not add migrations, redirects, aliases, legacy fallbacks,
compatibility shims, or compatibility fixtures for old schemas. The same applies
to this project's public surface: hosted demo domains, Worker names, target keys
and demo package names may be renamed or retired without redirects.

This authority covers only this project's current state. It never permits
destructive changes to unrelated repositories, user files, hosting resources,
domains or credentials. Deleting or unbinding this project's live Cloudflare
Workers and domains is a user-performed or user-approved step.

## Generated demo hosts

Each demo host's `site-project.ts` is authored source; its `site-project.json`
and ready CMS records are generated reader fixtures. Never edit them by hand. A
storage format, workspace layout, compiler, component pack or authored source
change, or a changed build identity, must regenerate **every host atomically in
the same PR** with `pnpm cms:regenerate`, then pass `pnpm cms:check`. Stop
authoring and preserve local CMS edits first; commit `scripts/cms-fixtures.json`
with the generated files. Do not exempt a baseline or relax readers. See
[the procedure](docs/site-project.md#regenerating-committed-hosts).

## Package handoffs

The component-contract handoff and the UI-pack handoff are separate: each has its
own handoff file, fast-forward branch and gate. External hosts install them only
by exact root Git spec:

- `@zudo-composer/component-contract@1.0.0` (`contract-handoff.json`,
  `package/component-contract-v1`):
  `git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0`
- `@zudo-composer/ui` (`ui-handoff.json`, `package/ui-v1`):
  `git+https://github.com/Takazudo/zudo-composer.git#5b713f77d811dd405db35c2d9cbb6d228ce56de4`

Never use a branch/tag, sibling checkout, `workspace:`, `file:`, `link:`,
`path:`, copied source or a pnpm Git subdirectory selector for an external host.
Inside this monorepo both are `workspace:*` devDependencies. `pnpm
handoff:boundary` requires the two specs above in this file and README, so a
handoff bump updates both. The byte-change procedure is in `packages/CLAUDE.md`.

## Deployment

Hosted-demo production delivery is enabled (owner decision D1, epic #1139) and
redeploys after a successful `main` CI run. Never dispatch it, and never run
`cf deploy` without `--dry-run` or any `cf workers versions`/`deployments`
command, from an agent session. `pnpm no-deploy:check` enforces this; rules for
the pipeline itself are in `scripts/hosted-demo/CLAUDE.md`.

## Gates

- Install with `pnpm install --frozen-lockfile`.
- `pnpm check` is the aggregate gate. It needs network, Playwright Chromium and
  exclusive port 4175.
- Browser lanes (`test:browser:host`, `test:browser:site-project`,
  `test:browser:demos` on 4176, `test:browser:demo-editor` on 4175) each own one
  machine-global port: never run two at once, or alongside `pnpm check`. Lanes
  never rebuild; prepare artifacts first (`pnpm demo:build-sites`,
  `pnpm demo:build-editors`).
- `pnpm test:browser:content-ai:real-cli` is opt-in, never in CI or `check`, and
  makes a real model call (see `docs/local-operation.md`).
- The consumer-boundary ledger must stay empty; scan actual creator templates and
  complete generated output before packed dependency rewriting.
- Do not weaken frozen install, negative dependency scans, the exact package
  handoffs or the 12-component runtime/CSS/WASM proof to make a gate pass.
- Everything `package.json` `files` lists is packed (`bin/`, `server/`, `src/`,
  `plugins/`, `templates/host`, the listed `docs/*.md`) plus README. After
  changing any packed file, commit the content first, then run
  `node scripts/check-hosted-payload.mjs --write verification/hosted-content/current-payload.json`
  on a clean tree and commit that attestation separately.

## Provenance

The application was ported from
`Takazudo/zudo-sg@f1206f3b82bdbfff791dcaf5d9918c2afdda0ae2`, and `packages/ui`
from zudo-sg package commit `6b0826cdaa14d9888e58c795ee015f70e2c5cbdf`, without
history grafting. These are provenance only, not continuing ownership or
permission to reuse zudo-sg infrastructure.
