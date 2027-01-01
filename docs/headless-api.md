# Headless Content API and remote MCP

Composer manages data, and a site's templates stay in code. That is the
headless direction. This page records what exists, the target and the
local reference host that proves it. Nothing here is deployed. A real
Cloudflare deployment is owner decision D3 in epic #1139.

## Who uses it

**Pinsel is the only production consumer.** Pinsel uses source authority:
its routes, layouts and components are code, and Composer owns only its
shared Content values. The demo hosts (`packages/demo-*`) are mock, test and
demo hosts. They do not consume this API, and they and the hosted demo editors
keep mock sign-in only: real team sign-in ([hosted teams](./hosted-teams.md))
is wired only in a real consumer such as Pinsel. Composer has only source
authority, so the target covers source-authority hosts.

Pinsel would use three surfaces:

| Who | Surface | What they do |
| --- | --- | --- |
| Pinsel's static build and code templates | Published Content read API | Fetch the activated baseline (models, Entries, the projected routes and approved assets) at build time, pinned by its identity |
| Pinsel's editors | The host's authenticated editing API | Edit, review, Apply agent proposals and publish |
| Agents working on Pinsel | Remote MCP, `read` or `propose` profile | Read Content and propose text changes. They never apply or publish |

## What exists

| Piece | Where | Runs in | Status |
| --- | --- | --- | --- |
| Hosted Content service, conformance runner and Content-AI | `zudo-composer/hosted-content` and its sub-entries ([hosted-content.md](./hosted-content.md)) | Worker or Node | Shipped public entries |
| Article CMS reference host on Node/SQLite and on Worker/local D1 | `fixtures/hosted-content-consumer/article-cms/` | Local workerd via Miniflare | Proven in `pnpm hosted:installed` |
| Local saved-state MCP, `read` and `draft` profiles | `server/mcp/` ([mcp.md](./mcp.md)) | Node stdio only | Shipped (`zudo-composer mcp`). It depends on `node:sqlite`, a private directory and a loopback review origin, so it cannot run in a Worker |
| **Published Content read API and build client** | `zudo-composer/hosted-content` (`createPublishedContentReader`, `respondPublishedContent`, `createPublishedContentClient`), wired in `fixtures/hosted-content-consumer/headless/worker.mjs` | Worker (reader), Node or Worker (client) | Public portable entry |
| **Remote MCP over Streamable HTTP, `read` and `propose` profiles** | `zudo-composer/hosted-content/mcp`, wired in `fixtures/hosted-content-consumer/headless/worker.mjs` | Worker | Public portable entry |

The reference host is a fixture, not tool code. It installs Composer from an
exact package-output SHA and imports only public entries. Composer gains no
runtime dependency and no new export from it.

## The reference Worker host

`fixtures/hosted-content-consumer/headless/worker.mjs` wraps the Article CMS
Worker. The Article CMS is the cheapest conformance subject. It stands in for
Pinsel's Content until Pinsel's models run on Hosted Content. Access runs on
[hosted teams](./hosted-teams.md): the Article site is one project, members
sign in with email codes and connect synthetic registered clients through the
OAuth 2.1 authorization server. Two D1 bindings keep the stores apart: `DB`
for hosted teams and `CONTENT_DB` for Hosted Content, whose storage refuses
foreign tables. It serves:

