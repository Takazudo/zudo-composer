# Hosted authoring

Hosted authoring runs the Composer app on a hosted CMS, with its workspace stored in
D1 instead of project files. Pinsel is its one production host (`pinsel-cms`).
Demo hosts keep a visitor's edits in the visitor's browser.

Two public entries:

- `zudo-composer/hosted-authoring/server` is portable Worker code. It serves the
  workspace records, per-domain compare-and-swap, the app's own domain providers,
  uploads, preview and the reviewed publish.
- `zudo-composer/hosted-authoring` is browser code. It exports
  `createRemoteRecordTransactions`, the `RecordTransactionStorage` each of the
  app's domain stores runs on in hosted mode.

## Server

```ts
import { createHostedAuthoringServer, createHostedSitePages, contentRecordsFromHostedProvider, hostedProviderFromContentRecords } from "zudo-composer/hosted-authoring/server";

const authoring = createHostedAuthoringServer({
  db: env.AUTHORING_DB,          // its own D1 database, never the teams or Content database
  bucket: env.ASSETS,            // R2 bucket for upload bytes
  basePath: "/projects/pinsel/api/authoring",
  seed: async () => ({ content: await contentRecordsFromHostedProvider(published) }),
  authorize: async (request, action) => /* member check; return { actorId } or a 401/403 Response */,
  pages: createHostedSitePages({ project, manifest, renderer, overlay: true, identity: { workspaceId, packId, packVersion, rendererId, rendererVersion, rendererDigest } }),
  providers: { workspaceId: "pinsel-hosted", readPublished: async () => /* { release, entries } of the Content store, or null */ },
  publish: { storage: () => openHostedStore(), digest, createId, now, source: async read => ({ ...,
    providers: [await hostedProviderFromContentRecords(await read("content"), providerId)] }) },
});
const response = await authoring.handle(request) // null for paths outside basePath
  ?? await authoring.serveAsset(request);         // GET /uploaded-assets/… for members; null otherwise
```

The host owns sign-in, membership and roles (`authorize` gets `read`, `write` or
`publish`), the page renderer and the hosted Content store. The server owns the rest.

| Route (under `basePath`) | Action | Answer |
| --- | --- | --- |
| `GET domains/<domain>` | read | `{ schemaVersion, generation, mutationToken, records: [{ id, json }] }` |
| `GET domains/<domain>/head` | read | `{ generation, mutationToken }` |
| `POST domains/<domain>/commit` | write | `{ expectedMutationToken, upserts: [{ id, json }], deletes: [id] }` → the new head, or 409 |
| `POST providers/<domain>` | read or write, per operation | the app's file-provider protocol (below) |
| `POST pages` | read | `{ pathname, entries, without }` → `{ html }` (null when the site has no such page) |
| `GET published-content` | read | `{ release, content: [{ id, entries }] }` from `providers.readPublished`, or `{ content: null }`; with `?known=<release>` only `{ release }` while that is still the published one |
| `GET publish/access` | read | `{ canPublish }`: whether the host's `publish` check passes for this member |
| `POST publish/plan` | read | the `planComposerPublish` plan |
| `POST publish/apply` | publish | `{ digest }` → the `applyComposerPublish` result |
| `POST providers/assets` | read or write, per operation | the app's asset protocol (see Uploads) |

JSON writes must be sent as `application/json`, and uploads carry the asset
operation header. A cross-site form can send neither, so these are the CSRF check
for cookie sessions.

### Storage

Three tables in a database of its own: `authoring_head (domain, generation, token)`,
`authoring_record (domain, id, json, digest)` (one row per record, each under
1.9 MB) and the always-empty `authoring_guard`. The default domains are
`content`, `mapping`, `sitemap` and `assets`. A commit is one D1 batch. The batch
moves the head from exactly the expected token, and a guard insert aborts it
otherwise, so a refused commit writes nothing.

The first request on an empty database creates the tables and writes `seed()` in
the same batch. A database that already holds the tables is never reseeded; a
database holding any other table is refused, and nothing in it is changed.

### Uploads

With `bucket`, `POST providers/assets` speaks the dev server's asset protocol
(`x-zudo-composer-asset-operation` and its sibling headers; `{ ok, result }` or
`{ ok: false, error }`), so the app's own `fileProviderAssetProvider` runs the
Assets screen unchanged. The catalog follows the local files store's rules
(folders, versions, metadata revisions, trash and restore, exact-version pins)
and is one record (`catalog`) of the `assets` domain, so every change is one
compare-and-swap. Deleting is trashing, and `clear` is refused: there is no
permanent purge.

