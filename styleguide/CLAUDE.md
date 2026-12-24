# Standalone styleguides

`sample/`, `shop/`, `landing/` and `blog/` are catalog hosts built with the
`zudo-sg` engine. They sit outside the tool:

- Each is a standalone project with its own frozen lockfile, not a root
  workspace member. The root lockfile must never contain `@takazudo/zudo-sg`
  (`pnpm provider:boundary`).
- `sample/` installs `@zudo-composer/ui` and `@zudo-composer/component-contract`
  by the exact root Git specs in `ui-handoff.json` and `contract-handoff.json`,
  never a `link:` spec. `shop/`, `landing/` and `blog/` pin only the contract
  and must not depend on the UI pack. `pnpm sg:pins` enforces both.
- Stories belong to these hosts, never to `packages/ui`.
- The shells use zudo-react/Wind; the packs render in a separate host-owned
  preview graph. Do not serialize render functions into the shell or merge
  preview CSS into the shell Wind graph.
- Thumbnail capture needs the host's pinned Playwright browser installed before
  each build.

Build from the repository root: `pnpm sg:build-site` (Sample),
`pnpm sg:build-styleguide <shop-sg|landing-sg|blog-sg>` (one demo host, including
its frozen install) or `pnpm sg:build-styleguides` (all four, serially).
