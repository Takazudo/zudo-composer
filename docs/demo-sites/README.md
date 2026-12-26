# Demo sites

zudo-composer is an installable authoring tool; a website built with it is a
**host project**. The four demo sites under `packages/demo-*` are such host
projects kept as workspace members of this repository, so the tool is exercised
the way a real host exercises it — through its `bin`, its `zudo-composer/config`
subpath and a host-owned component pack — without any of them leaking into the
published package.

| Package | Site | Editor | Styleguide | Token namespace | One-off dev port |
| --- | --- | --- | --- | --- | --- |
| `packages/demo-sample` | `zc-demo-sample.zudolab.dev` | `zc-demo-sample-editor.zudolab.dev` | `zc-sg-sample.zudolab.dev` | provider | 4184 |
| `packages/demo-webshop` | `zc-demo-shop.zudolab.dev` | `zc-demo-shop-editor.zudolab.dev` | `zc-sg-shop.zudolab.dev` | `shop-` | 4181 |
| `packages/demo-landing` | `zc-demo-landing.zudolab.dev` | `zc-demo-landing-editor.zudolab.dev` | `zc-sg-landing.zudolab.dev` | `land-` | 4182 |
| `packages/demo-blog` | `zc-demo-blog.zudolab.dev` | `zc-demo-blog-editor.zudolab.dev` | `zc-sg-blog.zudolab.dev` | `blog-` | 4183 |

Each styleguide is a standalone `styleguide/<name>/` host with its own frozen
lockfile. Sample catalogs the repository-owned `@zudo-composer/ui` pack; Shop,
Landing and Blog catalog their corresponding host-owned packs and install only
the shared component-contract handoff. Use `pnpm sg:build-site` for Sample,
`pnpm sg:build-styleguide <shop-sg|landing-sg|blog-sg>` for one demo catalog,
or `pnpm sg:build-styleguides` to build all four serially. Their setup and
ownership details are in the individual `styleguide/*/README.md` files and the
[hosted demo runbook](../hosted-demo.md).

Sample Studio is the symmetric fourth host, `packages/demo-sample`. It uses
the repository-owned `@zudo-composer/ui` pack, whose twelve components it shows.
Its pictures are Markdown images in Content, four of the five Studio image rows
in the package-owned Assets store; the Services page keeps the provider's
placeholder box. Webshop, Landing and Blog assert their 16, 6 and 10
images in their own `pnpm test` suites, including metadata, encoding and the 250
KiB file limit. The central imagery test retains those Studio seed rows and the
8 MiB combined source budget, discovering every host's manifest automatically.
Webshop, Landing and Blog use image `asset-use` fields; Sample's Markdown
image destinations remain URL-based, since `asset-use` does not apply to
Markdown image/link destinations.

Generation, asset import, and release commands are provided directly by the
installed `zudo-composer` tool in each host.

## Source authority

The demos are mock, test and demo hosts for the product's primary model: page
templates and site structure are host code, and Composer manages data. In
each host, `site-project.ts` (generated to `site-project.json`) is the only owner of
compositions, content rules (Mapping) and the sitemap. Changing structure means
changing that source, running `zudo-composer generate`, and regenerating the
committed CMS with `pnpm cms:regenerate`; the editor never writes structure.
`page-metadata.ts` beside it names the site and says which Entry holds each page's
title, description and sharing texts; see [Page metadata](../source-metadata.md).

