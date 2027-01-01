# zudo-composer

`zudo-composer` is an installable zudo-react authoring **tool**, not an application
with its own content. A host project installs it, points it at its own
components and a `zudo-composer.config.ts`, and gets five authoring products
over a shared filesystem storage engine:

- Composer owns its document model, source generation, reuse rules, chrome,
  preview renderer, and same-origin iframe protocol.
- Content owns its model, Entry library, and authoring UI.
- Mapping owns its binding model, resolver, preview handoff, and authoring UI.
- Sitemapper owns its page-tree model, library, authoring UI, and route
  resolution.
- Assets owns its metadata model, library route, and upload/delivery boundaries.

**Documentation: <https://zudo-composer.zudolab.dev>**

## Live demos

Changes in the demo editors stay in your browser until you choose "Reset this
demo" in their guide.

| Demo | Site | Editor | Styleguide |
| --- | --- | --- | --- |
| Sample Studio | <https://zc-demo-sample.zudolab.dev> | <https://zc-demo-sample-editor.zudolab.dev> | <https://zc-sg-sample.zudolab.dev> |
| Nightjar Supply (shop) | <https://zc-demo-shop.zudolab.dev> | <https://zc-demo-shop-editor.zudolab.dev> | <https://zc-sg-shop.zudolab.dev> |
| Orrery (landing page) | <https://zc-demo-landing.zudolab.dev> | <https://zc-demo-landing-editor.zudolab.dev> | <https://zc-sg-landing.zudolab.dev> |
| Margin Notes (blog) | <https://zc-demo-blog.zudolab.dev> | <https://zc-demo-blog-editor.zudolab.dev> | <https://zc-sg-blog.zudolab.dev> |

## How it is used

Page structure, templates and components are host code (`site-project.ts` and
the component pack). Composer manages the data those templates read: Content
entries and Assets, previewed through the host's own document renderer, plus
the CLI, MCP, read API and publish surfaces over that data. Everything is
persisted in the host's own project files. The tool does not depend on
zudo-doc, a zfb application runtime or configuration, or a styleguide registry.

The authoring routes are `/`, `/composer`, `/composer/preview`, `/content`,
`/mapping`, `/sitemapper` and `/assets`; emitted files live under `/assets/` and
committed host files under `/uploaded-assets/`. The SiteProject release model
(provider-scoped graph, whole-project apply, active identity and CAS revisions,
immutable builds, diagnostics) is specified in
[`docs/site-project.md`](./docs/site-project.md).

## Installing into a host project

There is no stable npm release yet. With pnpm 12.30.1 and Node.js 26.15.0,
install the tool, the component contract and the optional UI pack from exact
Git commits. Pin `@takazudo/zfb` directly so the tool and pack share one
zudo-react runtime.

```sh
pnpm add -D --save-exact "@takazudo/zfb@10.2.1" \
  "zudo-composer@git+https://github.com/Takazudo/zudo-composer.git#<commit>" \
  "@zudo-composer/component-contract@git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0" \
  "@zudo-composer/ui@git+https://github.com/Takazudo/zudo-composer.git#18b3b42b8159bfb12c36492cc82bdd58e36fd978"
```

Replace `<commit>` with a full 40-character tool commit. Then declare the pack
at the host root; `pack` is the only setting without a default:

```ts
// zudo-composer.config.ts
import { defineComposerConfig } from "zudo-composer/config";

export default defineComposerConfig({ pack: "@zudo-composer/ui/composer-pack" });
```

Every other setting is host-root-relative: `dataDir` defaults to `cms`, the
root of the four JSON domains plus assets. Run `zudo-composer dev`, or create a
populated host with `zudo-composer init <new-directory>`. See
[Installing into a host](https://zudo-composer.zudolab.dev/docs/setup/installing-into-a-host),
[Configuration](https://zudo-composer.zudolab.dev/docs/setup/configuration) and
the [CLI reference](https://zudo-composer.zudolab.dev/docs/setup/cli).

## Package identities

The repository owns its dogfood component set in `packages/ui`. It is an
ordinary component pack: the tool never bundles it, never lists it as a
dependency and never falls back to it, so there is no dual provider and no
fallback registry. The pack's focused `@takazudo/zfb-md-wasm` dependency renders
`ProseMd`.

| Package | Identity | Handoff |
| --- | --- | --- |
| `@zudo-composer/ui` | package `@zudo-composer/ui@0.1.0`, pack `@zudo-composer/ui@1.0.0` | `ui-handoff.json`, branch `package/ui-v1`, `git+https://github.com/Takazudo/zudo-composer.git#18b3b42b8159bfb12c36492cc82bdd58e36fd978` |
| `@zudo-composer/component-contract` | `@zudo-composer/component-contract@1.0.0` | `contract-handoff.json`, `git+https://github.com/Takazudo/zudo-composer.git#c0b452da075b66757c60bd0d721a47062d4354d0` |

The component-contract handoff is separate from the UI-pack handoff. External
hosts use only these exact root Git specs with `--frozen-lockfile`, never a
branch, tag, sibling checkout, `workspace:`, `file:`, `link:`, `path:` or
copied source.

The application was ported from
`Takazudo/zudo-sg@f1206f3b82bdbfff791dcaf5d9918c2afdda0ae2` and `packages/ui`
from zudo-sg package commit `6b0826cdaa14d9888e58c795ee015f70e2c5cbdf`, as
provenance only.

## Current-only policy

There are no users and no persisted production data, so provisional schemas
and layouts are replaced outright: no migrations, redirects, aliases, legacy
fallbacks, compatibility shims or compatibility fixtures. This never covers
unrelated repositories, hosting resources, domains or credentials.

## Developing this repository

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm check
```

Local workflow, validation gates, browser lanes, CI, styleguides and the
hosted-demo pipeline are documented under
[Development](https://zudo-composer.zudolab.dev/docs/development). The site's
source is [`doc/`](./doc/); operator references live in [`docs/`](./docs/).
