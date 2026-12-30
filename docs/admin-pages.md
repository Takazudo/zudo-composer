# Host admin pages

An editor can open a section supplied by the host. The host owns the whole area under
the Composer bar. The section can use its own rail, subroutes, keyboard controls,
filters and dialogs. The bar keeps search, theme, help and the host's account menu.
When links no longer fit, the current section opens a keyboard-accessible menu.
With no registration the four primary links stay as they are. Content rules remain at
`/mapping` and in search.

## Register the pages once

The [Inventory and Reports example](../fixtures/admin-pages/) uses a host package
named `example`. Add the two modules to that package's public `exports` map.

```json
{
  "./inventory": "./inventory.mjs",
  "./reports": "./reports.mjs"
}
```

Place [pages.mjs](../fixtures/admin-pages/pages.mjs) alongside the modules. Import
the same declarations in the host's existing `zudo-composer.config.ts` and its
authoring server. Keep the host's current pack, renderer and remaining settings.

```ts
import { defineComposerConfig } from "zudo-composer/config";
import { adminPages } from "./pages.mjs";

export default defineComposerConfig({
  pack: "example/components",
  adminPages,
});
```

Each declaration names an `id`, `label`, `icon`, absolute `prefix`, public `module`
specifier and nonempty `permissions` array. The editor requires every listed grant.
Inventory uses `/inventory` and `/inventory/pencils`. Reports uses `/reports`.
Choose lowercase ids and path segments beginning with a letter and containing only
letters, digits and hyphens. A trailing slash is removed. Duplicate ids, nested or
identical prefixes, encoded paths, dot segments, query strings and fragments are
rejected. The editor, visitor, assets and API paths are reserved.

Use reviewed browser code. A module runs with the editor's privileges. A record must
never provide a module specifier, executable text or markup to evaluate. Build the
editor separately from the public site and protect the editor origin and assets.
The editor plugin generates literal lazy imports and never runs in a static site build.

## Bind a server authority

[service.mjs](../fixtures/admin-pages/service.mjs) is a disposable example. Its
in-memory quantities start over on every server restart. The supplied session
function must authenticate each request and scope access to the current project.
A synthetic session for local tests can return this value.

```js
const testSession = async () => ({
  projectId: "stationery", actorId: "editor", locale: "en",
  grants: ["stock.read", "stock.write", "reports.read"],
});
```

For local development use the programmatic server so the service stays server-side.

```js
import { startComposerDevServer } from "zudo-composer";
import { exampleService } from "./service.mjs";

await startComposerDevServer({ adminPageService: exampleService(testSession) });
```

For a [hosted editor](hosted-authoring.md) supply the same pages to the existing
authoring server. Use the authenticated member's real session in this adapter.
Route requests for the registered prefixes and their descendants to the hosted
editor HTML so reload and copied links open the same section. Route the authoring
base and static files first.

```js
import { createHostedAuthoringServer } from "zudo-composer/hosted-authoring/server";
import { adminPages } from "./pages.mjs";
import { exampleService } from "./service.mjs";

const server = createHostedAuthoringServer({
  ...workspaceOptions,
  adminPages: { pages: adminPages, service: exampleService(readSession) },
});
```

The hosted server checks workspace membership first. The local server enforces its
same-origin development capability. Both call `service.authorize(request, pageId,
operation)` before access and again for every operation. Return null to deny. For a
page opening, operation is null and the result contains only the identity fields
above. For an allowed data operation return those fields and an `execute(input)`
function bound to the authorized project, actor and operation. Check write permission
explicitly, validate input and return only JSON the actor may see. Use a revision
check for concurrent edits. Database handles and credentials stay on the server.
A missing service, changed identity or missing grant denies access. The extension
does not initialize a Composer store or prescribe how a host persists its records.

## Implement a module

Export `mount(root, context)` as in [Inventory](../fixtures/admin-pages/inventory.mjs).
The root is a main element in an open shadow tree. Append styles inside it, using
inherited tokens such as `--color-fg`, `--color-surface` and `--color-border`.
Avoid global stylesheet imports. Use `context.button(parent, label, onClick, variant)`
to mount a Composer button in the section. The default, primary and danger variants
are available.

Read the current `url`, `prefix`, `locale`, `theme`, `projectId`, `actorId` and
`grants` from context. Call `request(operation, input)` for scoped data,
`navigate(href)` for an editor address and `preview(visitorUrl)` to open a saved
page in Compositions. Use `setUnsaved(true)` while input differs from saved data
and clear it after a successful save. Cancelling a move preserves the field and URL.

Each address change remounts the section. Attach listeners using `context.signal`
and return an optional cleanup function, synchronously or through a promise. Leaving
aborts requests and removes the controls and shadow contents. Handle errors from
later event handlers within the module. An import or mount failure leaves the bar
usable for another section.

## Check the example

Run `pnpm exec vitest run fixtures/admin-pages server/__tests__/admin-pages.test.ts
src/app/__tests__/admin-pages.test.ts`. For a real browser, start a fresh disposable
example server for each mode and call `checkAdminPages(page, origin)` from
[browser.mjs](../fixtures/admin-pages/browser.mjs) with a Playwright page.
It exercises reload, history, command search, focus, a cancelled edit, a dialog,
a stale save from a second tab and the compact menu. It writes only to the
example service. Keep this test off any shared data store.

For the installed boundary, copy `installed-contract.ts`, `installed-server.mjs`,
`pages.mjs` and `service.mjs` from the example into a clean, strict consumer of the
exact Git commit. Run the following from that consumer.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --strict --module NodeNext --target es2023 --skipLibCheck --noEmit installed-contract.ts
node installed-server.mjs
```

This checks the config, local server and hosted server declarations through their
package exports. It also checks that the installed hosted page handler can authorize
a request, deny an operation and observe revocation without touching workspace storage.
