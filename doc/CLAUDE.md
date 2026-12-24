# Documentation Site (zudo-doc)

The `doc/` directory is the English developer documentation site for
`zudo-composer`, built with [zudo-doc](https://github.com/zudolab/zudo-doc)
19.2.0 on the aligned zfb 10.1.0 family, using zudo-react and Wind. The Drift theme, layout, chrome, routes, and interactive islands
come from the package; this workspace owns the config and MDX content.
zudo-doc 19 requires Node 26.15.0 or later, so `doc/package.json` declares
`engines.node: ">=26.15.0 <27"`; CI builds the site on the root `mise.toml` Node 26.15.0.

## Structure

- `zfb.config.ts` — the site configuration and its intentional overrides
- `src/content/docs/<category>/<page>.mdx` — English documentation pages; the
  filesystem defines the sidebar
- `src/styles/global.css` — the public package CSS and Wind layer setup
- `pages/index.tsx` — the package home route re-export
- `pages/docs/[[...slug]].tsx` — the host-owned documentation route seam
- `brand/` — social-card source SVG and optional renderer
- `public/` — static site assets, including the social-card PNG and favicons
- `../.claude/skills/zudo-doc-writing/SKILL.md` — the writing and navigation
  rules to consult before editing pages

The header categories are `overview/`, `architecture/`, `setup/`, `guides/`,
and `development/`. Each category has an `index.mdx` landing page and its
sibling pages; add a page to the matching directory so the generated
navigation stays in sync.

## Development

Run these commands from the repository root:

```sh
pnpm doc:dev      # zfb dev server plus the document-history server
pnpm doc:build    # static production build to doc/dist/
pnpm doc:check    # zfb content and TypeScript checks
pnpm doc:build-site # production build plus doc-site-manifest.json and artifact verification
```

The package-local equivalents are `pnpm -C doc dev`, `pnpm -C doc build`, and
`pnpm -C doc check`. `doc:build-site` is a root-only artifact wrapper, not a
script in the `doc` package.
The root `check` chain runs `doc:check` and `doc:build-site` before the packed
host-install proof; those checks must stay behind the no-deploy audit.

The package base tsconfig owns the zudo-react JSX settings. Keep project aliases,
but do not restore React-to-Preact aliases or override the base declaration files.
The docs route follows the published ZFB 8+ content-view pattern: a module-scope
`createChromeLoader(payload, bindings)` builds route context and chrome for each
content revision of the request's `ctx.content`, `paths()` and the page are
async, and `getStaticProps` delegates to `getDocPageStaticProps`. Its bindings
bind `DocHistoryBoundary` from `@takazudo/zudo-doc/doc-history-area` so the server
boundary owns history hydration and keeps fallback markup out of Island props.

`zudoDoc()` registers the public Wind manifest automatically. The CSS entry uses
`zw-reset`/`zd-flow`, public package CSS imports and ordinary `:root` token
overrides. Do not restore Tailwind directives or the removed `safelist.css` and
`theme-no-reset.css` imports. Check utility coverage with
`pnpm -C doc exec zfb wind audit --project-root . --fail-on error`, then verify
emitted CSS and browser behavior as well as the real production artifact.

## Build output shape

`pnpm doc:build` writes the root-mounted static site to `doc/dist/`:

- `doc/dist/index.html` and `doc/dist/404.html` are the root pages.
- `doc/dist/docs/<category>/index.html` contains each category landing page.
- `doc/dist/docs/<category>/<page>/index.html` contains each content page.
- `doc/dist/assets/` contains the generated CSS and JavaScript bundles.
- The favicon files and package-owned routes (such as the sitemap, robots file,
  and search index) are copied into the static output.

Because `base` is `/`, emitted links and asset URLs are root-relative. Build
output and zfb working directories are ignored; a build must not leave
untracked `doc/dist/`, `doc/.zfb/`, or `doc/.zfb-build/` files.

The documentation site is the `doc` target in the thirteen-target trusted-run
pipeline, served at [zudo-composer.zudolab.dev](https://zudo-composer.zudolab.dev/).
The target registry and its cf modes (root `cloudflare.config.ts`) are:

| Target key | Kind | Worker | cf mode | Domain | Artifact directory | Manifest | CI artifact |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `doc` | `doc-site` | `zudo-composer` | `--mode doc` | `zudo-composer.zudolab.dev` | `doc/dist` | `doc-site-manifest.json` | `doc-site-<sha>` |
| `sample-sg` | `doc-site` | `zc-sg-sample` | `--mode sample-sg` | `zc-sg-sample.zudolab.dev` | `styleguide/sample/dist` | `doc-site-manifest.json` | `sample-sg-site-<sha>` |
| `shop-sg` | `doc-site` | `zc-sg-shop` | `--mode shop-sg` | `zc-sg-shop.zudolab.dev` | `styleguide/shop/dist` | `doc-site-manifest.json` | `shop-sg-site-<sha>` |
| `landing-sg` | `doc-site` | `zc-sg-landing` | `--mode landing-sg` | `zc-sg-landing.zudolab.dev` | `styleguide/landing/dist` | `doc-site-manifest.json` | `landing-sg-site-<sha>` |
| `blog-sg` | `doc-site` | `zc-sg-blog` | `--mode blog-sg` | `zc-sg-blog.zudolab.dev` | `styleguide/blog/dist` | `doc-site-manifest.json` | `blog-sg-site-<sha>` |
| `sample` | `site-static` | `zc-demo-sample` | `--mode sample` | `zc-demo-sample.zudolab.dev` | `packages/demo-sample/dist-site` | `site-manifest.json` | `demo-site-sample-<sha>` |
| `shop` | `site-static` | `zc-demo-shop` | `--mode shop` | `zc-demo-shop.zudolab.dev` | `packages/demo-webshop/dist-site` | `site-manifest.json` | `demo-site-shop-<sha>` |
| `landing` | `site-static` | `zc-demo-landing` | `--mode landing` | `zc-demo-landing.zudolab.dev` | `packages/demo-landing/dist-site` | `site-manifest.json` | `demo-site-landing-<sha>` |
| `blog` | `site-static` | `zc-demo-blog` | `--mode blog` | `zc-demo-blog.zudolab.dev` | `packages/demo-blog/dist-site` | `site-manifest.json` | `demo-site-blog-<sha>` |
| `sample-editor` | `demo-editor` | `zc-demo-sample-editor` | `--mode sample-editor` | `zc-demo-sample-editor.zudolab.dev` | `packages/demo-sample/dist-editor` | `demo-editor-manifest.json` | `demo-editor-sample-<sha>` |
| `shop-editor` | `demo-editor` | `zc-demo-shop-editor` | `--mode shop-editor` | `zc-demo-shop-editor.zudolab.dev` | `packages/demo-webshop/dist-editor` | `demo-editor-manifest.json` | `demo-editor-shop-<sha>` |
| `landing-editor` | `demo-editor` | `zc-demo-landing-editor` | `--mode landing-editor` | `zc-demo-landing-editor.zudolab.dev` | `packages/demo-landing/dist-editor` | `demo-editor-manifest.json` | `demo-editor-landing-<sha>` |
| `blog-editor` | `demo-editor` | `zc-demo-blog-editor` | `--mode blog-editor` | `zc-demo-blog-editor.zudolab.dev` | `packages/demo-blog/dist-editor` | `demo-editor-manifest.json` | `demo-editor-blog-<sha>` |

The `doc-site-build` job uploads `doc-site-<sha>` from `doc/dist`; the
`sample-sg-site-build` job uploads `sample-sg-site-<sha>` from
`styleguide/sample/dist`. The Shop, Landing and Blog styleguide build jobs upload their corresponding
`<host>-sg-site-<sha>` artifacts from `styleguide/<host>/dist`. All five
doc-site targets use `doc-site-manifest.json`;
static targets use `site-manifest.json` and editor targets use
`demo-editor-manifest.json`. Keep this table aligned with
`scripts/hosted-demo/targets.mjs`, which the root `cloudflare.config.ts` reads.

Before the first rollout, an owner must delete the retired Workers
`zudo-composer`, `zudo-composer-doc`, `zudo-composer-demo-shop`,
`zudo-composer-demo-landing` and `zudo-composer-demo-blog`; the replacement
targets then create the current Worker names and bindings. The new `doc` target
intentionally reuses the `zudo-composer` name after that clean break. If only one of
`cf workers deployments list` or `cf workers versions list` reports a new Worker as missing, treat it
as a partial first deploy: delete that target's Worker, confirm both listings
report it missing, and rerun the same target. Never bootstrap a partial state
with a plain deploy.

The standalone `styleguide/sample/` host is outside the tool. Its `sample-sg`
target is a new Worker built by `pnpm sg:build-site`, so its first rollout also
uses the missing-Worker path.

The deployment token needs Account › Workers Scripts › Edit and Account ›
Account Settings › Read, plus Zone › Workers Routes › Edit, Zone › DNS › Edit
and Zone › Zone › Read for `zudolab.dev`. For a manual rollback, use the
captured version ID and that target's Worker name and cf mode; do not infer an
older version from a list:

```sh
pnpm exec cf workers deployments create --worker zudo-composer --mode doc --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-sg-sample --mode sample-sg --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-sample --mode sample --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-sample-editor --mode sample-editor --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-shop --mode shop --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-shop-editor --mode shop-editor --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-landing --mode landing --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-landing-editor --mode landing-editor --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-blog --mode blog --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
pnpm exec cf workers deployments create --worker zc-demo-blog-editor --mode blog-editor --strategy percentage --versions '[{"version_id":"<version-id>","percentage":100}]'
```

For a manual `workflow_dispatch`, provide the successful main CI `run_id`, the
full `sha`, and one registry `target` key when a targeted rollout is needed;
the guard still verifies the same-repository run and current `main` head.

## Documentation structure

Before adding a page, changing what a page is for, or changing a category, read `doc/AUTHORING.md` — this site's single editorial policy. Check for an existing page with the same role, the right category for the content, and whether the change alters what a category means. `doc/AUTHORING.md` holds the category boundaries and the minimal procedure; do not copy its category rules into this file.

Typo, wording, and formatting fixes skip this structure check.

## Content conventions

- Invoke `/zudo-doc-writing` before creating or editing any page.
- Every page has YAML frontmatter with `title` and `sidebar_position`; content
  pages also have a one-sentence `description`.
- Category `index.mdx` files contain only a short introduction and
  `<CategoryNav category="<category>" />`.
- The frontmatter title supplies the page's h1. Start body content at `##`; do
  not add a `#` heading.
- Link between pages with relative paths that include `.mdx`, for example
  `[Configuration](../setup/configuration.mdx)`.
- Heading IDs are hierarchical. When linking to a heading, use the ID from the
  built HTML rather than assuming a flat slug; stale anchors are build errors.
- Leave a blank line after every opening admonition fence (and before its
  closing `:::`):

  ```mdx
  :::note

  Body text.

  :::
  ```

The repository's `docs/` directory remains the operator-reference surface;
`doc/` is the zudo-doc developer site.
