# Dependency modernization evidence

Recorded 2026-10-11 for delivery A (#896), based on main
`cd373870b56102e5eec59ddb3883bfc1926bd56b`. Delivery B (#897), which migrates
all four styleguide shells, remains separate. This is an implementation-stage
record: pending verification below is not a passed gate or delivery claim.

## Census and baseline

All 18 tracked manifests were inspected: root, doc, four fixtures, eight
packages and four standalone styleguides. They contain 164 dependency,
devDependency and peerDependency declarations covering 46 distinct names.
The five install scopes remain root (including doc), Sample, Shop, Landing
and Blog. Root `autoInstallPeers: false` remains intentional. No lockfile was
deleted or hand-edited, no forced install or hoisting change was used, and
precise release-age exclusions are retained instead of adopting the scaffold's
broad `minimumReleaseAge: 0`.

Baseline frozen installations, documentation build and all four styleguide
builds were captured before edits. Baseline `dedupe --check` ran in all five
scopes; the logs reported no deduplication delta. A lexical detector was used
only for leads, then checked against imports, scripts, config, generated
output and the active native-editing branch. No removal quota or utility
replacement was introduced. PR #893 and its branch remain untouched.

| Scope | Baseline raw lock records | Current draft records | Delta | Baseline advisory entries (high/moderate/low) | Current audit |
| --- | ---: | ---: | ---: | --- | --- |
| Root + doc | 657 | 678 | +21 | 20 (7/8/5) | 0 advisories |
| Sample SG | 212 | 212 | 0 | 5 (1/1/3) | 0 advisories |
| Shop SG | 208 | 207 | -1 | 2 (1/0/1) | 0 advisories |
| Landing SG | 208 | 207 | -1 | 2 (1/0/1) | 0 advisories |
| Blog SG | 208 | 207 | -1 | 2 (1/0/1) | 0 advisories |

Counts are keys in each lockfile's `packages` map, not installed disk packages
or unique vulnerabilities across scopes. No baseline critical advisories were
reported. Root's change comprises 80 removed and 101 added records; platform
packages and the new framework graph contribute to the increase. Sample has
41 removed/41 added records; each other SG has 29 removed/28 added. Removing
and re-adding the optional-peer parents also refreshed their supported CodeMirror,
Inquirer, Lezer, PostCSS and utility ranges. No parent version changed. These
are actual lock deltas, not a blanket reduction or unchanged-output claim.

Final `dedupe --check` passes for all four SGs. Root returns a nonzero
dedupe finding: refreshed workspace Vitest resolves Vite 8.3.4/Rolldown 1.2.13,
while the application retains Vite 8.2.2/Rolldown 1.2.6. Applying dedupe would
upgrade the application bundler and also coalesce esbuild/platform records.
Decision: KEEP this supported duplication in A to avoid an unrelated application
bundler migration. This is not reported as a passing root dedupe check.

Disposable session evidence is under `/workspace/dependency-evidence`:
`manifests-baseline.json`, `census.md`, five `*-baseline-{audit.json,dedupe.log}`
sets, `root-after-audit.json` and `root-lock-delta.json`. Baseline SG tarballs
and fingerprint records preserve routes, HTML visible text/links, CSS,
generated source and asset hashes. They are local verification evidence, not
repository artifacts or a substitute for final CI.

## Security decisions

Root's refreshed audit reports zero entries at every severity. Supported
parent updates and targeted resolution refreshes address YAML 2.8.3,
DOMPurify 3.4.16, brace-expansion 5.0.12, source-map-js 1.2.2,
smol-toml 1.9.1, sharp 0.35.5 and undici 7.29.1/7.30.0. Direct declarations
remain where the source imports them.

Wrangler's exact pin moves from 4.130.0 to 4.149.0. Its published exact
Miniflare child moves from 5.20260908.0-alpha to 5.20261006.1-alpha, supplying
sharp 0.35.5 and undici 7.29.1. The workerd tuple moves from 1.20260908.1 to
1.20261006.1; esbuild moves from 0.28.1 to 0.28.2. This preserves parent-owned
coupling rather than forcing transitive versions. Both Wrangler and Miniflare
retain Node >=22. Published tarballs and path-level comparisons were inspected;
the delta is substantial, not a claim of unchanged implementation bytes.
No deployment or release was performed to validate this change.

## REMOVE, KEEP and DECIDE

| Decision | Dependencies / scope | Evidence and consequence |
| --- | --- | --- |
| REMOVE | doc's direct `preact` and `preact-render-to-string` | zudo-doc 6 removes its core Preact peer; the published scaffold and local route now use zudo-react. Migrated doc type/content check and real build pass. Application and preview Preact remain. |
| REMOVE | KaTeX in all four SGs | No source/config/generated MathBlock or enabled math feature was found. Published defaults disable math, but zudo-doc 5 and 6 still expose optional peer `^0.16.0`, incompatible with patched >=0.18.2. Manifest removal alone retained stale optional-peer resolution. A disposable proof removed both doc/SG parents with supported `--lockfile-only` commands and re-added their exact original specs; the same sequence now passes in all four hosts without lock deletion, manual edits or overrides. All four frozen installs, audits, builds and current-head CI computed-style checks pass with no resolved KaTeX. Final cleanup comparison preserves every route, visible text, link and all 128 CSS assets (32 per host). |
| KEEP | SG `diff` for this delivery | Although history is disabled, baseline common islands contain dormant history implementation and a diff chunk. Removing the dependency requires separate lost-chunk and behavior review; lexical non-use is insufficient. |
| KEEP | doc `diff` and history server | `docHistory:true`, dev scripts and history comparisons consume these optional peers. |
| KEEP | CodeMirror family and `@lezer/highlight` | Direct editor/formatting and markdown integration imports; active native-editing work uses this graph. |
| KEEP | direct sharp, YAML, Rollup and rollup-plugin-dts | Image optimizer, no-deploy checks and public-entry bundling directly consume these packages. |
| KEEP | Preact, renderer, Tailwind and Vite plugins in application/demo/preview scopes | Actual runtime, creator templates and build configuration need them. Doc's Wind migration does not remove those consumers. |
| KEEP | SG direct esbuild and Blog renderer | Preparation scripts and Blog route fixtures import them directly; transitive availability is not ownership. |
| KEEP | Zod and workspace fixture/contract/UI declarations | Validation and package-boundary/conformance fixtures require direct ownership. No replacement machinery is justified. |

Generic `.katex` CSS selectors and dormant history code already occur in
baseline output. The evidence is absence of rendered math/history UI and
feature usage, not absence of every engine byte. Final SG cleanup comparisons
must preserve actual routes, visible content, links and CSS; Sample's parser
change requires separate behavior evidence rather than global byte equality.

Deliberate duplication remains: independent install scopes; the transitional
2.22.x SG engine versus 4.3.3 doc/UI parser; TypeScript 5.9 versus 6 tooling
ranges; direct image tooling versus Miniflare's exact sharp ownership; and
undici's separate compatible parent ranges. Common-version pnpm resolution
may share physical modules. Artificial duplicate packages are not required.

## Published documentation migration

The registry's current published targets were verified as zudo-doc/history/
create-zudo-doc 6.0.0 and aligned ZFB/runtime/md-wasm 4.3.1. zdtp 0.8.6 and
zudo-sg 0.5.0 are the later catalog targets, not a claim that delivery A
already migrated the four shells.

Fresh 5.28.0 and 6.0.0 scaffolds were generated outside the checkout with
pnpm 11.5.2 and `--no-install --no-git`. Full three-way reconciliation is
recorded in [ZUDO_DEPS_PINS.md](ZUDO_DEPS_PINS.md), including generator gitHead
`b4f974598b27064a092eeadb5b2e5559078a8bb9` and registry integrity. Public
CSS/tsconfig are updated for Wind/zudo-react; the doc route uses the public
`DocHistoryBoundary` and canonical config export. The link checker, home
route, favicons and relocated writing skill are unchanged upstream/current.
English content, Drift, five categories, metadata/footer, wide home, search,
history, sidebar/TOC, assets, dynamic navigation and llmsTxt remain selected.
No MCP or agent-export feature was added.

## Focused parser and package handoff

Published md-wasm 4.3.0 -> 4.3.1 tarballs differ only in README, package
metadata, shipped-artifacts manifest and the four WASM binaries. Shipped
JavaScript parser APIs did not change. The focused render WASM remains
2,197,301 bytes, but its SHA-256 changes:

- 4.3.0: `405a6b1cff82801683645fa94ab22573cc3f7c07793b0791c39dacbc27286425`
- 4.3.1: `78ccf16f881fbc81339ae328f1e7dcc18928a984449467a09f5514ae4116e467`

The UI keeps focused `/render`, its Preact/Tailwind runtime, and DOMPurify
sanitization. The isolation test now proves owner declarations and focused
imports, meaningful HTML/CJK/GFM/highlighting, frontmatter diagnostics and
recovery through both owners. It no longer demands unequal module paths or
compares a module to itself. Existing built-artifact checks verify the emitted
render WASM size/digest against the published manifest, one glue module, and
absence of compiler/parse/highlight-only payloads; the final distribution gate passes with 34 assets, one render WASM and one glue module.

UI package handoff is now `776fb59a46bb53ceb0fa1ff823e83fae764597ac` on
`package/ui-v1`, following `ed372ac37a24485ed469554822db38c8ec1a334e`.
Remote package bytes were read back and show md-wasm 4.3.1 and
DOMPurify `^3.4.16`. The contract pin remains
`c0b452da075b66757c60bd0d721a47062d4354d0`. Sample's exact Git dependency
and handoff records are updated together. Exact external-install and
handoff/tree checks passed against this exact package commit. CMS regeneration processed all
four discovered hosts, with generated records retained in the same change.
The container default umask 0077 was detected by the packed portability gate;
generated contract files were normalized to 0644 and directories to 0755, including
the dist root and tracked source ancestors, and regeneration rerun with
umask 0022. Identity records were produced by the canonical generator only.

## Verification status and holds

Observed passing evidence: root frozen install; migrated doc content/types,
real artifact build (299 files, 29 routes), links (1,090 inspected), images,
and Wind audit with `--fail-on error`; lint/typecheck; 16 focused parser/UI
files with 95 tests; and four-host CMS regeneration. The Wind audit reports
one informational dynamic-construction observation (`docs;`), no errors.
History generation remains the existing local default unless
`GEN_DOC_HISTORY=1` is set; a local build is not proof of historical data.

Final local build, distribution boundary, preview style isolation, doc check and
all four SG builds pass. The cleanup comparator preserves route JSON, all 125
HTML pages (normalizing only the islands-entry filename hash), visible text,
links and all 128 CSS assets (32 per host) byte-for-byte. Sample's intended render WASM update
is verified separately. Five final audits contain zero advisories; four SG
frozen installs and dedupe checks pass. Root duplication is retained as above.

Exact Git UI/contract external installs, public installed-package verification,
conformance/negative boundaries, consumer/creator/provider/headless boundaries,
CMS checks and package handoff checks have passing evidence. Independent review
of final delivery A commit `08facd508648c5bfb2e2b02ed127b8858ae99e46` found no
remaining source finding. All 22 jobs in final-head CI run
38160898345 (linked from PR #898)
passed, including the full unit, build, packed-host and browser lanes.

Supplementary doc browser checks pass for English content/navigation, wide home,
search and repeated SPA navigation, computed theme, sidebar/TOC visibility,
history dialog/error handling and mobile escape/focus. The default local build omits history artifacts. A separate scratch run
generated all 28 histories from real, nonshallow Git; three configuration
revisions match exact git content. The published 6.0.0 loopback history server
returns the same payload, and browser revision selection, real added/removed
diff lines, same-version Compare disabling, reopen and Escape/focus all pass. Local pinned Chromium download returned HTTP 403, so this
supplementary probe explicitly used system Chromium; CI uses pinned Playwright.

Local aggregate checks exposed two environment defects: umask 0077 and cached
0600 package metadata broke permission-sensitive identities, and stale private
workspace hoists exposed an undeclared image-editor package to Vitest. Canonical
0022 generation plus a fresh pnpm store passes unchanged public verification;
focused unchanged digest tests pass. A clean frozen scratch installation proves
the hoist assertion passes without changing configuration or tests. A clean root frozen reinstall under pnpm 11.5.2 now passes; both unchanged
focused files pass all seven tests. Earlier aggregate failures are
not represented as a passing aggregate invocation.

Delivery B is recorded separately below; delivery A's transitional compatibility
proof remains against the four original hosts.

Conditional merge authority does not authorize the production deployment
triggered after successful main CI. Before any merge, an already-authorized
control must be verified; otherwise retain the reviewable PR and hold merge.
No workflow disabling, secret/trigger alteration or deployment permission is
inferred. Issues close only after their recorded scope integrates; B and its
parent/tracker are not complete merely because A is prepared.


## Delivery B: published catalog shells and owned Preact previews

Delivery B starts from reviewed A commit
`08facd508648c5bfb2e2b02ed127b8858ae99e46`. The disposable Sample experiment
proved the public API route and actual preview before the other three migrations.
All four independent hosts now declare zudo-sg `^0.5.0`, zudo-doc `6.0.0`,
ZFB/runtime/md-wasm `4.3.1` and zdtp `0.8.6`. Original declaration operators
and the five install scopes remain intact. Sample retains the exact UI Git
commit documented above; the three demos do not acquire that dependency.
Scaffold and release provenance is in [ZUDO_DEPS_PINS.md](ZUDO_DEPS_PINS.md).

The shell uses published zudo-react/Wind exports. A host-owned detail route
composes public `StyleguideLayout`, `CodePanel`, `DetailWorkbench`, registry and
doc chrome/context factories. It preserves source/copy, live CSS, controls,
resizing and token entry points without importing private engine routes.
A single actual story corpus generates serialized descriptors and preview-loader
identities; render functions and VNodes remain in the separate Preact bundle.
Actual pack CSS uses its own Tailwind build before ZFB. Real settled browser
captures supply thumbnails. The preserved census is 101 stories and 339 variants:
Sample 12/71, Shop 35/105, Landing 30/90, Blog 24/73. File and variant counts
are deliberately distinguished; Shop's `cart-page` file retains slug `cart-lines`.

The same-origin `/components/preview` receiver validates origin, source,
protocol version and identity, replays readiness, handles props/resolved theme,
reports border-box height and cleans up navigation. Token overrides use the
public token receiver. Controls wait for activation and preview readiness;
reset remains props-only. Shell and preview TypeScript projects preserve their
respective JSX runtimes. All shells extend the published doc base configuration.
Generated corpus, preview and thumbnail outputs are ignored and rebuilt; dev
watching serializes regeneration before restarting the public ZFB CLI.

### B terminal dependency decisions

- **KEEP** direct Playwright 1.62.1, Vite 7.3.7, Tailwind's Vite adapter and tsx
  in each host: they own the actual preview compiler and settled browser
  thumbnail pipeline. Browser installation precedes host builds in CI.
- **UPDATE** Vite 7.3.5 to supported same-major 7.3.7. Full audits exposed
  GHSA-g7r4-m6w7-qqqr through esbuild 0.27.7; the patch permits esbuild 0.28.2,
  now resolved in all four locks. No override or advisory suppression was used.
- **REMOVE direct declaration** of preact-render-to-string from Sample, Shop
  and Landing after checking source, configuration, dev/build and thumbnail
  consumption. Preact's optional renderer peer still retains it transitively;
  this is not a claim that the package disappeared from the resolved graph.
- **KEEP** Blog's renderer: its active route fixture check imports it directly.
- **KEEP** diff for the public doc common-engine path. **KEEP REMOVED** KaTeX:
  B starts from A's verified unused-math removal, not the disposable spike lock.
- **PRUNE** only obsolete exact release-age entries (4.3.0/2.22.x); preserve
  precise current exceptions and root `autoInstallPeers: false`.

No utility replacement was required. No forced removal quota, lockfile deletion,
manual lock editing, broad override, forced install or hoisting change was used.
The separate host compiler/browser graphs and root Vite/Vitest duplication are
intentional; no reduction claim is made for the new architecture.

### B lockfile and census delta

Counts include every package/platform key. Root remains 678 records, unchanged
from A (baseline 657). All 18 tracked manifests remain; declarations total 171
across 45 names, compared with A's 158/45 and baseline 164/46.

| Scope | A to B records | Added / removed vs A | Baseline to B records | Added / removed vs baseline |
| --- | --- | --- | --- | --- |
| Sample | 212 to 248 | 47 / 11 | 212 to 248 | 88 / 52 |
| Shop | 207 to 244 | 48 / 11 | 208 to 244 | 76 / 40 |
| Landing | 207 to 244 | 48 / 11 | 208 to 244 | 76 / 40 |
| Blog | 207 to 244 | 48 / 11 | 208 to 244 | 76 / 40 |

All five final full-graph audits report zero advisories, including development
dependencies. The four SG frozen installs and `dedupe --check` pass. Root retains A's
reviewed lock and deliberate dedupe finding. Final aggregate and browser evidence
will be recorded on the exact delivery B PR head; in-progress checks are not
represented as passed. Both deliveries remain unmerged until the authorized
production-deployment control and ordered integration gates are satisfied.


The former Sample stylesheet unit assertion required UI/Tailwind and doc chrome
in one global stylesheet. That assumption is intentionally retired by the
separate-preview architecture: its replacement verifies current published shell
CSS exports, absence of pack/Tailwind imports from the shell, and actual UI CSS
plus story/preview scan roots in the independent preview. Existing computed-style,
mobile drawer and token-edit behavior assertions remain intact. The focused
stylesheet suite passes all 12 tests.

Final local host builds, artifact checks and Wind error audits pass. All 339
actual variants pass browser rendering and catalog interaction checks, including
real Shop cart/checkout, Landing pricing/signup, and Blog comment/newsletter
state changes. Sample's watched story/metadata/CSS/thumbnail edit and restoration
pass. The first refreshed Sample build had inconsistent server/client identities;
its inputs overlapped a README edit. With inputs frozen, a clean public rebuild
produced matching identities and passed the complete browser/dev proof. This
observation is not labeled a demonstrated upstream defect. The first B CI run
found a prohibited run URL in these records and a test locator selecting a
hidden sidebar link. Portable run IDs and a unique actual catalog-card locator
correct those defects without bypassing the handoff gate or browser assertions.
Final exact-head CI and any later corrections are recorded on PR #899.

## Round 906 registry bump

All `@takazudo/*` registry dependencies moved on their existing channels and
operators: ZFB/runtime/md-wasm 4.3.1 -> 4.3.3, zudo-doc/history 6.0.0 -> 6.1.1
(doc keeps its caret ranges) and zudo-sg `^0.5.0` -> `^0.5.2`; zdtp 0.8.6 was
already current. The resolver changed 26 declarations across six manifests.

ZFB 4.3.2/4.3.3 change no JavaScript surface: 4.3.2 fixes zudo-wind's MDX
`ignoreAttributes` scan, 4.3.3 moves the frontmatter YAML parser past
RUSTSEC-2026-0333 with unchanged acceptance. The md-wasm tarballs differ only in
metadata, README and the four WASM binaries; render WASM is now 2,198,163 bytes
(SHA-256 `53a0c6332bd610b5075f8658cab6fe276301c1d99b982220f2d956b738dc0b68`).
zudo-doc 6.1.1 requires the 4.3.3 family; its 6.0.1-6.1.0 additions
(header-logo tokens, `mdxExtras` typing fix, sidebar client-data projection,
`initialPathMode`, explicit-only sidebar persistence) are not opted into.
zudo-sg 0.5.2 adds the opt-in external-runtime exports, which the hosts do not
adopt, and raises CodeMirror/Lezer floors. All four hosts already resolve one
`@lezer/common` 1.5.3 identity that meets those floors, so no dedupe was needed.

Release-age exclusions stay exact and list only versions present in each lock.
The UI package handoff advanced to `5af34a703ea840db22261a0acf8ee09f69c0ae8e`
on `package/ui-v1`, a fast-forward from `776fb59a` whose root tree equals
`packages/ui` with md-wasm 4.3.3. Sample's exact Git pin and lock follow it, so
its release-age exclusion now lists only md-wasm 4.3.3.

## zudo-react migration: Preact removed

The tool, its owned packs, the demo hosts and the four standalone styleguide
preview graphs now run on zudo-react from `@takazudo/zfb` 7.2.0. This section
supersedes the Preact KEEP rows above.

- **REMOVE** `preact`, `preact-render-to-string`, `@preact/preset-vite` and
  `@testing-library/preact` from the root, `packages/*`, `fixtures/host`,
  `fixtures/themeset-host` and the four styleguide hosts (Blog's route fixture
  check no longer imports the renderer). The root lockfile and the four host
  lockfiles resolve none of them. `pnpm runtime:negative-scan` keeps it so.
- **ADD** `@testing-library/dom` to the Webshop, Landing and Blog demo hosts,
  whose tests import it, and `jsdom` to Blog's styleguide devDependencies.
- **ADD** a `@takazudo/zfb` 7.2.0 peer (with a matching devDependency) to
  `packages/image-editor`, which imports the zudo-react runtime.
- **UPDATE** the four styleguide hosts' `@takazudo/zfb` and
  `@takazudo/zfb-runtime` from 6.0.1 to 7.2.0, so each preview graph carries
  one runtime equal to the pack peer. `@takazudo/zfb-md-wasm` stays 6.0.1 (the
  pack's exact dependency). zudo-sg 0.9.3, zudo-doc 10.0.3 and zdtp 0.9.5 still
  declare a ZFB ^6 peer; the hosts install non-strictly, so this is an unmet-peer
  warning, and each host's own check and build pass on 7.2.0 (Sample waits for
  the UI-pack handoff). The `doc` member stays on ZFB 6.0.1: it is a separate
  graph that does not consume a pack.

## ZFB 8.1 / zudo-doc 15 / zudo-sg 0.13 adoption

The resolver census (Takazudo/codex-settings `5aba078`, `resolve-bumps.mjs`,
read-only) found 59 manifests: 19 active (18 with `@takazudo/*` rows;
`packages/component-contract` has none) and 40 immutable historical captures
under `verification/hosted-content/<id>/`. Only the 46 active rows across 18
manifests were applied; the 200 historical rows and their lockfiles are
unchanged. Every row moved on its existing stable channel and operator:

- **UPDATE** `@takazudo/zfb` 7.2.0 -> 8.1.0 for the root peer and matching
  devDependency, `packages/*`, `fixtures/*` and the four styleguide hosts, and
  6.0.1 -> 8.1.0 for `doc`. `@takazudo/zfb-runtime` and `@takazudo/zfb-md-wasm`
  follow to 8.1.0 in `doc`, the styleguide hosts and the UI pack.
- **UPDATE** `@takazudo/zudo-doc` / history server `^10.0.3` -> `^15.0.1` in
  `doc` (old endpoint is the locked 10.0.3) and exact 10.0.3 -> 15.0.1 in the
  styleguide hosts; `@takazudo/zudo-sg` `^0.9.3` -> `^0.13.1`; `@takazudo/zdtp`
  0.9.5 -> 0.10.1.

The published `@takazudo/zfb/zudo-react` runtime files are byte-identical
between 7.2.0 and 8.1.0, so runtime-origin checks and the inlined-runtime
markers are unchanged; ZFB 8 changes the content API (`ctx.content` views
replace `getCollection`/`getEntry`/snapshots, `getStaticProps` returns
`{ props }`). md-wasm 8.1.0 changes only its WASM binaries and metadata. All
five install scopes (root, Sample, Shop, Landing, Blog) resolve one ZFB 8.1.0
family and report no unmet peers; the styleguide hosts' earlier deliberate
unmet-peer state is gone. Exact `minimumReleaseAgeExclude` entries list only the
new releases each scope installs and should be pruned once they age out.
Composer's own `getEntry`/snapshot persistence APIs are unrelated and unchanged.

## Node 26 / pnpm 12 and the ZFB 9.2 family (#1121)

The toolchain follows zudolab/zudo-doc `main` (`1ef783b`): the root `mise.toml`
pins Node 26.15.0 and pnpm 12.29.0, the root `packageManager` carries zudo-doc's
exact `pnpm@12.29.0+sha512.…` string, and live `engines.node` ranges are
`>=26.15.0 <27` (the contract package keeps its own range; its bytes are
unchanged). Every CI job installs both from `mise.toml` through the SHA-pinned
`jdx/mise-action` in `.github/actions/setup-node-pnpm`. Node 26 bundles no
Corepack, so scripts and current guidance call `pnpm` directly.

pnpm 12 behavior adopted here: a Git-hosted dependency's build is approved
only by its repository-URL key
(`"@zudo-composer/component-contract@git+https://github.com/Takazudo/zudo-composer.git": true`),
never by its bare name; the lockfile gains a first YAML document for the
package-manager environment, so lockfile readers take the last document; the
first re-resolving install rewrote `supports-color` peer variants of the
ESLint graph. `pnpm pack` still strips `packageManager`, `pnpm` and the
publish/pack lifecycle scripts. Node 25+ defines a global Web Storage
`localStorage` that is undefined without `--localstorage-file` and shadows
jsdom's, so Vitest workers run with `--no-experimental-webstorage`.

The resolver census (`resolve-bumps.mjs`, read-only) scanned 60 manifests with
246 rows; the 200 rows under historical `verification/hosted-content/<id>/`
are unchanged. Applied, by peer coupling:

- **UPDATE** `@takazudo/zfb`, `zfb-runtime`, `zfb-md-wasm` 8.1.2 -> 9.2.0
  everywhere (root peer, packages, fixtures, `doc`, the UI pack and all four
  styleguide hosts).
- **UPDATE** `@takazudo/zudo-doc` / history server `^15.0.2` -> `^18.0.0` in
  `doc` (create-zudo-doc 18.0.0 itself pairs Doc 18 with ZFB 9.2.0), and
  15.0.2 -> 17.1.1 in the styleguide hosts.
- **UPDATE** `@takazudo/zudo-sg` `^0.13.2` -> `^0.16.0`; `@takazudo/zdtp`
  0.10.2 -> 0.11.3.
- **ADD** the five CodeMirror packages that zudo-sg 0.16.0 now requires as
  host peers (`@codemirror/commands`, `lang-markdown`, `language`, `state`,
  `view`, template ranges) to each styleguide host, and their exact resolved
  versions to the strict-peer hosted consumer.

**HOLD** ZFB 10.0.0 (published 2026-12-19): no published zudo-doc (18.0.0
peers `^9.2.0`) or zudo-sg (0.16.0 peers `^9.1.0` and Doc `^17.0.2`) accepts
it, and the UI pack, `doc` and the Sample styleguide must share one md-wasm.
**HOLD** zudo-doc 18.0.0 in the styleguide hosts for the same zudo-sg peer.
Both holds are recorded on #1120 with the upstream follow-ups.

The ZFB 9.2 `zudo-react` scheduler, reactive and scope modules are
byte-identical to 8.1.2, so the inlined-runtime markers are unchanged;
`render-html`/`hydrate` treat `textarea` as RCDATA and recover a failed branch
activation. md-wasm 9.2.0 changes only its WASM binaries, manifest and
version. The UI pack moves through package commit
`a6eeee9f7eaf9009c7aeec1dc5aeb3a2310ad35a` on `package/ui-v1`, a fast-forward
from `3dafb24d` whose root tree equals `packages/ui`. All five install scopes
report no unmet peers (`pnpm peers check`). Exact `minimumReleaseAgeExclude`
entries cover only Doc/history 18.0.0 (root) and zdtp 0.11.3 / Doc 17.1.1
(styleguides); the 8.1.2 / 15.0.2 / 0.13.2 / 0.10.2 entries are pruned.

## ZFB 10 family, zudo-doc 19.0.1 and zudo-sg 0.16.2

The two holds above are released. zudo-doc 19.0.0 peers the ZFB family at
`^10.0.0`, zudo-doc 19.0.1 drops the false `container` candidate from its Wind
manifest (zudolab/zudo-doc#4968), and zudo-sg 0.16.1/0.16.2 peer ZFB `^10.0.0`
and Doc `^19.0.0`/`^19.0.1`. Applied, by peer coupling:

- **UPDATE** `@takazudo/zfb`, `zfb-runtime`, `zfb-md-wasm` 9.2.0 -> 10.0.0
  everywhere (root peer, packages, fixtures, `doc`, the UI pack, all four
  styleguide hosts and the strict-peer hosted consumer).
- **UPDATE** `@takazudo/zudo-doc` / history server `^18.0.0` -> `^19.0.1` in
  `doc`, and 17.1.1 -> 19.0.1 in the styleguide hosts and the hosted consumer.
- **UPDATE** `@takazudo/zudo-sg` `^0.16.0` -> `^0.16.2` (hosted consumer exact
  0.16.0 -> 0.16.2). zdtp stays 0.11.3.

The zfb and zfb-runtime 10.0.0 JavaScript packages differ from 9.2.0 only in
version fields, so the `zudo-react` runtime and the inlined-runtime markers are
unchanged; md-wasm 10.0.0 changes only its WASM binaries, manifest and version.
ZFB 10 writes static output under decoded UTF-8 paths and rejects page
filenames containing `?`, a leading `:` or `*`; no page here uses them. The UI
pack moves through package commit `6a9be1b2be28d100206a0897c833fdf9335dd77b`
on `package/ui-v1`, a fast-forward from `a6eeee9f` whose root tree equals
`packages/ui`. All five install scopes report no unmet peers
(`pnpm peers check`). Exact `minimumReleaseAgeExclude` entries cover the nine
ZFB 10.0.0 family packages, Doc/history 19.0.1 (root) and SG 0.16.2 / Doc
19.0.1 / zdtp 0.11.3 / the ZFB family (styleguides); the 18.0.0 and 17.1.1
entries are pruned. The four demo hosts are regenerated for the new build
identity.

## ZFB 10.0.1, zudo-doc 19.1.3 and zudo-sg 0.16.4

zudo-doc 19.1.0 raises its ZFB family peers to `^10.0.1`, and zudo-sg 0.16.3
raises its peers to ZFB `^10.0.1` and Doc `^19.1.1`. Applied, by peer coupling:

- **UPDATE** `@takazudo/zfb`, `zfb-runtime`, `zfb-md-wasm` 10.0.0 -> 10.0.1
  everywhere (root peer, packages, fixtures, `doc`, the UI pack, all four
  styleguide hosts and the strict-peer hosted consumer).
- **UPDATE** `@takazudo/zudo-doc` / history server `^19.0.1` -> `^19.1.3` in
  `doc`, and 19.0.1 -> 19.1.3 in the styleguide hosts and the hosted consumer.
- **UPDATE** `@takazudo/zudo-sg` `^0.16.2` -> `^0.16.4` (hosted consumer exact
  0.16.2 -> 0.16.4) and `@takazudo/zdtp` 0.11.3 -> 0.11.4.

The zfb and zfb-runtime 10.0.1 JavaScript packages differ from 10.0.0 only in
version fields, so the `zudo-react` runtime and the inlined-runtime markers are
unchanged; md-wasm 10.0.1 changes only its WASM binaries, manifest and version.
Doc 19.1.0 adds optional `HtmlPreview` manual loading; 19.1.1-19.1.3 are
toolchain and zdtp pin updates. SG 0.16.4 changes only the engine's native
TypeScript compiler alias. The UI pack moves through package commit
`5b713f77d811dd405db35c2d9cbb6d228ce56de4` on `package/ui-v1`, a fast-forward
from `6a9be1b2` whose root tree equals `packages/ui`. Adopted versions are
older than pnpm's default one-day minimum release age, so the 10.0.0 / 19.0.1 /
0.16.2 / 0.11.3 exclusions are pruned after install.

## Wrangler to cf (2026-12-23, #1136)

- **REMOVE** root `wrangler` 4.149.0. It was used only by the hosted-demo
  deploy pipeline, which now runs the cf CLI.
- **ADD** root `cf` 1.3.0, the same exact pin as zudolab/zudo-doc. Its
  `miniflare` 5.20261217.1 and `workerd` 1.20261217.1 children replace the
  Wrangler-owned 5.20261006.1-alpha / 1.20261006.1 tuple; `allowBuilds.workerd`
  stays for the new workerd. The hosted consumer keeps its own exact miniflare
  pin and is unchanged.

The thirteen `wrangler.*.jsonc` files are replaced by one root
`cloudflare.config.ts` that reads `scripts/hosted-demo/targets.mjs`. cf 1.3.0
was published 2026-12-21, older than pnpm's default one-day minimum release
age, so the eight Wrangler-era exclusions are pruned with no replacement.
Root `pnpm dedupe --check` reports the same tsx 4.23.15 -> 4.23.16 delta on
`main` before this change; it is not introduced here.

## ZFB 10.1.0, zudo-doc 19.2.0 and zudo-sg 0.16.5 (#1229)

zudo-sg 0.16.5 raises its peers to ZFB `^10.1.0`, Doc `^19.2.0` and zdtp
`^0.11.5`, and zudo-doc 19.2.0 (through 19.1.4) raises its ZFB family peers to
`^10.1.0`. Applied, by peer coupling:

- **UPDATE** `@takazudo/zfb`, `zfb-runtime`, `zfb-md-wasm` 10.0.1 -> 10.1.0
  everywhere (root peer, packages, fixtures, `doc`, the UI pack, all four
  styleguide hosts and the strict-peer hosted consumer).
- **UPDATE** `@takazudo/zudo-doc` / history server `^19.1.3` -> `^19.2.0` in
  `doc`, and 19.1.3 -> 19.2.0 in the styleguide hosts and the hosted consumer.
- **UPDATE** `@takazudo/zudo-sg` `^0.16.4` -> `^0.16.5` (hosted consumer exact
  0.16.4 -> 0.16.5) and `@takazudo/zdtp` 0.11.4 -> 0.11.5.

ZFB 10.1.0 adds the `enterkeyhint` attribute to zudo-react's JSX types and
vocabulary and makes `zfb build` search ancestor installs after a partial
`node_modules`; the zudo-react scheduler, reactive core and scope modules are
byte-identical, so the inlined-runtime markers are unchanged. md-wasm 10.1.0
changes only its rebuilt WASM artifacts, manifest and declaration formatting.
Doc 19.2.0 localizes more shell labels for Japanese sites (none here are
Japanese), adds optional Breadcrumb `labels` and fixes the mobile drawer tree
and fixed-handle footer clearance; no host here replaces the Breadcrumb.
History 19.2.0, SG 0.16.5 and zdtp 0.11.5 have no API change. The UI pack
moves through package commit `373f46d7968144dffa2fa0cc9213d77a7b8ee679` on
`package/ui-v1`, a fast-forward from `5b713f77` whose root tree equals
`packages/ui`. SG 0.16.6 is not adopted: it is inside pnpm's default one-day
minimum release age. Every adopted version is older than that window, so no
exclusion is added. The four demo hosts are regenerated for the new build
identity.