Bytes are sniffed (images, PDF, ZIP and plain-text kinds up to 25 MiB) and stored
once in R2 under `assets/<sha256>`, before the catalog names them.
`serveAsset(request)` answers `GET /uploaded-assets/sha256-<hex>.<ext>` with the
bytes of a version the catalog keeps, and `GET /uploaded-assets/asset-<id>[/sha256-<hex>]`
(an Entry's reference) with a 307 to that version, both after the host's `read`
check. Mount it at the origin root, where the editor and the preview address
uploads, as in local dev. Bytes are served `private` (members only) with
`Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`; only
images are shown inline.

Without `bucket`, `providers/assets` answers a plain 404 and the editor has no
Assets library.

## The app's providers

With `providers`, the app's own Content, Mapping and Sitemap browser providers
(`FileProviderContentStore` and its siblings) work against the hosted workspace
unchanged. `POST providers/content`, `providers/mapping` and
`providers/sitemapper` take the same headers, operations and `{ ok }` envelopes as
the dev server's `/__zudo_composer_<domain>_provider` endpoints. The server builds
the domain's own transactional store over the workspace records for each request,
so validation, history and conflict rules are the local ones.

- The `x-zudo-composer-workspace` header must name `providers.workspaceId`; the
  app opens exactly one workspace here. The capability header is ignored: the
  host's session and the JSON content type stand in for it.
- Only Entries are written: `transact`, `put-entry`, `delete-entry`,
  `editorial-save`, `editorial-restore`, `editorial-unpublish`,
  `editorial-republish`, `editorial-trash` and `editorial-trash-restore` are
  `write` actions. Every other served operation is a `read`. Models, Mapping and
  Sitemap belong to the site's code, so their writes, seeding and start-fresh are
  refused with `403 blocked`, as is Content-AI.
- "Save draft" (`editorial-save`) appends one revision and records the signed-in
  member as its actor, with source `hosted-authoring`. A save on a stale view of
  the same Entry gets `revision-conflict`.
- `providers.validateContentField` is the function the host's `contentValidation`
  module exports ([value policy](structural-authoring.md#host-content-value-policy)).
  Every write is checked with it as in local authoring, and the editor asks it
  while a member types (`editorial-check`, a `read`). Without it, any value that
  fits its field is saved, and only the publish can refuse it.
- `readPublished` feeds the editor's published comparison and publication status. It
  answers with every Entry the Content store holds, those taken offline as drafts:
  an Entry that is missing there counts as new and goes out with the next publish.
- Unpublish, Publish again, Move to trash, the trash list and Restore follow the
  local source host's rules (`src/site-project/source-entries.ts`): only a
  published Entry is unpublished, only a draft is published again or trashed, a
  stale view gets `revision-conflict`, and a restore keeps within
  `providers.createLimits`. Unpublish and Move to trash are refused while anything
  names the Entry. Give `providers.sourceProject()` the site's code-owned project
  (pages, Mapping, Sitemap) so those count too; without it only references
  between Entries are checked. Publishing then carries the unpublish or removal to
  the hosted store.

## The preview

The editor's preview is the site's own pages. `POST pages` is the hosted form of
the local editor's `page-document` read: `createHostedSitePages` takes the
project the editor was built with, replaces its Content with the workspace's
saved Entries, lays the member's unsaved Entries over them, compiles it and draws
the route with the host document's `renderDocument`. With `overlay: false` (a
renderer without `capabilities.preview: "overlay"`), unsaved Entries are refused
with `422 unsupported-capability`, as locally. Managed assets are not pinned: a
hosted workspace has no file library yet.

The page references the site's own stylesheets, scripts, fonts and images by
their site paths, so the host serves those files too, and its Content Security
Policy lets them into the editor's preview frame.

## The hosted editor

`zudo-composer build-hosted-editor --root <host> --authoring /projects/<id>/api/authoring --workspace <id>`
builds the rebuilt Composer app for a hosted CMS into `<host>/dist-hosted-editor`
from the installed package (`server/hosted-editor/`, entry
`src/hosted-authoring/app/main.tsx`). It uses the host's pack, styles, host
document and `site-project.json` (or `--project <file>`), like a demo editor
build. The app serves from the origin root (`/`, `/content`, `/composer`, ...),
so the host serves the build at `/` and answers unknown paths with its
`index.html`.

- Content goes through `createHostedWorkspaceProviders`: the app's own
  `FileProviderContentStore`, pointed at `providers/content` with the server's
  workspace id. The server seeded that workspace, so the app's creation seed is
  not applied.
- Compositions, Mapping and Sitemap open in the tab from the bundled project, as
  in the hosted demo. They are the site's code and are not saved anywhere.
- The editor looks for what other members saved or published on focus and every
  30 seconds. `readPublished` therefore names each published state by a `release`
  of its own.
- A host with a host document gets its preview from `POST pages`, and the
  published comparison reads `GET published-content`.
- Publish is the Drafts dialog's: it asks `GET publish/access` once whether this
  member may apply, and a server without `publish` (404) gets no Publish. While an
  Entry that would go out lacks required values, the dialog lists those Entries
  instead of the plan. To refuse content for a reason of its own, the host throws
  `HostedContentError("invalid-value", message)` from `publish.validate`; once no
  Entry is unfinished, the dialog lists the lines of `message`, one reason each.
- Assets lists the uploads from `providers/assets` and, read-only beside them,
  the site's own public files. `build-hosted-editor` lists those files into the
  build (`--site-files`, default `hostDocument.publicDir`); the host serves them
  at their URLs.
- The account menu shows the host's links given at build with `--account-link`,
  such as `Team=/team` and `"Sign out=post:/signout"` (a `post:` link is sent as
  a form, so its page must not be served with `Referrer-Policy: no-referrer`).

## Saving: conflicts only on the same record

`createRemoteRecordTransactions({ base, domain })` gives each snapshot an opaque
mutation token. Keep it with the draft and pass it back to the same adapter as
`expectedMutationToken`. It carries the server head and one digest per record,
authenticated by that adapter, so unrelated reads never expire a draft. The
adapter caches only one head for polling. After reopening the adapter, re-read
and reconcile the draft before retrying. A malformed or foreign token conflicts.

On commit the adapter reads the domain afresh and runs the store's
plan on that fresh read, so a save never undoes someone else's saved change. It
refuses only when a record the plan changes was itself changed since the
caller's read. Domain bookkeeping (`meta`) is rewritten from the fresh read and
never counts. When another write lands between the fresh read and the commit,
the commit is retried (three times by default).

The Content store applies the same rule to Entry edits. `editEntry` refuses only
when that Entry's `generation` is newer than the caller's token, so a save never
conflicts because another Entry changed.

## Following the code

A workspace is seeded once. With `structure()`, the server brings the code's
Content structure into an existing workspace once per server instance, after the
seed: changed models are rewritten (keeping their creation time), fields the code
dropped are removed with their values, and Entries the project names that the
workspace lacks are added (published ones are marked published). Values and
drafts stay; models and Entries the code no longer names are left alone. A
model's kind change, or a field kind change while Entries hold values for it,
answers 503 (`incompatible`) with the content type named. Give it in the
workspace's naming (`WORKSPACE_CONTENT_PROVIDER_ID` in references).

## Publish

`publish/plan` and `publish/apply` run the reviewed publish
([hosted-content.md](hosted-content.md)) from the workspace's current Content
into the hosted store. `hostedProviderFromContentRecords` and
`contentRecordsFromHostedProvider` convert through the Content store itself, and
rename the workspace's provider id to the hosted one in references and back. A
workspace seeded from published Content therefore plans no Entry change.

The editor creates Entries as drafts. A draft Entry the hosted store has never
held is published as published, and after the apply the workspace record is
marked published too (`reconcilePublication`), so the next plan finds nothing
left. An Entry the
store holds that is a draft in the workspace was unpublished on purpose and is
published as a draft.

## Proof

`fixtures/hosted-content-consumer/authoring-proof.mjs` runs the installed entry
on local workerd through Miniflare. It uses the workspace D1, an R2 bucket and a
second D1 database holding a hosted store, and saves a draft through the
Content provider route. `scripts/verify-hosted-consumer.mjs`
runs it in both the install lane and the frozen reinstall lane.

## Opt-in MCP authoring

This profile is under development. It uses the editor's saved Content domain.
The seven-tool hosted Content endpoint at `/mcp` and the local stdio server keep
their existing permissions and storage. A host enables a separate resource,
usually `/mcp/authoring`. Do not route it through the editor's initialization
handler. A read against an empty or incompatible workspace returns
`configuration_required`. The existing operator initializes the editor workspace.

### Choose an authority

Pin the project, environment, issuer, audience and workspace in host configuration.
Register a separate public client as described in [Hosted teams](hosted-teams.md#authoring-apps).
Use the portable server entry for the following adapters.

- Give `existingAuthoringWorkspace` the editor's own `createD1HostedAuthoringStore`
  and workspace ID. Give `published` the activated projection in workspace provider
  naming, a stable release ID and only the integration evidence the host has.
  A provider or release change must change the capture identity.
- Run `AUTHORING_LEDGER_SCHEMA` once as an explicit operator action in a **separate,
  private D1 database**. Give that binding to `createD1AuthoringLedger`. Opening a
  ledger runs no DDL. The authoring database still has exactly its original three
  tables. A private receipt under the reserved `_mcp` record domain commits with
  the saved changes. There is no public record route for this domain.
- Implement the policy using the editor's current model, entry, field, route,
  folder and exact asset-version allowlists. Change its revision whenever a rule
  changes. Supply the same field validator and creation limits as the editor.
  Parent ownership, collection placement and capacity must be verified against
  the full candidate. Supply complete usage evidence for consequential actions.
  Hidden dependencies and unknown coverage block reviewable changes.
- Serve `createHostedAuthoringMcpHandler` only at the exact resource. Its
  `resolve` callback should call `resolveBearer` from
  `zudo-composer/hosted-teams/oauth` on each invocation with the fixed project,
  resource path and `scope: "mcp:read"`. Forward a refusal response. For a
  successful app principal pass only its user ID, client ID, grant ID, role,
  effective scopes and verified target. Exclude emails, token values and cookies.
  The session checks every required scope again. A scope array in
  `resolveBearer` alone would accept any one matching scope.
- Mount `createHostedAuthoringReviewHandler` before the Teams console fallback.
  Pass the production console and the same authority, workspace, ledger, policy
  and publication settings. Resolve the originating principal and live grant
  independently in `current`. Check every affected record and destination against
  the signed-in reviewer in `permits`. Reviewed plans require `reviewerAllowed` on the MCP side to
  recheck membership and any owner-only policy at claim and commit. The review
  origin must equal the issuer. An app token cannot submit a decision.

### Follow an operation

1. Ask `composer_guide` for available tools and a source token. Read an explicitly
   selected `saved` or `published` perspective. Keep the token and the entry generation.
   A stale source requires a new read. History supports list, read and diff.
   A preview returns expiring diagnostic codes. The host keeps rendered HTML private.
2. Send an explicit selection to `composer_content_plan`. A selection contains
   operations, the final fingerprint of a staged batch or a private proposal ID
   and digest. A proposal is available only to its original actor and grant. It
   always needs review. A single permitted create or field edit can be ready
   immediately. Saving a draft never publishes it. Restore a revision through a
   new plan to undo a change. Hard deletion is unavailable.
3. Each HTTP message is limited to 256 KiB. For a larger selection, use
   `composer_bulk_stage` in order from index zero with one UUID and the same
   source and part count. Each part accepts up to 25 operations. The whole group
   accepts up to 250 distinct entry targets and 1,500,000 bytes of input. A host
   may lower either limit. A private plan must fit a 1,890,000-byte plan budget,
   with each diff row below 90,000 bytes. Oversized groups require a new selection.
   Parts are private pending input. One accepted group uses one guarded commit.
4. For a pending plan, open the link from `composer_review_request` in a signed-in
   browser. The route is `/projects/:project/mcp/reviews/:operation`. GET displays
   the immutable changes in pages of 25. A same-origin, CSRF-protected POST
   records a decision. The review expires after fifteen minutes. Changing the
   actor, grant, authority, policy, source, candidate or destination invalidates it.
5. Apply the exact operation ID and digest with a stable idempotency key. The
   private ledger reserves the key as it consumes approval. Use
   `composer_operation_get` for status and paged diffs. After an interrupted
   response use the same ID, digest and key. Never create a replacement request
   for an uncertain operation.

### Publication and optional capabilities

An administrator separately reviews `composer_publish_plan` for the **whole**
configured CMS destination, including unrelated drafts, new entries, removals
and any superseded store drafts. Supply the editor's publisher source, validator,
supersession policy and an idempotent audit callback keyed by publisher digest.
The CMS receipt is the authority for `composer_publish_apply`. The CMS write
and the workspace lifecycle update are separate transactions. Recovery checks
the receipt, original actor, integration fence and promoted entry preconditions.
A concurrent save stays intact. An ambiguous outcome is `unknown`. Confirmed CMS
publication with unfinished bookkeeping is `reconciliation-needed`. Check the
original receipt and reconcile before initiating another publication.

`composer_workspace_status` distinguishes CMS-only publication from pending,
verified-build, deployed, failed and unknown integration evidence. A CMS receipt
alone establishes no build or deployment. An optional administrator audit feed
accepts only project-scoped operation summaries. Pass the D1 ledger as the optional `audit` adapter to list its claimed operations. Keep the private candidate
store out of audit responses and logs. Expire abandoned pending records and
uploads, and retain claimed keys and receipts through the host's recovery window.

Asset staging requires a private, create-only, expiring vault and a decoder that
validates the entire image within the supplied pixel budget. The inline limit is
147,456 decoded bytes or the smaller host maximum. A stage ID is private pending
input. The host must admit a managed version before a content plan may link it.
Asset promotion, replacement and trash are unavailable. No tool fetches an
arbitrary URL, runs an extension, changes templates, or administers a team.
