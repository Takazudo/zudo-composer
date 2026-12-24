# Hosted Content adapters

The hosted API provides restricted Content editing over one shared durable draft.
It leaves the installed local Composer application and its filesystem providers
intact. The host owns authentication, storage, policy, renderer, Git integration,
builds and deployment. Composer does not provision or call production providers.

The restricted editor derives permitted controls from the host's Content models
and policy. Its portable service, transactional storage and host-renderer boundary
are separate from the browser presentation.

## Supported imports

```ts
import { createHostedContentService, createHostedSiteProjector } from "zudo-composer/hosted-content";
import { mountHostedContentEditor, hostedEditorLabelsJa } from "zudo-composer/hosted-content/editor";
import "zudo-composer/hosted-content/editor.css";
import { createHostedPreviewHost } from "zudo-composer/hosted-content/preview";
import { runHostedContentConformance } from "zudo-composer/hosted-content/testing";
import { createContentAiProvider } from "zudo-composer/hosted-content/node";
```

| Entry | Runs in | Contents |
| --- | --- | --- |
| `zudo-composer/hosted-content` | Worker or Node (portable, no UI runtime) | `createHostedContentService`, `HostedContentError`, the command/state/storage types, `canonicalSerialize`, the reviewed publish from a local workspace (`planComposerPublish`, `applyComposerPublish`; see [Reviewed publish from a local workspace](#reviewed-publish-from-a-local-workspace)) and its HTTP endpoint (`createComposerPublishEndpoint`; see [Remote publish](./hosted-teams.md#remote-publish)), the preview wire schemas and message builders, the route projection (`projectHostedSite`, `createHostedSiteProjector`), and the published read API (`createPublishedContentReader`, `respondPublishedContent`, `createPublishedContentClient`, `managedAssets`; see [headless-api.md](./headless-api.md)) |
| `zudo-composer/hosted-content/editor` | Browser (`@takazudo/zfb` zudo-react peer, CodeMirror) | `mountHostedContentEditor`, `HostedContentSession`, `hostedEditorLabels`, `hostedEditorLabelsJa`, `hostedErrorMessages`, `hostedErrorMessagesJa`, and the parent-side preview controller, host receiver and fullscreen helper |
| `zudo-composer/hosted-content/editor.css` | Browser | Explicit stylesheet; the editor never injects CSS itself |
| `zudo-composer/hosted-content/preview` | Browser, framework-free | `createHostedPreviewController` (parent), `createHostedPreviewHost` (visitor frame), `createHostedPreviewFullscreen`; no zudo-react, CodeMirror or CSS |
| `zudo-composer/hosted-content/testing` | Node test runner | `runHostedContentConformance`, `createMemoryHostedConformanceFactory`, `createMemoryHostedStorage`, the conformance seed and policy builders |
| `zudo-composer/hosted-content/d1` | Portable (Worker, or Node through a D1 binding proxy) | `createD1HostedStorage`, `openExistingD1HostedStorage`, `createD1ProposalStore`, `initializeD1Database`, `classifyD1Database`, `dumpD1Database`, `snapshotD1Database`, `HostedD1Error`, `D1_LIMITS`, `D1_TABLE_DEFINITIONS`: Cloudflare D1 adapters for `HostedStorage` and the Content-AI proposal store; see [D1 adapter obligations](#d1-adapter-obligations) |
| `zudo-composer/hosted-content/mcp` | Portable (Worker or Node) | `createMcpDispatcher`, `createStreamableHttpMcpHandler`, `createHostedMcpSession`, `HOSTED_MCP_TOOLS`, `narrowFieldPolicy`, `mcpToolFailure`: the MCP core; see [Remote MCP](#remote-mcp) |
| `zudo-composer/hosted-content/node` | Node only | `createContentAiProvider`: the explicit Content-AI provider (`fake`, `claude-cli`, `codex-cli`) a host runs in its own Node process; see [Content-AI for an independent host](#content-ai-for-an-independent-host) |

The portable entry also carries the Content-AI pieces a host needs:
`createHostedContentEditorial`, `createContentAiService`,
`runContentAiOperation`, `contentAiCandidateDigest`, `EditorialError`,
`createMemoryContentAiProposalStore`, `createFakeContentAiProposer` and their
types. The editor entry adds the browser client `createRemoteContentAi`.

Every entry ships `.d.mts` declarations. They use DOM types only, with no Node
ambient types; the `node` entry runs only in Node but its declarations do not
require Node types either. `zudo-composer/site-build` remains the Node compilation boundary;
`zudo-composer/site-project` remains types only. No provider credentials,
filesystem implementation or full application controller enters the new entries.
The portable entry compiles the pure Site Project compiler into its projection
helper, but it compiles no source and reads no files.

Use a reachable full Composer package-root Git SHA and install the independent
contract peer separately. The reproducibility fixture uses Node 26.15.0, pnpm 12.29.0,
contract root SHA `c0b452da075b66757c60bd0d721a47062d4354d0` (package 1.0.0,
protocol 2) and `@takazudo/zfb` 10.1.0. ZFB/zudo-sg belong to the host's own independently
locked projects, never the tool's runtime dependency list. Keep the generated
consumer manifests and locks; a workspace link or copied private source is not
an installed-consumer proof.

## Trust and configuration

Construct a service with a fixed site, exact definition identity, trusted policy,
storage, authorization callback, cryptographic digest, ID factory and clock.
Supply a pure `project(providers, approvedAssets)` function and a whole-candidate
`validateSubmission(snapshot)` callback. Either write the projection yourself or
build it with `createHostedSiteProjector(plan)`. The plan holds the fixed
`SiteProject` (templates, outlets, mappings, sitemap, attachments), the
component-pack manifest and, when Content uses managed Assets, the exact Assets
lock captured with the static build. The projector runs the same pure compiler
as `compileStaticSite` over the snapshot's Entries under release policy, and
returns the neutral routes (compiled routes without generated JSX modules) as
render data. `projectHostedSite(plan, providers)` returns `{ status: "ready",
projectId, navigation, routes }` or, for a type-valid incomplete draft that does
not compile, `{ status: "blocked", diagnostics }` as data, never an exception.
Use the same projection and host component in static compilation, styleguide
stories and the isolated preview. Do not compile source in a Worker request.

The definition identity must bind the project/schema/pack/contract versions,
protected structure, asset catalog and policy revision. A baseline binds an exact
canonical Git SHA and integrated content digest. The draft revision is an opaque
string issued by `createId()` for every change; compare it only for equality, never
arithmetically. The storage head `version` is a second opaque token compared by
each commit. These are separate identities; neither a browser edit counter nor a
matching text digest replaces CAS.

Public snapshot responses contain the policy-visible record slice and the trusted
host's approved render projection. The complete delivery candidate stays in the
storage adapter for privileged submission/integration. Its digest identifies that
complete immutable stored candidate; it is not a hash of the filtered browser DTO.

Authenticate every request before calling the service. `authorize` must verify
the current actor's access to the fixed site, including receipt and status reads.
Enforce the host's JWT/session expiry and HTTP same-origin/CSRF rules outside this
library. Do not accept a caller's actor, site, policy, model definition, Git
destination, filesystem path, renderer or capability flags as authorization.
For project teams and sign-in, `projectMemberAuthorizer` from
`zudo-composer/hosted-teams` is such an `authorize` callback; see
[hosted teams](./hosted-teams.md).
Privileged status and integration methods belong only on the trusted provider
boundary; never expose them as browser mutation endpoints.

For example, the trusted Worker/Node host constructs the service once per fixed
site using its own adapter and canonical configuration:

```ts
import { createHostedContentService } from "zudo-composer/hosted-content";

const service = createHostedContentService({
  siteId: trustedSite.id,
  definition: trustedSite.definitionDigest,
  policy: trustedSite.policy,
  storage: siteStorage, // the host's transactional adapter, not browser storage
  authorize: actor => requireCurrentSiteAccess(actor, trustedSite.id),
  digest: async text => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  },
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
  project: projectApprovedHostSite,
  validateSubmission: validateWholeApprovedSite,
});
// These names are host-owned bindings, not values accepted in request JSON.
// Resolve actor from the authenticated session for every request.
const result = await service.execute(authenticatedActor, parsedCommand);
```

Translate `HostedContentError.code` and optional diagnostics across HTTP without
changing their meaning. Treat a transport timeout as an uncertain outcome, not a
definite rejection. The browser transport implements `readState`, `execute`,
`readReceipt` and `getPublication`; map authentication expiry through the editor's
`isAuthenticationExpired` / `onAuthenticationExpired` callbacks. No server actor
or privileged publication callback is supplied by the browser.

## Finite operations and permissions

The service accepts these commands, each carrying an `operationKey` and the
`expected` identities (`draftRevision`, `baseline`, `definition`):

| Command | Effect |
| --- | --- |
| `set-fields` | Replace `values` and remove `clear` field IDs of one permitted Entry |
| `create-entry` | Create an Entry in a declared collection (server-issued ID, optional `before`) |
| `add-entry` | Add an existing permitted Entry to a declared collection |
| `reorder` | Replace the exact membership order of a declared collection |
| `restore-revision` | Write an earlier revision's values as a new working revision |
| `unpublish-entry` | Withdraw an Entry from the delivered site at the next publication |
| `remove-entry` | Drop an Entry from the canonical content at the next publication |
| `publish-entry` | Cancel a pending unpublish or removal, or republish an unpublished Entry |
| `capture-snapshot` | Capture the current saved draft as an immutable snapshot |
| `begin-publication` | Accept a captured snapshot for submission (one active per site) |

Anything else, including extra keys, is `invalid-request`. There is no upload,
schema edit, raw source or JSON Patch operation.

### Unpublish and remove

`unpublish-entry` and `remove-entry` need `unpublish: true` or `remove: true` on
the Entry's model permission. They record a pending lifecycle change in the
working state (`state.lifecycleChanges`, and `lifecycleChange` on the Entry's
working view). Nothing is deleted before publication:

- The next snapshot delivers an unpublished Entry with lifecycle `draft` and
  leaves a removed one out.
- After integration, a removed Entry also leaves the working draft. An
  unpublished Entry stays in the canonical content as `draft` until a person
  republishes it with `publish-entry`.
- `project` receives only published Entries.

Both commands are refused, and nothing changes, while anything uses the Entry:

- another Entry references it (unless that Entry is withdrawn too);
- the Content graph is incomplete;
- the host's `entryUsage(entry, providers)` reports a route, a binding or other use;
- `entryUsage` reports `partial` or `unknown` coverage, or the host provides no
  `entryUsage` at all. Unknown usage is never read as unused.

The owner of an owner-list collection cannot be withdrawn. Adopting a canonical
baseline discards pending lifecycle changes.

Policy and UI permissions are separate. The `HostedPolicy` (models with
`entryIds` and a field-permission tree, collections, and the pinned asset
catalog) is enforced by the service on every command. The editor derives its
controls from the same policy, but hiding a control is only a convenience;
rejecting a forbidden change is the service's job. The service throws
`HostedContentError` with one of: `invalid-request`, `invalid-value`, `forbidden`,
`not-found`, `revision-conflict`, `baseline-conflict`, `definition-conflict`,
`operation-key-reuse`, `publication-busy`, `incomplete`, `configuration-required`
or `unavailable` (storage kept refusing the commit; nothing was written and the
exact request may be retried). Conflicts carry no current identities; call
`readState` afterwards.

Permissions use provider/model/Entry/field identities. Object children,
replacement, clearing, list actions and asset selection/descriptions are explicit
permissions. A title edit does not derive a slug. A collection is ordered in one
of two ways, and neither writes Mapping or Sitemap:

- **Owner list** (default): the owner Entry's declared ordered reference list.
- **Number field** (`ordering: { kind: "field", orderFieldId, parentFieldId? }`):
  every target Entry, ordered by a required number field, ties by record ID.
  With `parentFieldId`, membership is limited to target Entries whose reference
  field points at the owner, for example the FAQ items of one FAQ group. Create
  and reorder renumber the members 1..n. Only those operations write the order
  and parent fields, and adding an existing Entry is refused. `owner` names the
  Entry whose editor shows the collection.

Creation assigns server IDs/metadata and commits the Entry and membership together.
A pure reorder preserves the exact allowed set once. Removal and unpublish take
effect only through publication, behind the usage guard. Model/schema editing,
upload, raw source and arbitrary JSON Patch are absent.

Approved assets pin version and checksum in snapshots. Selection and per-use
alt/caption/label edits are separately permitted. The host may narrow Markdown
policy through `validateMarkdown`; source is never evaluated as MDX/JSX. Rejected
text is reported rather than silently rewritten.

The built-in check parses the value as CommonMark and rejects raw HTML/JSX nodes,
images, link destinations other than `http(s):`, `mailto:`, `tel:`, a
site-relative path or a fragment, and top-level MDX `import`/`export` statements. Ordinary prose such as
"Our metadata: refreshed weekly", "Big data: trends" or "Use {name} here" is
accepted; braces are literal because hosts must render the value as Markdown
text, not MDX.

## Restricted editor setup

Mount into a host-owned element with the browser `transport`, presentation `policy`,
an initial permitted `{ entry, fieldId }` selection, a host-owned `routeId` and the
preview controller. Import the explicit editor CSS alongside the editor entry.
The default `presentation: "record"` shows the permitted fields for the selected
record; `presentation: "field"` keeps the one-field checkpoint surface. Optional
`labels` replace visible labels without changing schema or permissions.
English is the default. `hostedEditorLabelsJa` is a complete Japanese label set
(pass it as `labels`), and `hostedErrorMessages` / `hostedErrorMessagesJa` are
routine messages per service and preview error code (pass either as
`errorMessages`). `formatError` overrides both for host-specific mapping and
receives typed diagnostics and transport failures. Pass `submission: false` when
the host offers no submission: Submit and the preview-before-submitting prompt
are not shown, and `handle.submit()` rejects.

An empty required field, or an asset use without its accessible text, may still
be saved as a draft. The editor marks such a text or Markdown control with
`aria-invalid` and a visible message named by `aria-describedby`; a host field
renderer receives the same facts as `invalid` and `describedBy`. When a preview
fails, `state.previewFailure` holds the error and the captured snapshot's
completeness diagnostics until the next edit or preview; the editor shows the
localized reason, the diagnostics by field label and the technical code and
message as detail.

The save state is one of `loading`, `clean`, `dirty`, `saving`, `saved`,
`recovering`, `conflict`, `blocked` or `failed`. `conflict` means the draft,
baseline or definition identity moved and the retained values await review;
`blocked` means the service answered `configuration-required` (the stored
definition differs from the running one), which keeps the values and waits for
the host to adopt the new canonical definition. Any other rejection is `failed`.
Draft, preview and submission are separate facts: the draft is saved or unsaved,
a preview approval is bound to one exact saved snapshot, and a submission is a
separate publication status.

Controls reuse the local tool's scalar form controls and CodeMirror Markdown
source editor; object, list and asset controls are hosted-specific because the
local ones take the full authoring controller, route intents and upload. Text/long text, numeric zero, boolean false, dates, choices, color
and safe URL values remain typed. Objects expose only permitted descendants;
lists respect separate item editing/add/remove/reorder permissions and cardinality
limits. A container `maxLength` does not restrict each item's text. Slugs and
fixed reference structure have no editable control. Collection membership changes
use the declared create/add/reorder commands, not arbitrary reference replacement.
Approved asset selection and per-use descriptions are separate controls. The
Markdown source toolbar does not import the host's ProseMd component or evaluate
MDX/JSX; the full approved site is rendered through the host preview instead.

The handle exposes `ready`, `state`, `subscribe`, `flush`, `navigate`, `refresh`,
`preview`, `submit`, `refreshPublication` and `dispose`. Navigation flushes the
active immutable operation before switching record presentation. It cannot open
the local Composer, Mapping, Sitemap, Assets or schema/developer tools. Create
assigns no browser identity; the service returns the durable new Entry reference
and inserts it into the allowed owning collection atomically.

Provide a `createOperationKey` factory and `persistRecovery` callback that finishes
its durable host checkpoint write before resolving. Restore that checkpoint through
`recovery` on reopen, scoped to the same authenticated site/editor. A successful
submission's operation identity survives reopen so the host can refresh its status.
Preview approval never survives reopen as an acknowledgement of a fresh iframe.
Conflict UI compares retained and authoritative values before explicit reapply or
discard, listing only the fields whose values differ and summarizing the
unchanged ones by label; it cannot discard an unresolved operation that might still commit.
Authentication recovery and provider errors retain the draft and its operation key.
Incomplete numeric typing stays in the mounted control and blocks saving,
preview and navigation until corrected. That transient invalid text is not a
typed Content value or a durable recovery checkpoint; valid edits, staged new
Entries and immutable pending operations are checkpointed.

Session state reads return a fresh metadata envelope and reuse one detached,
deeply frozen content projection until acknowledged content or local field edits
change. Pending operations and reviewed snapshots are immutable and reused;
preview eligibility is checked against the adapter's live state on every read.
Previous projections remain unchanged. Public command results and recovery
checkpoints are detached from session-owned data. A real edit still projects the
content and copies a full recovery checkpoint; persistence is not batched.

## Transaction adapter and recovery

`HostedStorage` is six keyed reads plus one conditional write; no transaction stays
open across host code, so it maps directly onto D1 `batch()`:

- `readHead()` returns the single mutable row: an opaque `version`, the working
  `state`, the `baselineProviders` and the active publication ID. Its size follows
  the content, never the history.
- `readReceipt(actorId, operationKey)`, `readSnapshot(id)`,
  `readPublication(id)` and `readRevision(id)` read insert-only keyed rows.
- `listRevisions(entry, { beforeSequence?, limit })` returns one Entry's
  revisions newest first, never more than `limit`.
- `commit({ expectedVersion, head, receipt?, snapshot?, publication?, revisions? })`
  writes everything or nothing. It resolves `false`, writing nothing, when the
  stored head version differs from `expectedVersion` or the receipt `(actorId,
  operationKey)`, snapshot ID, revision ID or revision `(entry, sequence)` already
  exists, or repeats within the same commit. It throws only when the outcome
  is unknown or storage failed; a throw after a durable write is recovered
  through the receipt.

The service prepares each change from detached reads, then commits. A refused
commit is retried from fresh reads (at most 16 attempts), where it finds the
newer revision or the committed receipt; exhaustion is the typed `unavailable`
error with nothing written. Every read must return detached data.

D1 mapping: `hosted_head(id = 1, version, state, baseline_providers,
active_publication_id)`; `hosted_receipt` keyed by `(actor_id, operation_key)`;
`hosted_snapshot` and `hosted_publication` keyed by `id`, bodies as JSON text;
`hosted_revision(id, provider_id, model_id, record_id, sequence, body)` with
`UNIQUE (provider_id, model_id, record_id, sequence)`.
Send one `batch()` per commit (D1 cannot branch in JavaScript between statements).
First, a precondition guard `INSERT` into an always-empty `NOT NULL` table that
inserts `NULL`, aborting the batch, unless the head row exists with `version =
?expected` and the proposed version differs from `?expected`. Then `UPDATE
hosted_head … WHERE id = 1 AND version = ?expected`, followed by a postcondition
guard that aborts when `changes()` is not 1. Then `INSERT` for the receipt, snapshot
and each revision, and an upsert for the publication. Do not guard by checking that
the stored version equals the proposed one after the update: a reused or repeated
version would pass that check although the update matched no row. A constraint
failure rolls the batch back and the adapter resolves `false`.
`fixtures/hosted-content-consumer/sqlite-storage.mjs` shows the exact static
statement list. A receipt stores a copy of the scoped result state, so plan row
size and retention; keys are never pruned or recycled in this version.

The fixture backend uses Node's built-in disk-backed SQLite with the same statements in one
short `BEGIN IMMEDIATE` transaction, independent connections/processes and reopen
coverage. D1 remains a downstream implementation. `runHostedContentConformance`
takes a factory whose `create(seed, scenario)` returns a backend with `open()` (an
independent handle exposing `faultNextCommit`, `holdNextCommit` and `dump`),
`restart()` and `close()`. It runs the same scenarios against any adapter,
including commit refusal after an interleaved writer, faults before commit, in
receipt persistence and after a lost acknowledgement, coherent capture,
duplicate creation, competing reorder, two integrations, external baseline
and definition adoption, and the editorial perspectives and history journey. A CAS adapter passes the hold/interleave scenarios by
refusing the held commit.

Operation keys are unique within the site and authenticated actor. Fingerprints
bind the exact verb, target, payload and expected identities. Shape validation and
authorization precede receipt recovery. Exact committed replay precedes fresh
model/graph/CAS validation, and the transaction repeats that lookup to resolve
concurrent duplicates. Same key with different bytes is rejected. Do not prune or
recycle keys without a durable expired-key policy; this initial adapter retains them.

A lost response is uncertain. Keep and recover/retry the same original request
before sending a newer dependent edit. A missing receipt alone cannot prove an
in-flight request will never commit. The editor keeps newer local values while
acknowledging older saves and supports host-owned recovery checkpoints. Presentation
disposal does not cancel a server commit. Local unsaved text is not durable until
the host checkpoint or a successful save proves persistence.

Conflicts retain local values. Review authoritative state before explicit reapply
or discard. A definition or baseline change is recovered by the host, never by a
silent overwrite or replacement draft:

- When the running definition differs from the stored one, every write answers
  `configuration-required` (editor phase `blocked`) and the values are retained.
- When canonical Git changed outside a publication (or a new definition was
  deployed), the trusted host calls `service.adoptCanonicalBaseline({ expected:
  { baseline, definition }, baseline, providers, draft: "rebase" | "discard",
  apply })`. `expected` must match the stored identity or it answers
  `baseline-conflict`. An active non-terminal publication answers
  `publication-busy`; record its outcome first. `providers` are the complete
  canonical providers at the new commit and must satisfy the current definition,
  otherwise `configuration-required`.
- `rebase` carries each retained field change that still validates and reports
  every drop with a reason (`entry-removed`, `model-removed`, `field-removed`,
  `canonical-changed`, `invalid-value`, `forbidden`); canonical values changed
  in Git are never overwritten. A draft-created collection Entry whose owner
  membership change is dropped is dropped too (`canonical-changed`), never
  carried as an unlisted orphan. `discard` resets the draft to canonical content.
  `apply: false` returns the same `{ applied, state, carried, dropped }` report
  and writes nothing, so run a dry run first.
- An applied adoption issues a new draft revision, advances the integration fence
  and replaces the baseline providers; editors then `refresh` the state.

## Editorial reads, history and restore

The service is the only entry point; every read authenticates, validates its query
and applies the current policy, including to history.

| Method | Returns |
| --- | --- |
| `listModels(actor)` | policy-visible models (`ContentModelRecord`, with presentation metadata) and working/published Entry counts |
| `listEntries(actor, { perspective, providerId, modelId, cursor?, limit? })` | at most 100 Entries ordered by ID, with `nextCursor` |
| `readEntry(actor, { perspective, entry })` | one Entry's values, lifecycle, editorial status, `workingRevisionId` and `valuesIdentity` |
| `listRevisions(actor, { entry, cursor?, limit? })` | at most 100 revisions newest first, with `nextCursor` |
| `readRevision(actor, revisionId)` | one exact revision |
| `compareRevisions(actor, { entry, from, to })` | field differences between two revisions or perspectives |
| `readPublicationStatus(actor)` | the activated baseline, the newest accepted submission, the host-recorded artifact and deployment, each separately |

**Perspectives.** `working` is the retained draft. `published` is the active
canonical baseline, the content the last confirmed integration or adoption
activated; it is never the draft filtered by lifecycle. Editorial status is `new`
(no published version), `published` (working equals published) or `changed`.
Incomplete drafts may still be saved; submission keeps its stricter completeness
check.

**Identities.** `workingRevisionId` is the head of the Entry's working history in
both perspectives; restore and history guards use it. It never names published
values. `valuesIdentity` says what the shown values are: in `working`, the draft
revision and that working revision; in `published`, the activated baseline
(`gitSha`, `contentDigest`) and its integration fence. Published values have no
revision ID of their own, because one activation may publish several working
revisions at once.

**History.** Every working change of an Entry's values appends one immutable
`HostedRevision` with its ID, parent, per-Entry sequence, values, hosted
definition, timestamp, trusted actor (null for canonical content), the trusted
`source` from the service options, the operation kind and key, and `restoredFrom`
for a restore. The first change of an Entry without history first records an
`initial` revision of its prior values. Revisions commit in the same conditional
write as the Entry change and its receipt, so a refused commit writes neither and
an acknowledged retry replays the receipt without a second revision. A save that
changes nothing records only its receipt: no revision and no new draft revision.
Lifecycle-only integration writes no revision; an applied canonical adoption that
changes values writes `adopt-canonical-baseline` revisions with a null actor.

History is retained for the life of the storage and is never pruned. It is
separate from storage versions, snapshots, publications, local filesystem
generations and AI Undo receipts; no history read loads the head's whole history,
and ordinary state reads never include it.

**Restore.** `{ kind: "restore-revision", entry, revisionId }` carries the usual
`operationKey` and expected identities, so a stale restore is refused like a stale
save. It writes the revision's values as a new working revision through the same
field validation as `set-fields`, keeping lifecycle intent, the active baseline,
publications and every earlier revision; it never unpublishes, rewinds storage or
activates anything. When a value no longer fits the current definition or policy
it answers `restore-incompatible` with `restoreDiagnostics`
(`field-removed`, `collection-owned`, `forbidden`, `invalid-value`) per field and
writes nothing; values are never silently dropped.

**Publication.** Publishing stays the snapshot flow below. Publishing a reviewed A
while B is saved keeps B as the working draft and activates A only on confirmed
integration. `readPublicationStatus` reports the accepted submission, the activated
baseline, the host-recorded `artifact` fact and `deployed` independently; none
implies the next, and there is no second published store.

The browser transport may implement the matching optional methods
(`listModels`, `listEntries`, `readEntry`, `listRevisions`, `readRevision`,
`compareRevisions`, `readPublicationStatus`). The local host serves them as
`GET /api/models`, `/api/entries?q=`, `/api/entry?q=`, `/api/revisions?q=`,
`/api/revision?id=`, `/api/compare?q=` and `/api/publication-status`, with each
query as one JSON parameter.

### Editor extension points

`mountHostedContentEditor` accepts `fieldRenderers`: the first renderer whose
`matches(field, entry)` returns true replaces that record field's control, while
the label and clear action stay built in. `mount(element, context)` receives the
field definition, permission, value, `disabled`, labels, `setValue(next)` and
`renderDefault(element)`, which mounts the built-in control so a host can wrap it
(for example with a length counter). It returns `{ update(context), destroy() }`.
`setValue` stages the same session edit as the built-in control, and the service
validates it on save; a renderer never receives storage, the transport or the
session. The handle adds `selection` and `restore(entry, revisionId)`, which saves
retained edits first and drops a definitely refused restore without leaving an
operation to review.

## Review and submit an exact snapshot

The sequence is flush → capture saved snapshot → render → matching rendered
acknowledgement → submit that snapshot. Connection readiness alone proves no
render. The protocol checks exact origin/window, protocol, pack/renderer,
frame/session, request, snapshot, route and content identities. Reload invalidates
readiness and replays only the latest request. Disposal clears listeners/timers;
fullscreen retains one iframe and restores focus on close.

The parent owns the iframe element and a `createHostedPreviewController` configured
with that exact window/origin, pack and renderer identity. The visitor frame imports
the isolated preview entry and supplies its real renderer:

```ts
import { createHostedPreviewHost } from "zudo-composer/hosted-content/preview";

const receiver = createHostedPreviewHost({
  hostWindow: window, parent: window.parent, origin: location.origin,
  pack: approvedPackIdentity, renderer: approvedRendererIdentity,
  frameSession: crypto.randomUUID(),
  async render(request, context) {
    // Validate the host-owned route/projection, then use the same component and
    // styles as the real static document and the registered styleguide story.
    if (!context.isCurrent()) return;
    await mountApprovedDocument(request.renderData, request.routeId, context.signal);
    await decodeApprovedImages(context.signal);
    // Resolve only after the actual document and dependencies have committed.
    // Throw on failure; a handshake or a scheduled render is insufficient.
  },
});
receiver.ready();
window.addEventListener("pagehide", () => receiver.dispose(), { once: true });
```

Here `mountApprovedDocument` and `decodeApprovedImages` are host implementation
functions. They must stop stale work when aborted and never replace the snapshot
with a fresh read. The receiver sends the exact bound rendered acknowledgement
after the callback resolves; the parent rejects an obsolete result.

New edits or saves invalidate the old review. A fresh submission checks snapshot
revision, expected revision and live revision inside the storage transaction.
An intervening save conflicts without creating a publication. Exact replay of an
already accepted submission still recovers its original immutable snapshot.

Type-valid incomplete drafts can be saved. Submission additionally enforces
required/nested/accessibility completeness, references and the host's whole fixed
candidate checks. New Entries in allowed collections are included in delivery
copies even while their working lifecycle remains draft. Saving does not publish.

At most one publication is active per site. Saves can continue while it runs.
Status versions are monotonic and facts remain distinct: saved, rendered,
submitted, building, verified, integrated and deployed. Provider uncertainty is
not fabricated success. A build, export or Git merge does not establish deployment.

`begin-publication` commits the accepted operation and its receipt; it does not
perform a Git export or deploy. The host starts/restarts its publisher using that
persisted operation identity after commit. A subsequent provider failure must not
erase or falsify the original accepted command response. Return/recover the same
receipt and report current provider availability separately. In the remote-success
reconciliation gap, recover authenticated exact integration evidence before
recording integrated status; do not infer integration from a browser request.

On privileged exact integration evidence, advance the baseline and draft token
while preserving the latest working values. Only matching submitted generations
and content can become clean. Subsequent publication uses the new baseline.
Duplicate/older callbacks cannot regress the baseline or clear newer work.
The host enforces the exact canonical Git base separately: Git and the database
do not share a transaction. Recover remote success after a host crash from the
original operation's exact commit/content evidence; do not blindly resubmit.

## Content-AI for an independent host

Content-AI proposes new text for an Article's `title` and `body` and nothing
else. A host that installs Composer can offer it from its own admin with the
public entries above; no private source, deep import or full Content controller
is involved. Three choices stay separate and independent:

- **Content backend** — where authoritative Content lives. One editing session
  has one authoritative backend; here it is the site's Hosted Content service.
- **Perspective** — `working` or `published`. Switching it never moves or
  publishes data.
- **AI provider** — who generates proposals (`fake`, `claude-cli`, `codex-cli`).
  Changing it never resets Content, history or proposals.

### What the host owns

Authentication and actor resolution, the backend and site, the policy, the
durable proposal store, the real renderer, and publication and delivery. A
request names only an Entry, an instruction or a proposal id;
`runContentAiOperation` refuses any other field, so actor, source, paths,
provider and site never come from a request or a model reply.

```ts
import { createContentAiService, createHostedContentEditorial, runContentAiOperation } from "zudo-composer/hosted-content";
import { createContentAiProvider } from "zudo-composer/hosted-content/node";

const provider = await createContentAiProvider({ provider: "claude-cli" }); // chosen at startup, never per request
const service = createContentAiService({
  boundary: (provenance) => createHostedContentEditorial({ service: (source) => siteService(storage, source, account), provenance }),
  actor: { id: account.id },              // from the host's own session
  owner: `my-cms:site:${siteId}`,         // the host's trusted scope
  proposer: provider.proposer,            // or null while no provider is usable
  store: proposalStore,                   // the host's durable create-only store
  createId: () => crypto.randomUUID(),
  canApply: account.canWrite,             // false: proposals only, no fresh Apply or Undo
});
const answer = await runContentAiOperation({ status, service: async () => service }, body.operation, body.payload);
```

In the browser, `createRemoteContentAi(call)` from `zudo-composer/hosted-content/editor`
sends `{ operation, payload }` to that endpoint and turns refusals back into
`EditorialError`s. The CLI runs only in the host's Node process, never in a
browser or a Worker.

### Preserve the owner's CLI selections explicitly

The restricted launchers intentionally do not load personal/project CLI settings:
Claude uses `--setting-sources ""`; Codex uses `--ignore-user-config`. Omitted
or null `model`/`effort` therefore means the **isolated CLI default**, not the
owner's saved preference. Managed settings or inherited environment may still
influence the CLI. To preserve an existing selection, the host must resolve it
from its trusted startup configuration and pass it explicitly:

```ts
await createContentAiProvider({ provider: "claude-cli", model: selectedClaudeModel, effort: selectedClaudeEffort });
await createContentAiProvider({ provider: "codex-cli", model: selectedCodexModel, effort: selectedCodexEffort, serviceTier: selectedCodexTier });
```

`serviceTier` is Codex-only and becomes one `-c service_tier="..."` override.
For example, a host whose verified existing selection is `default` passes
`serviceTier: "default"`; Composer never chooses a faster tier for it. The value
must be a 1–64 character lowercase token (`a-z`, digits, `_`, `-`, starting with
a letter). The selected CLI/model must support the value. Omitted/null emits no
tier override; a CLI rejection is reported without retrying with another tier,
model or provider. These settings are never accepted from browser requests or
model replies. Composer does not read/write the owner's settings or credentials,
and keeps all existing tool, MCP, hook and filesystem restrictions.

### Proposal store contract

`ContentAiProposalStore` has two methods. `create(record)` is create-only: an
existing id is refused, never replaced. `read(id)` returns the record or null.
A record holds the proposal (its precondition, candidate and digest), its
`owner` and `actorId`, and no editable Content. Whether it was applied or undone
is read from the Hosted Content receipts, so a crash between a commit and its
response loses nothing. A proposal recorded under another owner (site) or actor
answers exactly like a missing one.

### Rendered candidate and Apply

The host renders the candidate with the renderer it uses for its own pages and
artifacts, overlaying the proposal's validated candidate on the working Content
in memory; nothing is saved. Tie the render to the proposal, its candidate
digest, the route, the renderer and the definition, and pass
`renderedCandidate` to Apply only when the latest render of exactly that
candidate completed. A late, failed or superseded render, an Article switch, a
newer proposal or a page reload never counts as approval.

A fresh Apply and a fresh Undo each check the account's current write
permission, the expiry and the precondition. A human edit after the proposal
makes Apply refuse; a human edit after Apply makes Undo refuse instead of
overwriting it. Recovery is separate: `apply` and `undo` first return an
operation that already committed, without a render, a permission to write or a
model call, and `read` reports the proposal with its committed receipts.

### Provider status

`provider.inference()` separates a provider that is configured from one that
can run now: `ready` (the CLI's own local check passed; no model call has been
made), `unavailable` with the provider's code (`not-installed`,
`not-logged-in`, `unsupported-version`, `unsupported-platform`, …) or
`unknown` when the sign-in could not be determined. Unknown is never reported as
signed in. Without a usable provider only `prepare` is refused (`unavailable`);
saved Content, history, proposals and committed operations stay readable, and a
prepared proposal can still be applied or undone. Messages never include
credentials or the home directory, and there is no fallback to another provider.

### The Article CMS reference host

`fixtures/hosted-content-consumer/article-cms/` is the independently installed
reference. It adds an AI panel to the existing admin (instruction, field
differences, the candidate rendered by `renderArticlesHtml` in its own frame,
Apply and Undo), keeps proposals in its SQLite file
(`article_content_ai_proposal`, create-only, scoped by site and account), and
recovers an Apply or Undo whose response was lost after a reload or restart.
Start it with an explicit data directory and provider:

```sh
cd <installed consumer> && node article-cms/server.mjs --data .zudo-local/article-cms --ai fake
# --ai off|fake|claude-cli|codex-cli [--executable <name|/abs/path>] [--model <id>] [--timeout-ms <n>] [--port <n>]
```

A normal start never reseeds or resets existing data. `article-cms/ai-http-proof.mjs`
(loopback HTTP: lost responses with restarts, delays, accounts, sites,
restricted fields, an unavailable provider) and `article-cms/ai-proof.mjs`
(Chromium) run in `pnpm hosted:installed` with the offline fake provider. The
opt-in real-CLI acceptance is `pnpm test:browser:content-ai:real-cli` in the
Composer repository (described in its `docs/local-operation.md`); it never runs
in CI.

This is a local Node, SQLite and loopback-HTTP proof. It is not a verified
remote production backend, and there is no synchronization between backends.

## Unsupported features

These are deliberately absent, not pending:

- Model or schema editing, immediate deletion (removal waits for publication),
  upload, raw source or JSON Patch, and any route to the local Composer, Mapping, Sitemap or Assets tools.
- Authentication, sessions, CSRF, a hosted HTTP API, a production D1 or other
  database adapter, and production Git, build or deploy providers. The host
  owns all of them; fixtures use loopback fakes and SQLite only.
- Mapping or Sitemap writes. Collection order is a Content reference list or a
  number field of the target model.
- Evaluating Markdown as MDX/JSX, raw HTML, images in prose (use approved asset
  fields) and executable URL schemes.
- Concurrent publications for one site, pruning or recycling operation keys,
  and pruning, editing or deleting revision history.
- Several preview routes per editor mount (one `routeId` per mount), and a
  model-grouped record selector (the selector is flat).
- Conflict resolution actions on the handle: review, reapply and discard are
  editor UI only.
- Compiling source in a Worker request. The projection supports the compiler's
  current limits on global-template collections, single-model attachment,
  `list<text>` binding and static conditions.
- Cross-process correctness from an in-memory test adapter; use a real
  conditional-commit store and run the shipped conformance runner against it.

## Local verification

`pnpm build:hosted` emits committed JavaScript, declarations, chunks and CSS.
`pnpm hosted:check` checks emitted drift, focused scenarios and graph boundaries.
`pnpm hosted:durable` runs the SQLite and persisted local publication-provider
proofs. `pnpm hosted:installed <full-sha> <directory>` creates an independent
consumer, verifies the Worker/Node/durable/shared-renderer boundaries, performs a
fresh frozen reinstall, and runs the real browser checkpoint. `--no-browser`
records that the browser checkpoint remains unverified; it is not a full pass.
The independent fixture lives at `fixtures/hosted-content-consumer` outside the
root workspace. Its installation runner takes a reachable full package Git SHA,
installs the contract separately at the recorded exact root SHA, and retains its
generated manifest/lock for a fresh frozen reinstall. Fixture providers are local
fakes; no production publication or deployment is authorized by these checks.

The independent HTTP transport proof runs real loopback requests against separate
SQLite connections and a persisted synthetic host publication provider. It checks
restart receipts, creation/order, exact saved A while newer B remains editable,
remote integration recovery and baseline advancement. This proves the transport
and provider boundaries; it does not prove DOM interaction or iframe execution.
The non-browser consumer run also bundles the actual public editor/CSS and inspects
the complete esbuild graph for Node, virtual/private application, host-renderer and
host-pack leaks. It checks DOM-only public declarations without Node ambient types
and requires the real CodeMirror Markdown source controls in that bundle.

Record the installed dependency SHA separately from the PR head or merge commit.
An evidence-only later commit may claim payload equivalence only after comparison
of the complete packed payload, including metadata, README, license, declarations,
chunks and CSS. Keep the tested SHA reachable for downstream pins.

## Migrating from the #904 reference API

This section is for hosts, such as Pinsel, that built an adapter on the earlier
#904 reference API (`zudo-composer/content`, `/host-storage`, `/preview-protocol`,
`/export`, `/content-editor`, including its later `preview.sandbox` addition)
and move to the API documented above. Repinning the dependency, the D1 changes
and the downstream Gate-1 revalidation are separate work in the host; nothing
here performs them. The verified package commit for this API is recorded in the
non-shipped handoff record (the evidence directory, the PR body and the #903
comment), not in this file.

### Import and entry mapping

| #904 | Current |
| --- | --- |
| `zudo-composer/content`, `/host-storage`, `/export` | `zudo-composer/hosted-content` (portable service, types, projection) |
| `zudo-composer/preview-protocol` | `zudo-composer/hosted-content/preview` (receiver and controller) and the wire schemas from `zudo-composer/hosted-content` |
| `zudo-composer/content-editor` (TypeScript source, `contentEditorPlugins()` from `zudo-composer/vite`) | `zudo-composer/hosted-content/editor` (prebuilt ESM, `@takazudo/zfb` zudo-react peer); drop the Vite plugin and import `zudo-composer/hosted-content/editor.css` explicitly |
| `runContentStorageConformance`, `createMemoryContentDraftStorage` | `zudo-composer/hosted-content/testing` |

The #904 content utilities (`validateSiteProject`, entry validation, digests,
traversal) are no longer public; every check runs inside `service.execute` and the
`validateSubmission` callback. Only `canonicalSerialize` is exported.

### Identities and requests

- `draftRevision` is an opaque string from your `createId()`. Compare it only for
  equality. Remove numeric increments and the `?revision=N` preview URL scheme.
- `snapshot.id` is `createId()` and `snapshot.digest` comes from the injected
  SHA-256, no longer a content-addressed ID.
- The definition identity is a host-computed digest string binding the project,
  schema, pack, contract, asset catalog and policy revision.
- Requests are strict `{ kind, operationKey, expected: { draftRevision, baseline:
  { gitSha, contentDigest }, definition }, … }`; extra keys are rejected.
  `projectId`, `providerId` and `modelId` are no longer request fields: the site
  is fixed in the service and the provider is inside Entry references.
- The actor is `{ id }`. Map the verified subject to `id` and move the allowlist
  check into `authorize(actor)`, which runs on every read including receipts.
- Operations: `put-entry-values` becomes `set-fields` (`values` plus `clear[]`);
  `create-entry` takes no client-minted ID (the server issues it) and a
  `collectionId`; add `add-entry`; `reorder` replaces the exact membership of an
  ordered Content reference-list owned by a declared collection, so replace
  `<model>-order` number fields with that list and read order from it in the
  projection; `delete-entry` is gone.
- Results are no longer status unions. The service resolves a result or throws
  `HostedContentError` with a code (see Finite operations); map codes to HTTP and
  call `readState` after a conflict.
- Policy: rewrite the per-model field list as `HostedPolicy` (`models` with an
  explicit `entryIds` allowlist and a field-permission tree, `collections`, and a
  `assets` catalog pinning `versionId`, `checksum` and `url`). The browser uses
  the same type, so the separate editor policy shape goes away.

### Storage transaction contract

The #904 adapter (`readBaseline`, `readDraft`, `apply`, `readReceipt`, `snapshot`,
`readSnapshot`, `advanceBaseline`) is replaced by `HostedStorage` (`readHead`,
`readReceipt`, `readSnapshot`, `readPublication`, one conditional `commit`). The
commit shape maps to one D1 `batch()` (see Transaction adapter and recovery), but
the narrow #904 operations do not carry over: the service decides what to write
and the adapter only applies it conditionally. A receipt is now `{ actorId,
operationKey, fingerprint, result }` where `result` embeds the scoped state, and
recovery re-executes the exact request. Rewrite the conformance harness around
`runHostedContentConformance`; replace the lock assumption of the old held
transaction with `holdNextCommit` (the held commit must be refused and retried).
Baseline advance moves from `advanceBaseline` to the privileged
`recordConfirmedIntegration({ publicationId, snapshotId, expectedBaseline,
gitSha, contentDigest })`; external Git drift uses `adoptCanonicalBaseline`.

### Mount contract

`mountContentEditor(root, { project, revision, storage, … })` becomes
`mountHostedContentEditor(container, { transport, createOperationKey,
persistRecovery, recovery, isAuthenticationExpired, onAuthenticationExpired,
preview, policy, selection, presentation, routeId, labels, errorMessages,
formatError, submission, onNavigate })`. The handle gains `ready`, `navigate`, `refresh`,
`preview`, `submit` and `refreshPublication`. The `transport` implements
`readState`, `execute`, `readReceipt` and `getPublication`; persist the recovery
checkpoint durably before `persistRecovery` resolves. Save states are `loading`,
`clean`, `dirty` (was `unsaved`), `saving`, `saved`, `recovering`, `conflict`,
`blocked` and `failed`; `load-failed` is not a phase, so surface load errors from
`ready`. Labels: pass `hostedEditorLabelsJa` and `hostedErrorMessagesJa` in place
of `CONTENT_EDITOR_LABELS_JA`.

The host now owns the iframe element. Port the preview client to
`createHostedPreviewController` (parent) and `createHostedPreviewHost` (frame).
Set `sandbox` on the iframe you create and keep it same-origin, because the exact
origin guard needs that. For an SSR-navigation design, a navigation yields a new
`frameSession`: the parent replays the latest request, and the navigated
document's render callback resolves once its server-rendered snapshot equals
`request.snapshotId` (`renderData` may be ignored). Never acknowledge from readiness.
Route projection: replace `compileSiteProjectPlan` / `projectWithContentSnapshot`
with `createHostedSiteProjector(plan)` as the service `project` callback, and
re-run the host's Worker SSR byte-equality check against it.

### D1 adapter obligations

1. Store the head, receipts, snapshots and publications as described above; the
   version precondition guard, the head `UPDATE … WHERE version = ?` and its
   row-count guard must be in the same `batch()` as the inserts.
2. `commit` resolves `false`, writing nothing, on a stale or missing head, a
   proposed version equal to the expected one, or a duplicate receipt key,
   snapshot ID, revision ID or revision `(entry, sequence)`; it throws only for
   storage failures and unknown outcomes.
3. All reads return detached data; retain receipts, snapshots and revisions and
   do not recycle operation keys; budget row size for the result copy in each
   receipt and for one values copy per revision.
4. Run `runHostedContentConformance` against the real D1 adapter. A pass against
   a mock does not verify D1.

`zudo-composer/hosted-content/d1` meets these obligations, and the consumer
proofs run the conformance suite against it inside local workerd. A host
passes its D1 binding:

```ts
import { createD1HostedStorage, createD1ProposalStore, initializeD1Database } from "zudo-composer/hosted-content/d1";

// Explicit, one-time: creates the store only in an empty database; a current store reopens unchanged,
// anything else is refused unchanged. It never reseeds.
await initializeD1Database(env.DB, seed);
const storage = createD1HostedStorage(env.DB);
const proposals = createD1ProposalStore(env.DB, { owner: "site:pinsel" });
```

`hostTables` lets a host declare its own tables in the same database, by exact
`CREATE TABLE` text. The adapter accepts any object with D1's `prepare` and
`batch`, so it needs no Cloudflare types or SDK.

### Reviewed publish from a local workspace

When people edit in the local Composer editor and the hosted store is only the
published copy (no hosted editor), the host publishes with a reviewed plan.
The first copy is still the host's one-way migration into an empty database;
publishing never creates or seeds a store.

```ts
import { applyComposerPublish, planComposerPublish } from "zudo-composer/hosted-content";
import { openExistingD1HostedStorage } from "zudo-composer/hosted-content/d1";

const storage = await openExistingD1HostedStorage(env.DB); // refuses an empty or foreign database
const source = { origin: { kind: "native-workspace", id, captureDigest }, gitSha, definition, providers };
const plan = await planComposerPublish(source, { storage, digest, validate });
// A person reviews plan.entries, plan.models and plan.next, then approves plan.digest.
await applyComposerPublish(source, plan.digest, { storage, digest, validate, createId, now, actorId });
```

- **Plan** is read-only. It names the exact store head it applies on top of
  (`target.headVersion`, baseline, definition), the next baseline (`gitSha` and
  the SHA of the canonical providers), every added, changed and removed Entry
  with its changed field ids and lifecycle, model changes, and a digest over all
  of it. `upToDate` means nothing would change.
- **Apply** recomputes the plan from the current workspace and store. A
  different digest answers `baseline-conflict`: the workspace or the store
  changed since review. The commit is conditional on the planned head version
  and is never retried, so a write that lands in between also answers
  `baseline-conflict`. Nothing is written in either case; plan and review again.
- **Divergence** refuses at plan and apply: Entries edited in the store and
  never published, pending lifecycle changes, or a running hosted publication
  (`publication-busy`). With `source.basedOn` (the baseline this workspace last
  published or migrated from), a store that moved since also refuses.
- An applied publish replaces the working and published content together,
  advances the integration fence, records a `composer-publish` revision per
  changed Entry (after an `initial` one when history had not begun), and stores
  a receipt keyed by the digest, with the applying `actorId` as `publishedBy`.
  A retry after an unknown outcome answers `already-applied` with that stored
  `publishedBy` (null when none was given); removed Entries keep their history.
- The complete content must pass the same structural graph check the hosted
  service applies to every write (valid records, resolvable references), or it
  answers `invalid-value`. `validate` is the host's own check on top of that
  (for example its content validation). Both run at plan and at apply.

To publish from a member's machine to a hosted installation instead of
writing to D1 directly, mount `createComposerPublishEndpoint` (same entry)
behind the team guard and use `zudo-composer hosted plan|publish`; see
[Remote publish](./hosted-teams.md#remote-publish). The direct D1 apply above
stays for local proofs.

Pinsel follow-ups outside this API: repin the package, apply the D1 migration,
rebuild the policy and definition digest, and rerun the Gate-1 checks.

## Remote MCP

`zudo-composer/hosted-content/mcp` is the portable MCP core. It imports no Node
built-in, so a Worker and a Node host use the same code.

- `createMcpDispatcher({ lifecycle, session, serverInfo })` is the
  transport-neutral JSON-RPC dispatcher for `initialize`, `ping`, `tools/list`
  and `tools/call`. Use `stateful` for one connection with the
  `notifications/initialized` handshake. Composer's local `zudo-composer mcp`
  stdio adapter uses it. Use `stateless` for HTTP.
- `createStreamableHttpMcpHandler({ authenticate, session, allowedOrigins })`
  serves MCP Streamable HTTP over Web `Request`/`Response`. It is stateless: no
  session id, no server stream, and every request is authenticated again.
  `authenticate` is the host's own identity check.
- `createHostedMcpSession({ grant, serviceFor, published, store, owner,
  reviewOrigin, contentFields })` gives one grant the `read` or `propose`
  tools. The host injects everything trusted: the grant, a service that cannot
  write Content, the proposal store (for example D1), the published projection
  and its Content-AI field policy. A grant's own `fields` list can narrow that
  policy but never widen it. Proposals are Content-AI proposals that a person
  reviews and applies in the authenticated editor. No tool approves, applies or
  publishes.

The reference host is `fixtures/hosted-content-consumer/headless/worker.mjs`.
