# zudo-composer

`zudo-composer` is an installable zudo-react authoring **tool**, not an application
with its own content. A host project installs it, points it at its own
components and a `zudo-composer.config.ts`, and gets five authoring products
over a shared filesystem storage engine:

- Composer owns its document model, source generation, reuse rules, chrome,
  preview renderer, and same-origin iframe protocol. A component's slot can
  restrict what it accepts, and a Global template whose outlet targets such a
  slot becomes a page kind — see the
  [Page Kinds guide](./doc/src/content/docs/guides/page-kinds.mdx).
- Content owns its model, Entry library, and authoring UI.
- Mapping owns its binding model, resolver, preview handoff, and authoring UI.
- Sitemapper owns its page-tree model, library, authoring UI, and the catalog
  integration that resolves saved Composer records.
- Assets owns its metadata model, library route, and upload/delivery boundaries.

## Primary model: code templates, data-only CMS

The primary way to use Composer is as a **headless-CMS-style data layer**. A
host selects `authoringAuthority: "source"`: page templates, page structure and
components are host **code**, written and changed by developers or coding
agents, and rendered in preview by the host's own trusted
[host-document renderer](./docs/host-document-renderer.md). Composer manages
the **data** those templates read — Content entries, Mapping bindings that feed
code templates, Assets, sitemap visibility, preview, review and validation, and
the API/MCP surfaces over that data. Under source authority the `/`,
`/composer`, `/sitemapper` and `/mapping` structure views are read-only
("Managed in source code"); structural changes go through code review, not the
editor. [Pinsel](https://github.com/zudolab/pinsel) is the reference consumer of
this model; the decision and its follow-up work are tracked in
[#1139](https://github.com/Takazudo/zudo-composer/issues/1139).

The `workspace` authority, where templates and compositions are editable CMS
data, is being retired: the owner decided it is not needed, and it will be
removed now that the demo hosts are source-owned
([#1141](https://github.com/Takazudo/zudo-composer/issues/1141)). Until then it
still backs the starter. The demo hosts render their saved pages with the
shared `zudo-composer/host-document` renderer (see
[docs/host-document-renderer.md](docs/host-document-renderer.md#pack-rendered-hosts)). The demo hosts are mock, test and
demo hosts; the production Content API is used by Pinsel only.

All five persist to the host's own project files — the four JSON domains plus
assets, under paths the host's `zudo-composer.config.ts` controls (see
[Settings and host directory layout](#settings-and-host-directory-layout)
below). The tool does not depend on zudo-doc, a zfb
application runtime/configuration, or a styleguide registry. This repository
also owns `packages/ui` (`@zudo-composer/ui`), its own dogfood component pack,
supplying typed component sidecars, the runtime component pack, and canonical
Composer CSS. That pack depends on the focused `@takazudo/zfb-md-wasm`
renderer used by `ProseMd`; this is not a zfb application dependency, and the
tool itself never depends on it. The tool never bundles the pack and never
falls back to it: there is no dual provider and no fallback registry. A host is free to
install a different themeset instead — see
[Component packs and themesets](#component-packs-and-themesets).

The standalone `styleguide/sample/` host is outside this tool; it catalogs the
owned pack with the `zudo-sg` engine.

Create a populated standalone host with `zudo-composer init <new-directory>`.
The [creator guide](./docs/creator.md) covers the installed command, the
unpublished-package preview, and which generated files to commit.

## Hosted sites

The hosted-demo registry in `scripts/hosted-demo/targets.mjs` defines thirteen
targets, each its own Worker and custom domain. **Production delivery is
currently stopped:** `scripts/hosted-demo/delivery-state.mjs` is `"stopped"`,
the deploy workflow has only a `workflow_dispatch` trigger, the trusted-main
guard and the `deploy.mjs` entry refuse every event, and
`pnpm no-deploy:check` asserts all of it. CI still builds and verifies every
artifact, but nothing from `main` is deployed. This repository does not record
what each domain currently serves; any content there would come from an
earlier deployment, not from current `main`. Re-enabling delivery is a
separate owner-approved change; see the operator runbook,
[`docs/hosted-demo.md`](./docs/hosted-demo.md).

| Site | URL | Worker config |
| --- | --- | --- |
| Developer documentation (`doc`) | <https://zudo-composer.zudolab.dev> | [`wrangler.doc.jsonc`](./wrangler.doc.jsonc) |
| Sample styleguide (`sample-sg`) | <https://zc-sg-sample.zudolab.dev> | [`wrangler.sample-sg.jsonc`](./wrangler.sample-sg.jsonc) |
| Shop styleguide (`shop-sg`) | <https://zc-sg-shop.zudolab.dev> | [`wrangler.shop-sg.jsonc`](./wrangler.shop-sg.jsonc) |
| Landing styleguide (`landing-sg`) | <https://zc-sg-landing.zudolab.dev> | [`wrangler.landing-sg.jsonc`](./wrangler.landing-sg.jsonc) |
| Blog styleguide (`blog-sg`) | <https://zc-sg-blog.zudolab.dev> | [`wrangler.blog-sg.jsonc`](./wrangler.blog-sg.jsonc) |
| Sample Studio site (`sample`) | <https://zc-demo-sample.zudolab.dev> | [`wrangler.demo-sample.jsonc`](./wrangler.demo-sample.jsonc) |
| Nightjar Supply site (`shop`) | <https://zc-demo-shop.zudolab.dev> | [`wrangler.demo-shop.jsonc`](./wrangler.demo-shop.jsonc) |
| Orrery site (`landing`) | <https://zc-demo-landing.zudolab.dev> | [`wrangler.demo-landing.jsonc`](./wrangler.demo-landing.jsonc) |
| Margin Notes site (`blog`) | <https://zc-demo-blog.zudolab.dev> | [`wrangler.demo-blog.jsonc`](./wrangler.demo-blog.jsonc) |
| Sample Studio editor (`sample-editor`) | <https://zc-demo-sample-editor.zudolab.dev> | [`wrangler.demo-sample-editor.jsonc`](./wrangler.demo-sample-editor.jsonc) |
| Nightjar Supply editor (`shop-editor`) | <https://zc-demo-shop-editor.zudolab.dev> | [`wrangler.demo-shop-editor.jsonc`](./wrangler.demo-shop-editor.jsonc) |
| Orrery editor (`landing-editor`) | <https://zc-demo-landing-editor.zudolab.dev> | [`wrangler.demo-landing-editor.jsonc`](./wrangler.demo-landing-editor.jsonc) |
| Margin Notes editor (`blog-editor`) | <https://zc-demo-blog-editor.zudolab.dev> | [`wrangler.demo-blog-editor.jsonc`](./wrangler.demo-blog-editor.jsonc) |

## Sample styleguide

`styleguide/sample/` is a catalog of the 12 `@zudo-composer/ui` components used
by the Sample host, built with the `zudo-sg` engine. It is a standalone project
with its own lockfile and is not a workspace member. The root lockfile must
never contain `@takazudo/zudo-sg`; `provider:boundary` enforces that
separation. Stories belong to this host and never live under `packages/ui`.

All four catalogs use the published zudo-react/Wind shell and a separate,
same-origin zudo-react/Tailwind preview at `/components/preview`. Descriptors,
variant source and preview loaders come from each host’s actual story corpus.
The host-owned detail route uses public layout, workbench and code-panel APIs.
Preview assets and settled component thumbnails are built before the shell;
install the pinned Playwright Chromium browser before building or developing.
The dev command rebuilds the corpus, preview and thumbnails serially when
authored inputs change, then restarts the catalog server.

The host installs the UI pack and component contract by their exact root Git
specs, so its dependencies show the pinned package commits recorded by the
handoff files:

- `@zudo-composer/ui`: `git+https://github.com/Takazudo/zudo-composer.git#5b713f77d811dd405db35c2d9cbb6d228ce56de4`
- `@zudo-composer/component-contract`: `git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0`

This is the proven Git-spec state from the scaffold; it does not fall back to
a `link:` spec. A handoff bump must update
`styleguide/sample/package.json`, and `pnpm sg:pins` enforces both
pins against `ui-handoff.json` and `contract-handoff.json`.

From the repository root, use:

```sh
pnpm -C styleguide/sample install --frozen-lockfile
pnpm -C styleguide/sample exec playwright install chromium
pnpm -C styleguide/sample dev
pnpm -C styleguide/sample build
pnpm -C styleguide/sample check
pnpm sg:build-site
```

## Demo styleguides

`styleguide/shop/`, `styleguide/landing/`, and `styleguide/blog/` are
standalone catalogs for the corresponding demo's real, host-owned component
pack. Each has its own lockfile and stays outside the root workspace. They
install the exact component-contract handoff pin and do not depend on Sample's
`@zudo-composer/ui` pack.

From a clean checkout, install the root and selected host, then check or develop
it. The root build commands install each host from its frozen lockfile by
default, write a verified `doc-site-manifest.json`, and use the target key to
select the right output directory:

```sh
pnpm install --frozen-lockfile
pnpm -C styleguide/shop install --frozen-lockfile
pnpm -C styleguide/shop exec playwright install chromium
pnpm -C styleguide/shop check
pnpm -C styleguide/shop dev
pnpm sg:build-styleguide shop-sg
pnpm sg:build-styleguides
```

The equivalent target/build pairs are `landing-sg` with
`styleguide/landing/` and `blog-sg` with `styleguide/blog/`. Sample keeps its
existing `pnpm sg:build-site` command. `pnpm sg:pins` checks
Sample's UI and contract pins plus the contract-only pins and UI-pack boundary
for all three demo styleguides.

## Documentation site

The [`doc/`](./doc/) directory is the zudo-doc developer site at
<https://zudo-composer.zudolab.dev>; [`docs/`](./docs/) remains the repository's
operator-reference surface. From the repository root, use `pnpm doc:dev`,
`pnpm doc:build`, or `pnpm doc:check`. `pnpm doc:build-site` also writes and
verifies the deployment artifact manifest.

## Routes and assets

The authoring tool has Vite base `/` and these exact routes:

- `/` — standalone product landing page
- `/composer` — Composer library and editor
- `/composer/preview` — isolated same-origin Composer preview document
- `/content` — Content model and Entry authoring
- `/mapping` — Content-to-Composition Mapping authoring
- `/sitemapper` — Sitemapper library and editor
- `/assets` — Assets library and upload/delivery status
- `/assets/` — emitted JavaScript, CSS, and the single focused render WASM/glue
- `/uploaded-assets/` — committed images and PDFs from the host's `publicAssetsDir`

A host's activated SiteProject is delivered under `/site`; its static website
uses the same routes at `/`. Route assertions come from the host's verified
`dist-site/site-manifest.json`, including pages emitted from collection entries.
The SiteProject acceptance lane derives Sample Studio's route data from
`scripts/host-site-routes.mjs`'s `readVerifiedHostManifest`, which verifies it
against that artifact.

The preview route is an implementation boundary, not an independent public
product. Build-emitted assets remain rooted at `/assets/`, while committed assets
is delivered from `/uploaded-assets/`. Upload authoring is available only in local
development.

The provider-scoped SiteProject graph, whole-project apply rule, active identity,
JSON-stdin API, CAS revisions, immutable builds, diagnostics, local editing
flow, and guarded browser acceptance commands are documented in
[`docs/site-project.md`](./docs/site-project.md). Production
uses the bundled sample; local project state is disposable and ignored.
Restricted hosted Content adapters are documented in
[the host integration guide](./docs/hosted-content.md). Authentication, actual D1
persistence and production providers remain host-owned.

### Hosted Content entries

| Import | Use |
| --- | --- |
| `zudo-composer/hosted-content` | Worker or Node service, storage and projection types, `createHostedSiteProjector` |
| `zudo-composer/hosted-content/editor` and `/editor.css` | Browser editor (`@takazudo/zfb` zudo-react peer), English and Japanese label sets |
| `zudo-composer/hosted-content/preview` | Framework-free iframe controller and receiver |
| `zudo-composer/hosted-content/testing` | Storage conformance runner for a host's adapter |
| `zudo-composer/hosted-content/node` | Node-only Content-AI provider selection (`fake`, `claude-cli`, `codex-cli`) for a host's own server |

The service exposes six finite commands, opaque draft revisions, keyed storage
reads with one conditional commit (mappable to a D1 `batch()`), and
`adoptCanonicalBaseline` for external Git changes. Unsupported features and the
"Migrating from the #904 reference API" section are in the guide. Repinning,
D1 changes and Gate-1 revalidation are host work.

## Demo assets in this repository

This repository is its own dogfood host and includes four demo images in the
tracked `cms/assets/` store. Ordinary Assets edits under `pnpm dev` will dirty
`cms/assets/catalog.json`; this is intended. Other runtime `cms/` directories
are ignored. Run `pnpm assets:seed-demo` to seed missing demos from the committed
source PNGs in `scripts/demo-assets/`; rerunning skips matching filenames and
checksums, including trashed assets and historical versions, and preserves
existing records. The demo store is not included in the installed package or
published by a static build.

From a fresh checkout, run `pnpm install --frozen-lockfile`, then
`pnpm dev` and open the local URL it prints. On **Open workspace**, click
**Create project**, enter a **Project name**, and click **Create project** in
the dialog. Open **Assets** in the navigation (`/assets`), select **Grid** if
needed, click a demo thumbnail to inspect it, then click **Preview**.

## Demo host projects

`packages/demo-sample`, `packages/demo-webshop`, `packages/demo-landing` and
`packages/demo-blog` are four complete host projects. Studio uses the
repository-owned `@zudo-composer/ui` pack; the other three own their component
packs and Tailwind themes. They
are kept as workspace members so the tool is exercised the way a real host
exercises it. Each host runs the installed `zudo-composer` commands directly.
Full authoring and gate-wiring details are in
[`docs/demo-sites/README.md`](./docs/demo-sites/README.md).

| Package | Site | Editor | Local dev port |
| --- | --- | --- | --- |
| `packages/demo-sample` | <https://zc-demo-sample.zudolab.dev> | <https://zc-demo-sample-editor.zudolab.dev> | 4184 |
| `packages/demo-webshop` | <https://zc-demo-shop.zudolab.dev> | <https://zc-demo-shop-editor.zudolab.dev> | 4181 |
| `packages/demo-landing` | <https://zc-demo-landing.zudolab.dev> | <https://zc-demo-landing-editor.zudolab.dev> | 4182 |
| `packages/demo-blog` | <https://zc-demo-blog.zudolab.dev> | <https://zc-demo-blog-editor.zudolab.dev> | 4183 |

Run one locally:

```sh
cd packages/demo-webshop
pnpm seed   # idempotent: assets, then an activated release
pnpm dev --port 4181
```

`/site` serves the activated release; `/composer` and the rest of the
authoring routes edit that package's own CMS data under its `cms/`. The
`test:browser:demos` lane above crawls all four hosts the same way, on port
4176, one at a time. The disposable editor artifact lane is
`pnpm test:browser:demo-editor [sample|shop|landing|blog]` on port
4175; it serves the matching `dist-editor` artifact and runs the editor proof.

## Installing into a host project

`zudo-composer` is installed by the project it authors. There is no registry
release; hosts resolve it from an exact Git commit, alongside the component
contract, which the package declares as a **peer dependency** so the host's own
`defineComponent` sidecars type against a single instance:

```sh
pnpm add -D \
  "zudo-composer@git+https://github.com/Takazudo/zudo-composer.git#<commit>" \
  "@zudo-composer/component-contract@git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0" \
  "@zudo-composer/ui@git+https://github.com/Takazudo/zudo-composer.git#5b713f77d811dd405db35c2d9cbb6d228ce56de4"
```

Replace `<commit>` with a full 40-character tool commit. This consumer install
reference is separate from the permanent contract and UI-pack identities;
abbreviated hashes remain forbidden in handoff documentation. The
`@zudo-composer/ui` line is needed only by a host that uses the owned pack; a
host-self or third-party themeset omits it.

The host also declares the package its `pack` comes from. A pack is resolved
from the HOST root, and a release attests the dependency spec the host used, so
a host that names `@acme/themeset/composer-pack` depends on `@acme/themeset`
itself; only the self-reference shape below is exempt.

The host then declares `zudo-composer.config.ts` at its own root and runs the
bin. `pack` is the only setting without a default:

```ts
import { defineComposerConfig } from "zudo-composer/config";

export default defineComposerConfig({
  pack: "@zudo-composer/ui/composer-pack",
});
```

```jsonc
// package.json
{ "scripts": { "dev": "zudo-composer dev" } }
```

Hosts with an authored `site-project.ts` can run `zudo-composer generate` to
write its canonical `site-project.json`; `zudo-composer generate --check`
verifies that committed output is current. Hosts with a committed
`site-project.json` can run `zudo-composer build-site` to build and verify
`dist-site`, or pass `--root <dir>` from another directory.
`build-site --print-routes` verifies an existing `dist-site` and prints its
manifest routes as JSON; `build-site --verify <dir>` verifies another artifact
without building. Each manifest records the installed tool's package name and
version, plus its `gitHead` when present in the package metadata. Pass
`--source-revision <revision>` to record or verify the host revision exactly;
it defaults to a nonempty `GITHUB_SHA`, and is omitted otherwise. Builds work
without Git. The [static build guide](docs/demo-sites/README.md#static-website-build)
describes both modes and the revision model.

### Settings and host directory layout

Every setting except `pack` has a default and is resolved host-root-relative;
`dataDir` re-bases the five settings below it, so moving all CMS data is one
edit. `publicAssetsDir` and `styles` are not CMS data and are never re-based.

| Setting | Default | What it is |
| --- | --- | --- |
| `dataDir` | `cms` | Root for the four JSON domains plus assets |
| `compositionsDir` | `cms/compositions` | Composition JSON, including global templates |
| `contentDir` | `cms/content` | Content-domain JSON |
| `mappingsDir` | `cms/mappings` | Mapping-domain JSON |
| `sitemapsDir` | `cms/sitemaps` | Sitemapper-domain JSON |
| `assetsDir` | `cms/assets` | Asset content-addressed store |
| `publicAssetsDir` | `public/uploaded-assets` | Published asset bytes the host commits and serves |
| `styles` | `styles/base.css` | The host's base CSS entry — see [Styles ownership](#styles-ownership) |
| `pack` | *(required, no default)* | Component-pack module specifier — see below |

A minimal host that keeps every default and supplies its components as a
self-reference looks like this:

```text
my-site/
├── package.json                 # name: "my-site", exports: { "./components": … }
├── pnpm-workspace.yaml           # explicit Git-source and build permissions
├── zudo-composer.config.ts       # pack: "my-site/components"
├── components/
│   └── pack.ts                   # the component pack `exports` resolves to
├── styles/
│   └── base.css                  # imported pack CSS + Tailwind @source
├── public/
│   └── uploaded-assets/          # publicAssetsDir — committed, served bytes
└── cms/                          # dataDir — everything the tool authors
    ├── compositions/
    ├── content/
    ├── mappings/
    ├── sitemaps/
    └── assets/
```

Every setting can also be overridden per-environment as
`ZUDO_COMPOSER_<SETTING_NAME>` (for example `ZUDO_COMPOSER_DATA_DIR`), with
precedence explicit config > environment > default.

### Component packs and themesets

A component pack is always addressed as a **package**, never as a path — the
contract's `parseSource` admits only public bare-package imports and rejects any
`src` path segment. Two shapes follow from that, and both are proven by fixtures
in this repository:

| Shape | `pack` | Every `source.module` | Fixture |
| --- | --- | --- | --- |
| Installed themeset | `"@acme/themeset/composer-pack"` | `"@acme/themeset"` | `fixtures/themeset-host` |
| Host self-reference | `"my-site/components"` | `"my-site/components"` | `fixtures/self-host` |

The self-reference needs nothing installed: the host's `package.json` declares
its own `name` plus `"exports": { "./components": "./components/pack.ts" }`, and
both Node and Vite resolve a package's reference to itself whenever `exports` is
present. Its name must be a valid lowercase npm name, and no exported subpath
segment may be `src`.

Either shape's entry module must export `componentPack` built with
`defineComponentPack`/`defineComponent` from `@zudo-composer/component-contract`
— a plain object is rejected. A minimal self-reference pack:

```tsx
// components/pack.ts, exported as "./components" in package.json
import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { Banner, type BannerProps } from "./banner";

const banner = defineComponent<BannerProps>()(Banner, {
  id: "site.banner",
  schemaVersion: 1,
  title: "Banner",
  category: "Content",
  description: "The host's own headline component.",
  source: { module: "my-site/components", exportKind: "named", exportName: "Banner" },
  defaults: { headline: "Banner" },
  fields: [{ prop: "headline", label: "Headline", schema: { type: "string" }, editor: { kind: "text" } }],
});

export const componentPack = defineComponentPack({ packId: "my-site", packVersion: "1.0.0", components: [banner] });
export { Banner };
```

Swapping a themeset is two edits and no tool change: the `pack` value above, and
the `@import` in the host's `styles` entry. zudo-composer never falls back to a
bundled pack — an unresolvable specifier is a startup error naming the specifier
and the `package.json` it was resolved from.

**Packaging rule for a themeset.** The pack is resolved with `createRequire`,
so the `exports` targets for the pack entry and for every `source.module` must
be a plain string or an object carrying a `default` key. An `exports` entry with
only `import`/`types` conditions cannot be resolved.

### Styles ownership

zudo-composer's own CSS never imports a pack's. The host's `styles` file
(`styles/base.css` by default) is the sole importer of the pack's stylesheet and
the host's Tailwind `@source` declaration point:

```css
@import "@acme/themeset/styles/themeset.css";

@source "../node_modules/@acme/themeset/src";
```

The tool reaches it through `virtual:zudo-composer-host-styles`, which resolves
to the real file so its relative `@import`/`@source` bases stay the host's. A
missing file is a loud config error. Every custom property the editor chrome
consumes is declared in the tool's own `src/styles/app-tokens.css`, so a themeset
that ships none of them still leaves a working editor.

The `styles` entry reaches the **editor document** as well as the preview and
visitor documents: the Content route renders the pack's components inline, so
the editor loads the entry before its own chrome sheet. The chrome brings its
own reset (Tailwind preflight in its lowest cascade layer, `zc-chrome-preflight`,
declared before any host layer), so the entry does not need to supply one, but
every rule in the entry also applies to the editor chrome wherever the chrome
sets nothing. Keep the entry a component-pack sheet: leave site-global element
rules (`html`, `body`, headings, `p` and lists, `button`/`input`) out of it, or
scope them to the pack's own root class so they cannot match Composer chrome.
A host whose public site needs such rules can keep them in its site stylesheet
and point `styles` at a pack-level entry that imports only tokens and component
CSS.

The `styles` entry also carries a contract for the visitor document. The
tool's own visitor sheet (`src/features/delivery/visitor.css`) colours the
only tool-rendered surfaces of a delivered site — the skip link and the
loading/error/not-found state pages — with `light-dark()` pairs and
deliberately declares no `color-scheme`, so a host's pinned `data-theme` keeps
winning. `light-dark()` only resolves against a declared `color-scheme`,
though, so the host's `styles` entry owns that declaration; a host that
declares none renders the light arm regardless of the visitor's OS setting.
`@zudo-composer/ui/styles/colors.css` declares `color-scheme: light dark` on
`:root`, so any host that imports the pack sheet inherits it — part of what a
themeset must guarantee for tool-drawn surfaces to follow the OS. A host that
writes its own `styles` entry without that declaration (or without importing
a pack sheet that has it) gets the light arm on these surfaces even on a dark
site. `packages/demo-webshop/styles/base.css` is one of this repository's own
demo hosts in exactly that state: it is a dark site declaring no
`color-scheme`, so its skip link and state pages render the light arm today;
`demo-landing` and `demo-blog` are light sites where the light arm matches.

### Release identity for a host-self pack

A release's `installedPackDigest` attests an installed themeset by hashing its
resolved package directory. A host-self pack's resolved package root *is* the
host project root, so that would also hash `cms/`, disposable
`.zudo-site-project/` release state and `dist-site/` — none of it the pack.
Instead the digest attests exactly the **resolved source graph**:

- Every module reached by a static walk starting from the pack entry, plus
  every component's `source.module` and the host's configured `styles` entry
  (added explicitly, since a pack never imports its own Tailwind entry — see
  [Styles ownership](#styles-ownership) above).
- The host `package.json`, projected to `name`, `type`, `exports`, and
  `dependencies`/`peerDependencies`/`optionalDependencies` ranges — the fields
  that decide how that graph resolves. Other fields (`description`, `scripts`,
  …) are not part of the pack's identity.
- Every bare (`node_modules`) package the graph reaches, by resolved
  `name`+`version`, not bytes.

The walk fails closed on anything it cannot prove statically — a computed
dynamic `import()`, `import.meta.glob`, a computed `new URL(…,
import.meta.url)`, an unsupported import query, an unresolvable specifier, or
a resolution escaping the host root all refuse the digest rather than quietly
leaving source out of it. This applies to both self-reference shapes above,
including a pack module living at the package root itself —
`fixtures/self-host-root` proves that shape, where the whole-directory
approach a themeset uses would otherwise hash the whole host root.

The package publishes five entry points. Everything else is internal:

| Specifier | What it is |
| --- | --- |
| `zudo-composer` | `startComposerDevServer` / `resolveComposerDevConfig` |
| `zudo-composer/config` | `defineComposerConfig` and the config types |
| `zudo-composer/vite` | the composer Vite plugins, for a host-authored config |
| `zudo-composer/styles` | the canonical Composer stylesheet |
| `zudo-composer/package.json` | the manifest |

Vite and its Tailwind plugins are runtime `dependencies` rather than
`devDependencies`: they are dev-only for *this* repository but are loaded by the
installed launcher, so a host must receive them. The published archive ships the
TypeScript sources under `src/`, `server/`, and `plugins/` — not a built
`dist/` — because the launcher evaluates them through Vite. It also retains
`contract-handoff.json` and the contract's own sources, which the SiteProject
toolchain reads to compute release identity; those sources are named one file at
a time in `files`, because the nested `package.json` under `packages/` stops the
root allowlist's exclusions from applying to that subtree.

With pnpm 12.29.0, install these Git-hosted packages as ordinary direct
dependencies, pinned to full commit SHAs. None declares a Git-hosted
first-party dependency of its own, so a host needs no transitive-source
exception. pnpm 12 never approves a Git dependency's build by its bare name;
use the repository-URL key (no `#<ref>`, so it survives a handoff bump) in the
**host project's** `pnpm-workspace.yaml` to keep build permission limited to the
named packages:

```yaml
allowBuilds:
  "@zudo-composer/component-contract@git+https://github.com/Takazudo/zudo-composer.git": true
  esbuild: true
```

Pin the host's `packageManager` to `pnpm@12.29.0` as well, so installs inside and
outside this repository use the same package-manager behavior.

`fixtures/host/` is the in-repo dogfood host: the smallest project that installs
the package and runs its bin.

## Native draft editing

The installed `zudo-composer edit` CLI supports reviewed, exact native image,
text and table insertions on explicitly configured workspace-authored hosts.
See [the protocol, supported scopes and recovery guide](docs/native-editing.md).
In a configured local dev server, open **Composer → Edit page**
(`/composer?native=1`) to select a real native target, supply exact content,
review Original/Proposed, explicitly Apply to draft, recover its durable receipt
and use guarded Undo. The existing structural editor remains available through
**Structure**.

## AI Assistant

Hosts that opt in with an `assistant` config block get **Composer → AI
Assistant** (`/composer?assistant=1`): a compact conversation beside the real
page preview. The Assistant edits only within the installed components, fields
and slots; its proposals accumulate in one reviewable shared draft with yellow
changed words and outlined, labelled changed blocks, and nothing is saved until
you choose **Apply to Composer** (not publish). The host selects one provider:
your signed-in Claude Code or Codex CLI, an offline deterministic fake, or the
Anthropic Messages API; there is no fallback between them. Site Memory, modes,
provider configuration and data flow are described in
[docs/assistant.md](docs/assistant.md). `pnpm assistant:local -- --host <sample|landing|blog|webshop>`
opens any of the four demos in a persistent local AI editing host; the demo
table, things to try, providers and reset are in
[docs/local-operation.md](docs/local-operation.md#ai-editing-host).

## Development and validation

Use Node.js 26.15.0 and pnpm 12.29.0. The root `mise.toml` is the single source
of truth for both, matching zudolab/zudo-doc (`mise install`); Node.js 26 no
longer bundles Corepack:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm check` runs the source, CMS, lint, type, boundary, unit and build gates,
then the complete packed-install proof. It needs network access for disposable
installs and Playwright Chromium, and owns browser port 4175 during that proof.
Run it with the other browser lanes stopped.

```sh
pnpm check
```

`consumer:boundary` scans all discovered repository hosts and the creator's
verbatim templates with their generated configuration. The violation ledger
must be empty; any new coupling fails. The packed creator lane also scans the
complete newly generated output before replacing dependencies with tarballs.

Each host's `pnpm test` owns its imagery count and per-file checks. Studio keeps
its original project with no host images; its five optional repository Assets
seed images are checked centrally alongside the 8 MiB combined source-image
budget. Adding another host automatically includes its imagery in that budget.

The provider boundary is split in two. `provider:boundary` checks the
`workspace:*` spec, the lockfile link and the parity between the installed pack's
generated component list and its sidecars — none of which needs a build, so it
runs on a bare checkout. `dist:boundary` checks what `vite build` emitted and
requires `pnpm build` first.

CI additionally verifies the component-contract and UI-pack handoffs and runs
the browser lanes:

```sh
pnpm contract:conformance
pnpm contract:negative-scan
pnpm contract:external-install -- --exact
pnpm ui:external-install -- --exact
pnpm test:browser:host
pnpm test:browser:dev
pnpm demo:build-sites
pnpm test:browser:site-project
pnpm test:browser:demos
pnpm demo:build-editors
pnpm test:browser:demo-editor
```

`pnpm demo:build-sites` discovers and builds all host artifacts before
the SiteProject and demos browser lanes. Each lane verifies artifact checksums,
the current project and tool identity, and sitemap route parity before crawling
`manifest.routes`; stale artifacts fail with a preparation instruction. Browser
lanes never rebuild.

Each lane owns one port and one server, so none of them may run concurrently:

| Lane | Server | Port | Specs |
| --- | --- | --- | --- |
| `test:browser:host` | `zudo-composer dev`, rooted at a disposable host project | 4173 | `tests/browser`, minus the SiteProject spec |
| `test:browser:dev` | this repository's own `pnpm dev` | 5173 | `tests/browser-dev` |
| `test:browser:site-project` | this repository's own Vite, with a CLI-activated release | 4174 | `tests/browser/site-project-acceptance.pw.ts` |
| `test:browser:demos` | `zudo-composer dev`, rooted at each `packages/demo-*` in turn | 4176 | `tests/browser-demos` |
| `test:browser:demo-editor` | Static server for each prepared `dist-editor` artifact in turn | 4175 | `tests/browser-hosted` |

`test:browser:demos` copies each of the four demo host packages' committed
`cms/` tree to a disposable host-local root and seeds its release under a
separate temporary root, so the lane never dirties committed CMS data or a
developer's own release. It boots `zudo-composer dev` for that one package,
crawls every route its verified artifact declares, and runs its one mock
interaction (see [Demo host projects](#demo-host-projects)) before moving to the
next demo. `test:browser:demo-editor` consumes the four corresponding
`dist-editor` artifacts one at a time on port 4175; it does not rebuild them.

The host lane is the one that runs the package the way a host does — through its
`bin`, against a project it has never seen. It activates the sample SiteProject
into that project first, because a library with no activated project has no rows
to look at.

`smoke:host-install` packs the tool and contract and independently installs
every host discovered under `packages/`, including Studio, plus freshly
generated creator output. It proves installed dev, source currency, seed,
build and host tests. The generated host also proves its ready CMS in the
browser before seeding and runs its own typecheck. The synthesized fixture
retains browser authoring, restart, release portability and data ownership
after removing the tool. CI runs each host as its own matrix job; new hosts
are discovered automatically. See the [packed-install guide](docs/packed-host-install.md)
for focused runs and deliberate negative proofs.

```sh
pnpm smoke:host-install
```

`pnpm no-deploy:check` audits validation workflows, package aliases and local
command wrappers before the aggregate or packed lane runs. Only explicit
Wrangler `deploy --dry-run` may reach Cloudflare tooling; production deployment
entry points and equivalent mutations fail the check. The same check asserts
that the separate production workflow stays stopped and dispatch-only.

Both `test:browser:host` and `test:browser:dev` route specs to a viewport by
filename: `*.coarse.pw.ts` runs only on a 390x844 touch project, and
`*.responsive.pw.ts` runs on both. The rules those specs check are switched off
on a fine pointer, so a coarse spec that reaches the desktop project passes
while proving nothing — the suffix is part of the proof, not a label.

## Owned UI-pack handoff

This repository owns its component set in `packages/ui`. External hosts install
it through a package-only commit recorded by [`ui-handoff.json`](./ui-handoff.json):

| Item | Value |
|---|---|
| Package | `@zudo-composer/ui` |
| Source path | `packages/ui` |
| Branch | `package/ui-v1` |
| Package commit | `5b713f77d811dd405db35c2d9cbb6d228ce56de4` |
| Exact external Git spec | `git+https://github.com/Takazudo/zudo-composer.git#5b713f77d811dd405db35c2d9cbb6d228ce56de4` |
| Package metadata | `@zudo-composer/ui@0.1.0` |
| Component-pack protocol identity | `@zudo-composer/ui@1.0.0` |

The package version and pack protocol version are intentionally different.
Neither is a substitute for the immutable package commit. Inside this
repository the pack is a `workspace:*` development dependency, never a runtime
or peer dependency of the tool, and the tool archive never contains it.

To update the pack:

1. Change `packages/ui` and regenerate its pack with `pnpm ui:pack`.
2. Cut a package-only commit whose tree equals `HEAD:packages/ui`, parented on
   the previous package commit so `package/ui-v1` fast-forwards, push that ref,
   and record the full SHA in `scripts/ui-pack-identity.mjs` — the source of
   truth `handoff:boundary` asserts this README and `CLAUDE.md` against — plus
   every other place `git grep <previous SHA>` finds it, which must then return
   nothing. `styleguide/sample/pnpm-lock.yaml` is one of those places and is the
   one that is never hand-edited: its entry carries a tarball `integrity` hash
   that changes with the SHA, so update `styleguide/sample/package.json` and let
   `pnpm -C styleguide/sample install` rewrite the lockfile.
   Never publish it through a branch name, moving tag, sibling checkout,
   `workspace:`, `file:`, `link:`, `path:`, copied source, or a pnpm Git
   subdirectory selector.
3. Prove a clean `pnpm install --frozen-lockfile`, then
   `pnpm ui:external-install -- --exact`.
4. Run `pnpm check` and `pnpm test:browser:host`. The
   provider and dist boundaries must still prove the exact 12 IDs/runtime
   exports, canonical CSS, and one focused WASM/glue.

## Component-contract handoff

The component contract is a separate handoff from the UI pack. This
repository owns its source at `packages/component-contract`; external package
consumers use the package-only commit recorded by
[`contract-handoff.json`](./contract-handoff.json):

- API/package version: `@zudo-composer/component-contract@1.0.0`
- package commit: `c0b452da075b66757c60bd0d721a47062d4354d0`
- exact external Git spec:
  `git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0`

The monorepo itself intentionally resolves this contract with `workspace:*`, as
a dev dependency; the published manifest declares it as a peer dependency so a
host installs exactly one instance. Neither relationship may be confused with,
or used in place of, the immutable external UI-pack Git spec.

## Scoped hosted demo exception

The installed tool and ordinary local workflow remain local-first. The scoped
exception covers four static demo sites, four disposable per-host editors,
the developer documentation site, and four standalone styleguides. Their
production delivery is currently stopped (see [Hosted sites](#hosted-sites));
none adds hosted persistence, an API,
authentication, arbitrary host-project access or a deployment target for
installed applications. The registry and Wrangler contracts are:

| Target key | Kind | Worker | Wrangler config | Domain |
| --- | --- | --- | --- | --- |
| `doc` | `doc-site` | `zudo-composer` | `wrangler.doc.jsonc` | `zudo-composer.zudolab.dev` |
| `sample-sg` | `doc-site` | `zc-sg-sample` | `wrangler.sample-sg.jsonc` | `zc-sg-sample.zudolab.dev` |
| `shop-sg` | `doc-site` | `zc-sg-shop` | `wrangler.shop-sg.jsonc` | `zc-sg-shop.zudolab.dev` |
| `landing-sg` | `doc-site` | `zc-sg-landing` | `wrangler.landing-sg.jsonc` | `zc-sg-landing.zudolab.dev` |
| `blog-sg` | `doc-site` | `zc-sg-blog` | `wrangler.blog-sg.jsonc` | `zc-sg-blog.zudolab.dev` |
| `sample` | `site-static` | `zc-demo-sample` | `wrangler.demo-sample.jsonc` | `zc-demo-sample.zudolab.dev` |
| `shop` | `site-static` | `zc-demo-shop` | `wrangler.demo-shop.jsonc` | `zc-demo-shop.zudolab.dev` |
| `landing` | `site-static` | `zc-demo-landing` | `wrangler.demo-landing.jsonc` | `zc-demo-landing.zudolab.dev` |
| `blog` | `site-static` | `zc-demo-blog` | `wrangler.demo-blog.jsonc` | `zc-demo-blog.zudolab.dev` |
| `sample-editor` | `demo-editor` | `zc-demo-sample-editor` | `wrangler.demo-sample-editor.jsonc` | `zc-demo-sample-editor.zudolab.dev` |
| `shop-editor` | `demo-editor` | `zc-demo-shop-editor` | `wrangler.demo-shop-editor.jsonc` | `zc-demo-shop-editor.zudolab.dev` |
| `landing-editor` | `demo-editor` | `zc-demo-landing-editor` | `wrangler.demo-landing-editor.jsonc` | `zc-demo-landing-editor.zudolab.dev` |
| `blog-editor` | `demo-editor` | `zc-demo-blog-editor` | `wrangler.demo-blog-editor.jsonc` | `zc-demo-blog-editor.zudolab.dev` |

`pnpm demo:build-site <sample|webshop|landing|blog|dir>` builds a static host
artifact. `pnpm demo:build-editor <sample|shop|landing|blog|dir>` emits the
selected host's `dist-editor`, using that host's config, component pack,
stylesheet and generated project. `pnpm demo:build-editors` discovers all four
demo hosts and builds their editors one at a time. The `demo-editor` artifact
contract, browser lane, target-specific verification and CI handoff are
described in [`docs/hosted-demo.md`](./docs/hosted-demo.md).

The `doc` target runs `pnpm doc:build-site`, verifies `doc/dist` with
`doc-site-manifest.json`, and serves extensionless documentation routes with
the default `auto-trailing-slash` handling and explicit `404-page` behavior.
Production delivery is currently stopped (see [Hosted sites](#hosted-sites)).
Once re-enabled, production consumes only successful `main` CI artifacts named
for the exact 40-character commit SHA, verifies each target again, captures the
current single-version deployment, runs a Wrangler dry run, and activates only
the version ID returned by the upload. The workflow is serialized per target and
fails closed on stale `main`, partial credentials, a missing rollback target,
split traffic or an artifact/source mismatch.

The first rollout of a never-created Worker uses plain `wrangler deploy` to
bind its custom domain and has no rollback target. The owner runbook covers
the pre-rollout cleanup of retired Workers, partial-first-deploy recovery,
targeted `workflow_dispatch` runs, token scopes and captured-version rollback:
[`docs/hosted-demo.md`](./docs/hosted-demo.md).

The `sample-sg` target runs `pnpm sg:build-site`; the other styleguide targets
run `pnpm sg:build-styleguide <shop-sg|landing-sg|blog-sg>`. Each
verifies its own `styleguide/<host>/dist` with the `doc-site-manifest.json`
contract and takes the missing-Worker path on its first rollout. Run
`pnpm sg:build-styleguides` to build all four catalogs serially.

Prove the exact local artifact with:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm smoke:host-install
pnpm demo:build-editors
```

## Destructive current-only policy

There are no users and no persisted production data. Provisional routes,
schemas, storage identities, source layouts, and file-provider layouts may be
destructively replaced with the clearest current contract. Do not add
migrations, redirects, aliases, legacy fallbacks, compatibility shims, or
compatibility fixtures.

This authorization is limited to this project's current application state. It
does not authorize deleting or replacing unrelated repositories, hosting
resources, domains, credentials, user files, or other infrastructure.

## Provenance and final evidence

The initial implementation was ported with provenance from
`Takazudo/zudo-sg@f1206f3b82bdbfff791dcaf5d9918c2afdda0ae2`, without grafting
history or inheriting any zudo-sg infrastructure identity. That frozen source
reference is provenance only; zudo-sg no longer owns these applications. The
UI component set in `packages/ui` was likewise ported from the zudo-sg package
commit `6b0826cdaa14d9888e58c795ee015f70e2c5cbdf`, and zudo-sg no longer owns
it either.

After the Phase 3 root reaches `main`, the integration owner records one
canonical evidence block on both Phase 3 and Phase 4 epics: root PR URL; full
permanent `main` SHA; UI-pack and contract Git specs/SHAs and all version domains; and
green root-PR and post-merge CI URLs.
