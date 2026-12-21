# zudo-composer documentation brand

The mark is a wireframe-card layout: two stacked panes on the top row and two
on the bottom, with the lower-right pane open as a frame. Every opening is
transparent negative space. The product name is `zudo-composer`, always
lowercase.

This identity belongs to the official docs site (`doc/`) and the Sample and
Shop styleguide catalogs that currently share the docs favicon set. Landing
and Blog keep their own pack marks.

## Files

| File | Contents |
| --- | --- |
| `source/social-card.svg` | Approved 1200×630 path-only OGP source |
| `source/render-social-card.cjs` | Optional renderer for `public/img/social-card.png` |
| `public/img/social-card.png` | 1200×630 opaque PNG (`og:image`, `twitter:image`) |
| `public/favicon.svg` | `#111111`, or `#ffffff` under `prefers-color-scheme: dark` |
| `public/favicon.ico` | Black mark on white backing, frames 16/32/48 |
| `public/favicon-16x16.png`, `public/favicon-32x32.png` | Black mark on white backing, exact sizes |

The SVG favicon has no background tile. The white backing belongs to the
raster favicons only.

## Social card

[`source/social-card.svg`](source/social-card.svg) owns the approved
`02-wireframe-cards` composition. It is self-contained and renders without
fonts or external assets. The background is charcoal `#191b1d`.

## Regenerating

Normal docs builds use the committed files and need none of these tools.

Use the repository’s Node version from `mise.toml`. From the repository root,
install the optional rendering tools into a temporary directory:

```sh
zc_social_tools="$(mktemp -d)"
npm install --prefix "$zc_social_tools" --no-save --package-lock=false \
  @resvg/resvg-js@2.6.2 sharp@0.35.6
NODE_PATH="$zc_social_tools/node_modules" node doc/brand/source/render-social-card.cjs
git diff --exit-code -- doc/public/img/social-card.png
```

The renderer reads the SVG, rasterizes it at 3600 px wide with resvg, then
uses sharp to remove the alpha channel, resize to 1200 px wide and encode
the opaque PNG at compression level 9. Rendering writes only
`doc/public/img/social-card.png`. Regenerating the approved SVG should match
the committed PNG byte for byte.
