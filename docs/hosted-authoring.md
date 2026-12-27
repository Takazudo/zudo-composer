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