| Route | Credential | Purpose |
| --- | --- | --- |
| `/api/*` | Editor session (the Article CMS rules, unchanged) | Editing API, Content-AI review and Apply, publication |
| `GET /api/content/v1/site` | Bearer token with `read` for this resource, or an admin-issued read credential; none when `publicRead` | Baseline identity, definition, projected routes and render data |
| `GET /api/content/v1/models` | Read | Published model definitions |
| `GET /api/content/v1/entries?providerId=&modelId=` | Read | Published Entries of one model |
| `GET /api/content/v1/entries/<provider>/<model>/<id>` | Read | One published Entry |
| `GET /api/content/v1/assets` | Read | Managed assets: the approved version of every asset published Content uses, with its uses (none in the Article policy) |
| `POST /mcp` | Bearer token for `/mcp`: `read` tools need `read`, proposal tools `propose` | Remote MCP |
| `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/{mcp,api/content/v1}` | None | Discovery |
| `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, `/account/connections` | Member session (authorize, Connected apps); none (token, revoke) | Authorization server and Connected apps |
| `/auth/*`, `/team/*`, `/ready` | Member session; admin for `/team/*` | Fixture sign-in, invitations, roles and read credentials |

The read API serves only the activated baseline, never working drafts. Each
response carries `siteId`, `baseline`, `integrationFence` and `assetsDigest`,
plus an ETag that changes with every activation and with every change to the
approved asset versions. A human Apply is not visible there until a human
publishes.

Managed assets come from the published Entries' `asset-use` values. The reader
lists only assets that published Content uses, each with its one approved
version, checksum and delivery URL from the host's `policy.assets`. Published
Content that uses an asset with no approved version answers 503
`configuration-required` instead of serving a page with a missing image. The
host's projection receives the same managed list, so templates render the
exact approved URL.

A static build reads through `createPublishedContentClient`. It pins the
baseline and approved-asset identity of its first answer, or the identity
passed as `expect`, and refuses any later answer from another baseline with
`baseline-conflict`. One build never mixes two publications.

```ts
import { createPublishedContentClient } from "zudo-composer/hosted-content";

const content = createPublishedContentClient({
  baseUrl: process.env.CONTENT_API_ORIGIN,
  headers: { authorization: `Bearer ${process.env.CONTENT_READ_TOKEN}` },
  expect: { baseline: { gitSha, contentDigest } }, // optional; otherwise the first answer is pinned
});
const site = await content.site();
const assets = await content.assets();
```

### Remote MCP

The transport is MCP Streamable HTTP (protocol versions `2025-11-25`,
`2025-06-18` and `2025-03-26`) and stateless:

- Each POST carries one JSON-RPC message and is answered as
  `application/json`. Notifications get `202`. Batches are refused.
- No `Mcp-Session-Id` is issued and no server stream is offered. `GET` and
  `DELETE` answer `405`.
- Every request is authenticated again. A missing or invalid credential gets
  `401` with a `Bearer` challenge, so a revoked or expired grant stops at once.
- A request with a foreign `Origin` gets `403`. An unsupported
  `MCP-Protocol-Version` gets `400`. `Accept` must list both
  `application/json` and `text/event-stream`. Bodies over 256 KiB are refused.

The tools follow the local profiles' conventions: the same names where the
meaning matches, the `{ ok, data }` / `{ ok: false, error: { code, recovery } }`
envelope, scope taken only from the grant, and no approval or publication tool.

| Tool | Profile | Result |
| --- | --- | --- |
| `composer_guide` | read | Access, capabilities, working and published identities, review policy `human` |
| `composer_models_list` | read | Models, fields, and which fields a proposal may change |
| `composer_entries_list` | read | Entries of one model, working or published, paged |
| `composer_entry_get` | read | Values and the opaque `expected` precondition |
| `composer_routes_list` | read | The same published projection as the read API |
| `composer_proposal_create` | propose | Records a proposal for proposable fields. It writes no Content and returns a `reviewUrl` |
| `composer_proposal_get` | propose | `open`, `stale`, `expired`, `applied` or `undone` |

A grant may carry `scopes` (for example an OAuth token's): then each tool
needs the scope named by its profile on every list and call, so a `read`-only
grant sees no proposal tool and a `propose`-only grant sees only the proposal
tools. Without `scopes`, `profile` decides as before. The transport's
`challenge` may be a function of the refused request, for an RFC 9728
`resource_metadata` challenge.

A proposal is a Content-AI proposal whose candidate comes from the MCP client
instead of a model. The host still scopes fields, validates the values against
its policy and stores the record create-only. The record is bound to the
grant's actor and the site. A person reviews it through the host's
authenticated editing API under their own session; `reviewUrl` points at the
host's review origin and carries no authority, and another account's proposal
answers as missing. The host renders the exact candidate with the site's
renderer (`GET /api/ai/candidate`). Apply needs the identity of that render, and
Undo stays available. MCP grants cannot use the editing API, and editor
sessions cannot use MCP.

### Which fields an agent may propose

The host has one Content-AI field policy, a list of `{ providerId, modelId,
fieldIds }`
([#1146](https://github.com/Takazudo/zudo-composer/issues/1146)). The
editing API's Content-AI, its Apply and remote MCP all use the same policy. So
anything an agent may propose, a person can review and Apply. The fixture's
policy (`articleContentAiFields` in `article-cms/article-core.mjs`) allows an
Article's title, summary and body. It leaves out the author byline.

- A grant may carry its own `fields` list in the same shape. It narrows the
  policy for each model and can never add a field.
- `composer_guide` reports the grant's policy under
  `limits.proposableFields`, and `composer_models_list` marks each proposable
  field. Proposal values are keyed by field key.
- Only text fields (`text`, `long-text`, `markdown`) are proposable. References,
  reference lists and asset uses are not proposable, because their values are
  structured choices, not free text.

## What the host owns

- **Authentication.** The host wires `zudo-composer/hosted-teams/oauth`:
  `resolveBearer` in the MCP transport's `authenticate` and `withBearer` on
  the read API, both rechecking token, grant, client, scope and membership on
  every call. Each 401 carries an RFC 9728 `resource_metadata` challenge.
  The fixture's Article editing API keeps its local-fixture session, so its trusted
  `HEADLESS_HOST.members` maps a member's address to the Article account their
  proposals are reviewed under, and `clientFields` lets the host narrow a
  client's field policy. A real host signs its editors in through hosted teams
  too and uses the member's user id everywhere.
- **Persistence.** D1 holds Content, history, publications and proposals,
  through Composer's public D1 adapters (`zudo-composer/hosted-content/d1`).
  The host owns the real database binding, its initial seed or migration,
  and backups.
- **Providers.** The renderer, Git integration, the build and delivery belong
  to the host. Composer never provisions or calls them.
- **Policy.** Which models and fields are visible and proposable, and which
  narrower field lists its grants carry. MCP never applies or publishes.

## Cloudflare configuration

`headless/cloudflare.config.ts` is the Worker's configuration for the pinned
`cf`. It sets the name, the compatibility date, the bundled entrypoint and two
D1 bindings, `DB` (hosted teams) and `CONTENT_DB` (Hosted Content).
`headless/package.mjs` bundles the Worker and writes it as Build Output
(`headless/.cloudflare/output/v1/`). It parses the config with
`@cloudflare/config` and writes the tree with
`@cloudflare/build-output-utils`. cf cannot build this Worker itself, because
cf hands builds to Vite or Wrangler.

One tree feeds two consumers:

- `cf deploy --prebuilt --dry-run` validates the tree and lists its bindings.
  It sends no API request and needs no credentials.
- The local launcher (`headless/host.mjs`) runs the same bundle on workerd
  with the configured name, compatibility date and D1 database.

The trusted `ARTICLE_HOST` / `HEADLESS_HOST` JSON bindings and the
hosted-teams `MAIL`, `AUTH_ORIGIN`, `AUTH_SECRET`, `BOOTSTRAP_EMAIL` and
`APP_CLIENTS` bindings are deliberately not in the config. A Worker built from the config alone answers `503
configuration-required` on every route, and the proof checks that. The
launcher adds the local-fixture values at start. A real host would declare its
own trusted settings and secrets.

## Local verification

These run inside the independently installed consumer in `pnpm
hosted:installed` and in the `hosted-content-consumer` CI job:

```sh
node headless/proof.mjs <dir>                    # Build Output + cf dry run, read API, MCP, full journey
```

`pnpm no-deploy:check` traces these proofs from the fixture source
([#1155](https://github.com/Takazudo/zudo-composer/issues/1155)). It accepts
the proof's cf call only as the literal `cf deploy --prebuilt --dry-run`, and
refuses any other cf call there.

The journey is: bootstrap and invitation, OAuth connections (a read-only
consent subset, then read and propose), an admin-issued read credential, read,
propose, refused cases, candidate render and Apply through the editing API,
`applied` seen over MCP, an unchanged published API, publish through the
editing API, and then the new baseline
and ETag from the read API. It ends with refresh rotation, replay within the
grace window, reuse revocation, Connected apps revocation, member revocation
and read-credential revocation.

## Not done yet

- **Pinsel's own Content on Hosted Content.** Pinsel's models, assets and
  validation module run in its native workspace today. The read API and build
  client are ready for it; serving Pinsel's models from a hosted site is
  tracked in [#1147](https://github.com/Takazudo/zudo-composer/issues/1147).
- **Real deployment** (D3) and conformance against a third-party MCP client.
  The proofs use a minimal JSON-RPC and OAuth client over `fetch`.

### Separate hosted authoring resource

The existing `/mcp` profile retains its read and proposal contract. A host that
needs the editor's saved state can opt into the separate
[hosted authoring profile](hosted-authoring.md#opt-in-mcp-authoring) under
development. Its audience, registrations, permissions and operation ledger are
independent. Authoring requests cannot select their own storage, identity or
project. The browser review route accepts only the current human session and
does not accept an app bearer.