`pnpm dev` in a demo opens the generic SiteProject source binding: the
committed `site-project.json` is the reviewed structure, and the editor refuses
to start when the saved workspace differs from it in anything but Content
values. The page tree, page composition and content rules are shown read-only.
Content values, new Entries in every list, and Assets stay editable. The live
preview draws the open page from the typed values: `host-document.ts`
server-renders it with the host's own pack through `zudo-composer/host-document`;
see [Trusted host document renderer](../host-document-renderer.md#pack-rendered-hosts).

The static site output is unchanged: `zudo-composer build-site` still renders
the committed `site-project.json`. The disposable hosted editors bundle that
JSON into the browser and open the same editor, with no server: Content history,
compare and restore run against a store in the visitor's browser, and the live
preview draws the open page there from the working values, unsaved ones included. See
[Disposable hosted demo](../hosted-demo.md).

## What a demo package is

Webshop, Landing and Blog are complete hosts in the **self-reference** pack shape
(`fixtures/self-host` is the minimal model; README section "Component packs and
themesets" explains the rule):

```text
packages/demo-<name>/
├── package.json               name "demo-<name>", exports "./components" and "./host-document"
├── zudo-composer.config.ts    pack: "demo-<name>/components", hostDocument
├── host-document.ts           the trusted saved-page renderer (createPackDocumentRenderer)
├── components/
│   ├── pack.ts                defineComponentPack({ packId: "demo-<name>", ... })
│   └── *.tsx                  the host's own zudo-react components
├── styles/base.css            Tailwind preflight + utilities, one @theme namespace, @source "../components"
├── site-project.ts            the authored site, written with zudo-composer/authoring
├── site-project.json          generated from site-project.ts; committed; guarded by the CLI
├── images-src/manifest.json   source images to seed into the Assets store
├── cms/{compositions,content,  the committed ready workspace records
│   mappings,sitemaps,workspaces}/ (generated; regenerated by the canonical CLI)
├── cms/assets/                the committed Assets store (catalog.json + versions/)
├── public/uploaded-assets/    publicAssetsDir (kept with .gitkeep)
├── __tests__/                 pack assertions, component render tests, site-compile checks
└── README.md
```

Rules that fall out of the tool's contract, and that the package tests assert:

- `pack` and every `source.module` are exactly `demo-<name>/components`; no
  exported subpath contains a `src` segment; `exports` targets are plain strings
  because the pack is resolved with `createRequire`.
- The pack imports nothing from `@zudo-composer/ui`. A demo owns its whole themeset.
- Tailwind v4 runs with **no default theme**: only `tailwindcss/preflight` and
  `tailwindcss/utilities` are imported, so every utility a component uses must
  come from a token in the package's own `@theme` block. Tokens live in one
  namespace per demo (`--color-shop-*`, `--color-land-*`, `--color-blog-*`).
- `site-project.json` is never edited by hand. `zudo-composer generate` is the
  only writer; `zudo-composer generate --check` fails while the committed file
  is stale or missing.
- Every setting except `pack` keeps its default, so `cms/` is `dataDir` and
  `public/uploaded-assets` is `publicAssetsDir`, exactly as in a fresh host.

## generate → seed → dev

```sh
cd packages/demo-webshop
pnpm generate
pnpm seed
pnpm dev --port 4181
```

1. **generate** (`zudo-composer generate`) imports `site-project.ts`, builds the
   SiteProject aggregate, validates it against the package's pack manifest with
   the tool's own `validateSiteProject`, and writes `site-project.json` as
   canonical JSON (sorted keys, compact, trailing newline — the same form as
   `packages/demo-sample/site-project.json`). Validation failures list the
   diagnostics and write nothing.
2. **seed** (`zudo-composer assets import images-src/manifest.json &&
   zudo-composer seed`) runs two idempotent installed commands:
   - `zudo-composer assets import images-src/manifest.json` uploads every
     manifest entry into `cms/assets` through the filesystem Assets store,
     skipping any file whose name and checksum already exist — active, trashed
     or historical — so an author's edits are never undone.
   - `zudo-composer seed` activates `site-project.json` through the installed
     release protocol (see below).
3. **dev** boots the authoring server rooted at the package. `/site` delivers
   the activated release, `/composer` and the other authoring routes edit the
   host's CMS data. Several children may boot demos concurrently, so always pass
   the package's port from the table above and stop the server when done.

Ordinary authoring edits under `pnpm dev` can dirty the committed CMS records.
That is expected for a host with a tracked ready workspace; the browser lane
copies the whole tree before exercising those writes.

## How `zudo-composer seed` is used

On-disk CMS records are a transactional pointer format. The committed
`initial` workspace is ready for a fresh host to open; `zudo-composer seed`
runs the installed bin from the package root, loads the committed
`site-project.json`, and owns the release protocol when a local website release
is needed. The host is resolved from the working directory;
`ZUDO_ASSETS_STORE_ROOT` may point the asset step at a disposable store. The
command performs the following sequence, which
`scripts/run-site-project-browser.mjs` also exercises:

1. `list` — read the project's current head revision and the active triple;
   both are CAS preconditions the store compares verbatim.
2. `plan` — the whole aggregate plus a selection that **publishes every content
   entry**, with `expectedRevision` and `expectedActive` from step 1 (`null`
   before the first release).
3. `apply` — the exact plan; returns `revision` and `buildId`.
4. `build` — compiles the pinned candidate.
5. `activate` — swaps the active pointer under the same CAS precondition.

Release state lands in `.zudo-site-project/` under the package and is ignored.
The committed ready workspace records in
`cms/{compositions,content,mappings,sitemaps,workspaces}/` remain the baseline
for a fresh host; regenerate them only through the canonical ready-workspace
command. Re-seeding an already activated package replaces the active release
rather than failing. The full protocol is documented in
[`docs/site-project.md`](../site-project.md).

## Authoring with `zudo-composer`

```ts
import { defineSite, node } from "zudo-composer/authoring";
import { componentPack } from "./components/pack";

const site = defineSite({ id: "demo-blog", name: "Demo Blog", componentPack });

const frame = site.template({
  name: "Site frame",
  root: [node("blog.frame", {}, {}, "frame")],
  outlet: { target: { parentId: "frame", slotId: "content" } },
});
const articles = site.model({
  name: "Articles",
  kind: "collection",
  fields: [{ key: "heading", kind: "text" }, { key: "publishedOn", kind: "date" }, { key: "slug", kind: "slug" }],
});
site.entry(articles, { values: { heading: "First post", publishedOn: "2026-09-01", slug: "first-post" } });

const card = site.page({ name: "Article card", root: [node("blog.card", { title: "" }, {}, "card")] });
const cards = site.mapping({
  name: "Article card mapping",
  model: articles,
  composition: card,
  mode: { kind: "collection", sort: [{ field: "publishedOn", direction: "desc" }] },
  bindings: [
    { field: "heading", nodeId: "card", prop: "title" },
    { field: "slug", nodeId: "card", prop: "href", transform: { kind: "prefix", prefix: "/journal/" } },
  ],
});
const journal = site.page({ name: "Journal", template: frame, root: [node("blog.grid", {}, {}, "journal-grid")] });
site.attach(cards, { nodeId: "journal-grid", slotId: "items" });

const home = site.page({ name: "Home", template: frame, root: [node("blog.hero", { heading: "Welcome" })] });
const homeRoute = { title: "Home", page: home, children: [{ title: "Journal", slug: "journal", page: journal }] };
site.sitemap({ name: "Demo Blog sitemap", root: homeRoute, navigation: { primary: [homeRoute].map((route) => ({ route })) } });

export default site;
```

- Ids are derived from names (`"Article card"` → `article-card`) and field ids
  from `<modelId>-<key>`; pass `id` to pin one. Node ids default to
  `<compositionId>-<componentId>-<n>`; give any node a mapping targets an
  explicit id, as above.
- Content entries are keyed by field **key**; `Model.fieldId(key)` is the
  translation every mapping, query and sitemap route uses.
- `attach(mapping, { nodeId, slotId })` materialises a **collection** mapping's
  composition once per entry into a named slot of `nodeId`. The owner
  composition is found among the pages declared so far (pass
  `target.composition` if a node id is reused). The mapped composition must be
  detached (no template), the slot's `accepts` must admit the mapped root, and
  one attachment per slot — the compiler refuses anything else.
- `route: "entry-field"` on a mapping route gives one page per entry, addressed
  by that field (a `slug`) and titled by `titleField` (defaults to the model's
  first `text` field).
- `zudo-composer generate --check` is the currency guard; run it from the host
  root or pass `--root <dir>`.

## Gate wiring

- **TypeScript.** Each demo package has its own `tsconfig.json` (zudo-react JSX,
  Bundler resolution) referenced from the root `tsconfig.json`;
  `tsconfig.app.json` deliberately includes only `src` and the image editor.
  Every `packages/demo-*/zudo-composer.config.ts` is named in
  `tsconfig.host-config.json`, the one program that resolves
  `zudo-composer/config` the way a host does.
- **Vitest.** Each demo owns a `vitest.config.ts` and declares the test
  dependencies it imports, so `pnpm test` runs from that host's own
  directory. The root `demos` project remains an aggregate Node lane with the
  same zudo-react JSX runtime and none of the `app` project's `virtual:*` aliases;
  the `app` project excludes `packages/demo-*/**`.
  Component render tests use `renderToString` from `@takazudo/zfb/zudo-react/server`.
- **ESLint.** `eslint .` covers the packages with the root config; only the
  `packages/*/bin/**/*.mjs` Node globals were added.
- **Packaging.** The root `files` allowlist already keeps `packages/demo-*` out
  of the tarball; `scripts/check-package-conformance.mjs` now asserts it.
- **Install.** The lockfile was regenerated once for the new workspace members;
  `pnpm install --frozen-lockfile` must pass afterwards.
- **Browser lanes.** `test:browser:demos` (port 4176, `tests/browser-demos`)
  visits all four hosts one at a time. The prepared editor artifacts have a
  separate `test:browser:demo-editor [sample|shop|landing|blog]` lane on port
  4175; see "Browser lane" below.

## Browser lane

`pnpm test:browser:demos` (`scripts/run-demos-browser.mjs`) serves each of the
four demo packages' prepared `dist-site` on port 4176 — the static output
visitors get, since a source-owned host with a document renderer has no dev
`/site` — and crawls every route from its verified
`dist-site/site-manifest.json`. It never writes a host's CMS or release. The read-only check also compiles the current
project and requires matching source identity, routes and pinned asset bytes.
For each route it checks: 200 on direct navigation and after a reload, an `h1`, and zero
console errors or failed requests across the whole crawl
(`tests/runtime-failures.ts`). It also checks no horizontal overflow and a
tappable (≥44px) primary nav at 375×812, and runs one mock interaction per
demo: sample checks the hosted sample routes; webshop adds a product to the
cart and checks the header count; landing toggles yearly billing and checks a
tier price changes; blog submits a comment and checks it appears with a
success message. One demo at a time, like every other lane in this repository
— this one owns port 4176 and none of the lanes may run concurrently.

Before the editor lane, build all four editor artifacts with
`pnpm demo:build-editors`. `pnpm test:browser:demo-editor` serves each
`dist-editor` on port 4175, verifies `demo-editor-manifest.json`, and runs the
same editor acceptance suite serially. It does not rebuild or mutate a host's
CMS tree.

Before either the SiteProject or demos browser lane, prepare all discovered
host artifacts from the repository root:

```sh
pnpm demo:build-sites
pnpm test:browser:site-project
pnpm test:browser:demos
pnpm demo:build-editors
pnpm test:browser:demo-editor
```

The lanes read `manifest.routes` only after verifying every artifact file and
matching the current source, assets, tool identity and compiled sitemap. They
never rebuild; changing one host's sitemap requires preparing its new artifact,
with no central route-list edit. The SiteProject acceptance lane keeps Studio's
separate frozen route data, verified for parity with the Studio artifact.

## Static website build

Each demo site domain serves a static build of its host package: the delivered
site at `/`, with no authoring routes and no tool chrome. The editor domain
serves the corresponding disposable `dist-editor` artifact instead.

```sh
pnpm demo:build-site sample             # or webshop / landing / blog / a host directory
cd packages/demo-webshop && pnpm build:site   # the same, from the package
pnpm site-static:verify packages/demo-webshop/dist-site [expected-host-revision]
zudo-composer build-site --root /absolute/path/to/host
zudo-composer build-site --root /absolute/path/to/host --source-revision <host-revision>
zudo-composer build-site --root /absolute/path/to/host --print-routes
zudo-composer build-site --verify /absolute/path/to/dist-site
```

`demo:build-site` resolves the demo name or host directory and delegates to
`zudo-composer build-site --root <host>`, which builds and verifies the artifact.
The installed command defaults to the current host directory; a relative
`--root` resolves from the caller's current directory. The shipped
`server/site-build/vite-config.ts` roots Vite at that host and supplies the
tool's absolute HTML input and visitor entry. The host's own `index.html` and
Vite config are not build inputs.
At config time the build loads the host's config and pack
(`server/host-context.mjs`), then compiles the committed `site-project.json`
the way a release does: validation, an exact-version Assets lock from the
host's `cms/assets` store and `policy: "release"`. It never reads `.zudo-site-project/`, so no
seed or activation is needed, and a blocked project fails the build. The
compiled project and build plan are baked into `virtual:site-static-project`.
The entry `server/site-build/client/main.tsx` mounts `SiteDelivery` with a `static`
source at `basePath "/"`. It renders from `location.pathname` and handles clicks
on compiled routes with `pushState`.

Output, `<host>/dist-site/` (gitignored):

```text
index.html            the one HTML document; every route renders from it
assets/               hashed Vite output (JS, CSS)
uploaded-assets/      pinned asset versions (sha256-….ext) + the host's public/uploaded-assets files
_headers              Cloudflare rules: /assets/* immutable; per-file rules for pinned assets
site-manifest.json    not listed in itself
```

Public files are read directly from the host's resolved `publicAssetsDir`,
preserving nested paths under `uploaded-assets/`. A public file sharing a
release pin's path must have identical bytes. Public checksum files receive
the same header rules even when no page references them.

```json
{
  "schemaVersion": 1,
  "projectId": "demo-webshop",
  "tool": { "name": "zudo-composer", "version": "0.0.0" },
  "sourceRevision": "<optional caller-supplied host revision>",
  "projectSourceRevision": "<sha256 of canonical site-project.json>",
  "routes": ["/", "…every compiled sitemap pathname"],
  "files": { "<relative path>": "<sha256>" }
}
```

The verifier rejects:

- a file missing from the manifest or not on disk
- a checksum mismatch
- a pinned asset whose name is not its own hash
- `_headers` that do not match the pinned set
- a symlink
- server or filesystem markers (`node:fs`, `.zudo-site-project`, …) in HTML, JS or CSS

`tool` comes from the installed tool's `package.json`: `name`, `version`, and
the package's `gitHead` if one is present. The static builder performs no Git
lookup. `sourceRevision` is the exact nonempty `--source-revision` value,
defaulting to a nonempty `GITHUB_SHA`; the key is absent when neither is given.
It identifies the host's source and may use any revision system.
`projectSourceRevision` remains the SHA-256 of the canonical SiteProject data.

Verification compares any supplied expected host revision exactly, including
failing when the manifest omits it. The build command uses its resolved revision
as the expected value when verifying, also in `--verify` and `--print-routes`
modes. CI explicitly verifies each static artifact against its expected Git SHA.
The four production site targets retain that requirement, while the separate
`demo-editor` contract records the tool SHA, project SHA, all active immutable
asset versions and the editor route set in `demo-editor-manifest.json`.

**Serving.** Routes are client-side, and only `index.html` exists. So the
server must answer every unknown path with `index.html` (Cloudflare Workers
static assets: `not_found_handling: "single-page-application"`). The page then
renders the matching route, or the tool's plain not-found page. The HTTP status
is 200 in both cases.

**Chrome at `/`.** `DeliveryChrome` renders only the skip link (to
`#main-content`), `<main id="main-content">` and the state pages (loading,
blocked, not found, with a link to `/`). Header, navigation, breadcrumbs and footer
— including the "Built with zudo-composer" credit — are the host's own
global-template nodes. The links in a header and a footer are the host's
"Navigation links" entries, listed by the template (Sample has neither); the
components compute active state from `location.pathname`. Href prefixing is
a no-op at `/`, and `/uploaded-assets/` stays canonical. `/site` and
`/website-preview` render the same shape, plus one tool-owned preview strip
isolated in a shadow root. The page's only tool CSS is
`src/features/delivery/visitor.css`, which uses no authoring-app tokens.

`--print-routes` requires an existing `<host>/dist-site` artifact. It verifies
that artifact and prints only its manifest's route list as JSON, without
recompiling the current project. `--verify <dir>` verifies an existing artifact
without building or loading a host config; its relative path resolves from the
caller's current directory. Combine it with `--print-routes` to inspect that
directory's routes. A missing or invalid artifact exits unsuccessfully.

The compiler, artifact helpers, Vite configuration and visitor entry ship under
`server/site-build/`; `zudo-composer/site-build` retains the compiler and artifact
API, including the `SiteManifest` and `ToolIdentity` types. Both building and
artifact inspection work in a host without a Git checkout.

## Lists

Every list on a demo site — product grids, pricing tiers, article lists,
testimonials, FAQ items, comments — is rendered through one tool mechanism:
**collection attachments** (`src/site-project/compiler/compiler.ts`,
`materializeCollectionAttachments`). There is no prop array of items anywhere.

### The contract

A `SiteProject` carries `collectionAttachments: [{ id, order, composition,
mapping, target: { nodeId, slotId } }]`. During compilation of a route whose
composition, or the global template around it, owns an attachment:

1. The Mapping named by `mapping` must be in **collection mode**
   (`mode.kind === "collection"`); its query is evaluated against the Content
   model (`published-only` at release time, with the query's `conditions`,
   `sort`, `pins` and `limit`).
2. The Mapping's composition — the **item composition** — must be
   **detached**: no `document.binding`. A composition linked into a global
   template cannot be an item.
3. The **target node** (`target.nodeId`) must exist in the owning composition
   and its component must declare the **target slot** (`target.slotId`). If
   the slot declares `accepts`, every mapped root component id must be listed
   there; otherwise the attachment blocks with `attachment-slot-incompatible`.
4. **One attachment per slot.** A second attachment on the same
   `{ nodeId, slotId }` blocks with `attachment-slot-conflict`.
5. The item composition is materialised **once per query entry**, each copy
   evaluated through the Mapping bindings for that entry, then appended to the
   target node's slot after any statically authored children. Node ids are
   rewritten to stable repeated ids so authored and generated nodes never
   collide.
6. `cardinality: "single"` on the target slot caps the output at one node in
   total (authored + generated); list slots must declare `cardinality:
   "many"`.
7. Nested attachments are allowed (an item composition may own attachments
   itself) but cycles block, and the whole route shares one
   `MAX_MATERIALIZED_NODES` budget.
8. A **global template's** lists, such as the links of a shared header, come
   out alike on every page. They stand in no Entry of the page, so they cannot
   use `refers-to-enclosing`, and a `route-link` there needs an Entry with one
   page.

### Consequence: list items are rendered child nodes

The component that renders a list receives its items as **children in a named
slot**, already materialised. It never receives an array prop. Therefore:

- **Filter, sort, search and pagination are client-side operations over
  children.** The list component (`shop.product-grid`, `land.pricing-table`,
  `blog.article-list`, …) owns the current filter / sort / search / page state and the toolbar that
  edits it. Each item component registers with it through the pack's DOM slot
  link (`components/slot-link.ts`, a bubbling event answered by the nearest
  list) and decides for itself whether to render hidden
  (`hidden` attribute; the node stays mounted) and which CSS `order` to take.
  Sorting is expressed with `order` on the items inside a flex/grid parent, so
  the DOM order — which matches the Mapping query's sort — is never mutated.
- **Item components carry the data they need to be filtered as props** (a
  category id, a price number, a tag list, a date) even when the visible
  rendering does not show them. These props are ordinary contract fields
  filled by the Mapping.
- **Counts come from children.** "12 products", "3 results" and "page 2 of 3"
  are computed by the list component from the number of subscribed items, not
  from a prop.
- **Without a provider, an item renders normally.** An item component used
  outside its list (authored statically, or shown on its own) must treat
  a missing context as "visible, natural order".
- **The Mapping query does the server-side share**, with query `conditions` and
  `sort`. `refers-to-enclosing` on a `reference` or `reference-list` field lists
  the entries that name the page's own entry (a category's products, a tag's
  articles), so one rule serves every such page, also the page of a category
  that an editor adds. `equals` on a `choice`, `boolean` or `slug` field picks
  a fixed set ("featured" strips, the links of the header). Client-side
  filtering only narrows further within one page.

### What a Mapping can put into an item

A binding writes one **scalar** component prop (`text`, `select`, `number`,
`boolean`, `color`); structured props (`list`, `group`, `tuple`) are not
mapping targets (`structured-target-unsupported`). The compatibility matrix is
`src/mapping/resolver/compatibility.ts`. The projections the demo docs rely on:

| Need | Content field | Projection → transform | Target prop kind |
| --- | --- | --- | --- |
| Title, intro, body markdown, date text | `text` / `long-text` / `markdown` / `date` | `value` → `identity`, `truncate-160`, `date-medium` | `text` |
| Link to the entry's own page | `slug` | `value` → `prefix "/products/"` (or `/journal/`) | `text` (`href`) |
| Link to another entry's page | `reference` | `route-link` → `identity` | `text` (`href`) |
| Category / author id as a variant | `reference` | `reference-id` → `identity` | `select` (options = record ids) or `text` |
| Look or state (card style, stock) | `choice` | `value` → `identity` | `select` (the same option values) |
| Number (price, stock, columns) | `number` | `value` → `identity` | `number` |
| Flag (featured, published-in-nav) | `boolean` | `value` → `identity` | `boolean` |
| Image | `asset-use` field (`use: "image"`) | `asset-url` → `identity` | `text` (a prop named `src`, `href`, `poster` or `url`) |
| Image alt | `asset-use` field (`use: "image"`) | `asset-text alt` → `identity` | `text` |
| Tags as filter data | `reference-list` | not bindable — see below | — |

Images: `asset-url` is the path from an `asset-use` value to an `<img>`: it
projects the canonical authoring URL `/uploaded-assets/asset-<id>` and the
asset pass rewrites it to the immutable `/uploaded-assets/sha256-….webp` URL at
release. The asset pass still only pins URL-valued props named `src` / `href` /
`poster` / `url`; a mapped asset URL on any other prop name makes impact
inspection incomplete and blocks release with `asset-impact-incomplete`.
Webshop, Landing and Blog use `asset-use` with `asset-url` / `asset-text`;
Sample's Markdown image destinations remain URL-based, since `asset-use` does
not apply to Markdown destinations. Mapping only binds onto scalar targets, and
no projection turns a structured `reference-list` value into one, so related
items stay on a second attachment rather than a `reference-list` binding.

Lists inside an entry (tags, spec rows, feature bullets) that must reach a
component are flattened at authoring time into fixed scalar fields (`tag1`,
`tag2`, `tag3`; `spec1Label` / `spec1Value` …) — the `site-project.ts`
authoring source owns that flattening, and the Content model keeps the real
`list`, `object` or `reference-list` field for queries and for editors.

### Standard shapes used by every demo

```text
Catalog page composition (owned by a sitemap node)
└─ shop.product-grid            ← target node, declares slot "items"
   └─ slot items (many, accepts: ["shop.product-card"])
      ├─ (authored children: none)
      └─ attachment "catalog-cards" → Mapping "product-card" (collection)
           item composition "product-card" (detached)
           └─ shop.product-card ← root; every prop bound from the products model
```

- One item composition per list kind (product card, tier, article card,
  testimonial, FAQ item, comment). Several attachments may reuse it with
  different queries (all products; category = desk; featured = true).
- The list component's slot always names `accepts: [<item component id>]` so
  the compiler rejects a wrong item root before the browser does.
- A page that shows two lists owns two attachments on two different target
  nodes (home: featured grid + FAQ), never two on one slot.

**Every text a visitor reads comes from an Entry**, so a click on it in the
preview opens its field. The Compositions hold only "Static …" stand-ins. Four
things stay in code: the brand name and an eyebrow that names the kind of page
("Legal", "Tag"); list props such as a breadcrumb trail or a hero's buttons,
which a Mapping cannot fill; words a component writes itself ("8 articles", form
labels, a cart's totals); and the fixed words that a content rule puts in front
of a value ("Read ", "Ask about ").

- **The words of one page** are a `single` type bound to that page (Home
  content, Pricing content, …).
- **The words that several pages share** (a header's button, the footer, a call
  to action, the heading over related items) are one entry of the type "Site
  copy". A block reaches a template or a page that is already bound to another
  type only through a collection attachment, so "Site copy" is a `collection`
  that holds one entry, and its rules say `limit: 1`; a `single` type cannot
  fill a slot. The editor treats such a type as a single entry, not as a list.
- **A stack holds one shared block** (`land.stack`, `shop.stack`, `blog.stack`,
  `ui.stack`) where a page has no free slot of its own, because one slot takes
  one attachment.
