# Editor design

What the editor is meant to look like, what authors can rely on in it, and the
rules its data follows. How the stylesheets are kept apart is in
[`src/styles/README.md`](../src/styles/README.md).

## The approved design

The editor follows an approved design, and `tests/browser/source-design.pw.ts`
holds the numbers: the sizes of its main parts on both sides of every width where
the layout changes, and their colours in both themes. Change a number there only
together with the design.

Everything the design shows belongs in the editor, down to icons, labels and small
controls. The design does not list every feature, so a feature it leaves out is
not one to remove. Give it a place that leaves the layout alone: a menu, a dialog,
or the search's Actions.

| Window | Layout |
| --- | --- |
| 1050px and wider | Rail, middle pane and live preview side by side. The border before the preview can be dragged. |
| 860 to 1049px | The rail is a drawer behind **Open navigation**. |
| 859px and narrower | The preview leaves the page. **Preview** opens it over the whole window. |
| 850px high and lower | The bar, the title row and the rows are lower. |

Small screens may hide a control only when the search's Actions still offer it, as
they do for **Help** and the theme switch.

## What authors can rely on

- **Typing never writes.** Unsaved text stays in this browser until **Save draft**
  (or Ctrl/⌘+S), which writes one revision. It survives moving on, reloading and a
  refused save, and the tabs of one browser share it. Only **Cancel** and
  **Discard local draft** drop it, and they ask first.
- **Two people clash only over the same field.** Saves to different fields of an
  Entry join up. For the same field the author sees both texts and picks one.
- **Publishing shows its changes first.** Where a saved draft is not yet what visitors
  see, **Drafts** in the rail lists the differences, and **Publish…** names each Entry
  and field before anything goes out. If somebody saves in the meantime, nothing is
  published and the list is read again.
- **The preview shows what is being typed**, on the page it belongs to, before
  anything is saved. A new Entry shows its field names where its texts will be.
- **Structure is read-only.** Pages, templates, components and Content rules are
  shown so that an author can find their way. What should change in them is written
  down on the map as a request and handed over as text.
- **Dragging the map moves the map.** No gesture moves a page.
- **Escape takes one step back**: the drawer, the open Entry, the full preview, the
  map or Metadata, then a search or filter.
- **Every view has an address.** Back, reload and a copied link land in the same
  place. When a link names something the project no longer has, the editor says so
  and then opens what is closest.
- **Loading a page never takes the focus.** Once the author has clicked or pressed a
  key, opening an Entry moves it there and closing one returns it to the row.
- **Messages say what to do next, in an author's words.** Write "Content rule", not
  "mapping", and leave out ids, providers, revisions and file names. The compiler's own
  message may stand in a tooltip.

## Shared controls

| Need | Use |
| --- | --- |
| Button | `Button`; icon-only ones need a label. Links that look like buttons take the class `cms-act` |
| Icon | `LineIcon` by name. No emoji, no text glyphs, no second icon set |
| A choice among a few | `SegmentedControl` |
| A number beside a name | `CountBadge` |
| Form fields | `Field` around `Input`, `Textarea` or `Select`; `Checkbox`, `Switch` |
| Menu | `createMenu` with `Menu`, `MenuItem`, `MenuCheckboxItem`, `MenuRadioItem`, `MenuSubmenu` |
| Dialog | `Dialog`, and `ConfirmStep` for a question; one at a time through `studio.dialog` |
| A short confirmation | `frame.notify(...)` |

They come from `src/components/ui`, `overlay` and `icons`. Do not copy a control
into a feature, and do not add a second UI runtime: the installed component pack
and its preview are a separate rendering boundary.

Class names start with `cms-`. Colours, radii and frame sizes are tokens in
`src/styles/app-tokens.css`, so one rule serves both themes.

Menus and dialogs return the focus to what opened them. A menu's submenu opens
with Right, Enter or Space and closes with Left or Escape; Tab leaves the whole menu.
Keys pressed while an input method is composing are never commands.

## Addresses

Links use the strict, single-valued queries of `src/app/route-intents.ts`. An
unknown or repeated parameter, a hash, a missing provider or an unsafe id makes the
link invalid.

| Path | Opens |
| --- | --- |
| `/`, `/sitemapper` | A page's content, and with `view` its metadata, structure or the map. It can name an open Entry and field |
| `/content` | A Content type, an Entry, and a field or a place inside its value |
| `/composer` | What a page is made of |
| `/mapping` | A Content rule |
| `/assets` | A file |

`/composer/preview`, `/website-preview` and `/site` are documents of their own and
load none of the editor's styles.

## Content and Assets snapshot boundary

Content asset-use values carry a stable provider-qualified
`{providerId, assetId}` identity and, for a file chosen in the editor, the
`versionId` it had then. Replacing a file rewrites no record by itself: Assets
saves the new version into each Entry field that named the replaced one. Release
capture reads one validated Assets snapshot, resolves each use without a version
to its active head, verifies retained bytes, builds a deterministic pin
manifest, and rechecks the durable Assets mutation token. A changed token
invalidates the capture; an older exact pin stays valid and immutable.

Content and Assets stores each expose durable mutation tokens from their
persistence boundary. Notifications are refresh hints only. A coherent
cross-domain capture reads snapshots and checks the persisted tokens again;
missing providers or changed tokens produce unavailable/changed outcomes and
must never be interpreted as “unused.” Workspace coordination extends this
same protocol to Composition, Mapping, and Sitemap stores.

The current authoring transaction boundary is one Content provider. Complete
provider-qualified graph reads are supported, but a relation write requiring
multiple provider transactions fails before the first write. Rich Content
kinds require explicit supported Mapping projections (object field, `asset-url`,
`asset-text`, reference identity or route link), never silent
stringification. Content and Assets schemas fail through their typed recovery
paths; there are no compatibility readers or migrations.

## Workspace lifetime and capture

`ProductionProviderIntegration.workspace` owns mutable identity independently
from active source revision/build. Durable workspace metadata lives in the
host project's files, in one filesystem registry under `<dataDir>/workspaces`
(see [Workspace scoping on the filesystem](#workspace-scoping-on-the-filesystem)
below for its exact shape and locking). The default first open reserves
`initial` once; the fixed seed manifest is persisted before any provider boot.
A failed seed retains its original manifest for retry; ready workspaces never
seed again. Missing selected workspaces, domain directories or malformed
metadata require explicit recovery, never silent reconstruction from activated
source.

`workspace.open(id)` returns an initialized integration for that existing
workspace. `create(project, baselineRevision, options?)` creates or resumes an
explicit seeding attempt; `reset()` creates a new workspace from the source
supplied to this integration. They return the replacement integration only after provider
initialization and atomic registry selection succeed. The shell swaps integration
then; an old integration continues to address its old drafts. Failed provisional
seeds are cleaned up under the workspace initialization lock. Blocked/uncertain
deletion retains one cleanup-pending attempt and retries finish deletion before
reseeding; ready or selected workspaces are never deleted. A persisted
before-complete guard cannot be bypassed by an ordinary open after a crash.
The
`initialization.startFresh()` entry point fails with `code: "reset-required"`
without writes; recovery UI uses `workspace.reset()` and handles its returned
integration. An unavailable source can still open the selected existing workspace;
to reset it, supply a valid project to `workspace.create`.

`workspace.metadata()` returns authored project metadata and its durable token.
`updateMetadata(expectedToken, {name?, activeSitemap?})` persists changes with a
metadata transaction precondition. `getCurrentSiteProject()` composes that
metadata with a coherent four-provider capture, so active Sitemap selection is
real authoring data. It deliberately does not require Assets for ordinary live
project preview. `captureWorkspace()` additionally requires Assets and returns
`{status: "ready", project, capture}` or explicit `changed`, `unavailable`, or
`save-failed` outcomes. `capture.values` includes the metadata, domain snapshots
and Assets snapshot under `workspace`, `compositions:<logical-id>`,
`content:<logical-id>`, `mappings:<logical-id>`, `sitemaps:<logical-id>` and
`assets:<provider-id>`; Assets are not a fifth SiteProject provider.

A screen that writes on its own schedule, as the Assets metadata form and
uploads do, registers with the application-owned `integration.sessions`. The
Entry editor has nothing to register: it writes once, when the author saves.

```ts
const session = integration.sessions.register(
  { feature: "Asset metadata", providerId, workspaceId: integration.workspace.id },
  { flush: () => queue.flush(), retry: () => queue.retry() },
);
// Every accepted draft, before its debounce/write:
session.changed();
// Unmount: detach presentation; the registry retains outstanding flush handles.
session.detach();
void queue.close();
```

`SaveQueue.close()` refuses further edits and drains the newest queued draft even
behind an active write. Closed queues retain error state and support flush/retry.
The registry retains failed detached handles and reports feature/provider/record
details. Its barrier retries if session generations change during flushing.
Moving to another screen waits for registered writes, and a failed one keeps the
author where they are. An unregistered in-memory edit cannot be observed by
storage, so register every debounced save.
Replacement integrations share the same registry, so outstanding old-workspace
handles and failures remain reachable after a workspace switch too.

Composition, Mapping and Sitemap stores implement optional `snapshot()` and
`mutationToken()` capabilities. A snapshot contains `{records, mutationToken}`
from one transaction; every committed record mutation, including
seed/delete/clear, advances the token in the same transaction. Abort preserves
both, clear never resets it, and safe-integer exhaustion fails closed. Content's
`readAll()` and Assets' `snapshot()` supply their existing durable tokens.
Filesystem Composition uses validated, sorted canonical content SHA-256
fingerprints, repeated reads and bounded conflict detection, including external
same-inode edits. This is a content precondition, not a filesystem transaction;
it neither emits derived JSX nor claims a lock over external editors.

Capture reads all durable tokens before any snapshots, checks embedded tokens,
then reads all tokens again. Any difference retries up to three times or returns
`changed`; flush and notifications alone never establish coherence. A provider
without these capabilities is unavailable for coherent capture. The capture
remains an immutable point-in-time value; `isCaptureCurrent(capture)` checks its
workspace/session/provider tokens as a release precondition. Call it before
approval/apply, then pin the approved capture for build/activation. Changes after
staging invalidate currentness but never mutate the staged capture. Baseline-only
`reconcileBaseline(capture, revision)` skips when its checked generations changed
and CAS-updates only workspace metadata; it never writes any provider record.
Content lifecycle reconciliation separately uses Content's atomic per-record
generation plus digest preconditions. There is no cross-provider write
transaction and no release activation or hosted transport here.

Committed storage notifications and session changes reach the screens through
`subscribeChanges`. BroadcastChannel messages are refresh hints; delayed or
dropped ones cannot bypass the persisted-token checks. The local server also
watches the stores and tells every open editor when another process or browser
wrote one. The editor compares tokens, reads again only what really changed, and
keeps unsaved text on top of it. A hosted editor passes its own
`watchElsewhere` for this. What the browser keeps for itself never enters
metadata or capture tokens.

## Workspace scoping on the filesystem

The registry is one `TransactionalRecordStore` under the host's CMS root
(`<dataDir>/workspaces`): `meta` carries the layout marker, `selection` carries
the active pointer, and each workspace is one document holding the same
`WorkspaceRecord` — schema, per-record `mutationToken` precondition and refusals
all live in `workspace-record.ts`, independent of where the bytes go.
Because the store commits the whole record set behind one pointer swap, a
workspace record and the selection pointer can never disagree after a crash.

Scoping is a *directory* prefix: each of the four authoring domain roots gains one
`workspace-v1-<id>/` subdirectory. Scoping per domain root rather than
re-rooting the CMS tree is what keeps a host's independently configured
`compositionsDir`/`contentDir`/`mappingsDir`/`sitemapsDir` meaningful. Assets are
not scoped: no workspace owns its bytes. Workspace ids are filenames, so they
are held to the record-id rule — lower-case and case-stable — which keeps two
workspaces from colliding on a case-insensitive filesystem.

Web Locks cannot reach across two dev-server processes, so once-only seeding is
serialized by the shared kernel `O_EXCL` mutation lock instead, one lock
directory per workspace beneath the registry root. The lock is never stolen: a
holder that dies leaves the file behind and every later seed of that workspace
fails closed until a human verifies no writer is running. Capture is unchanged
— token → read → token, three attempts — because `WorkspaceToken` already
admits the filesystem's generation values.

## What the browser keeps

Every authored record, workspace snapshot, precondition and digest lives in
project files behind the file-provider protocol. `localStorage` holds only what
belongs to one browser:

| Kept | Key | Owner |
| --- | --- | --- |
| Theme | `zudo-composer-theme` | `src/theme/theme.ts` |
| Closed demo notice | `zudo-composer:demo-notice-dismissed` | `src/app/demo-notice.tsx` |
| Unsaved text of an Entry | `zudo-composer:entry-draft:<site>:<entry>` | `src/app/studio/entry-drafts.ts` |
| Order of the Content types | `zudo-composer:type-order:<site>` | `src/app/studio/type-order.ts` |
| Marks on pages and requested changes | `zudo-composer:structure-marks:<site>`, `zudo-composer:structure-changes:<site>` | `src/app/studio/map` |
| Small map and field ids shown or not | `zudo-composer:show-small-map`, `zudo-composer:show-entry-ids` | `src/app/studio/studio-state.ts` |
| Which AI proposal is open | `zudo-composer.content-ai.<entry>` | `src/features/content/ai-session.ts` |
| Assets as grid or list | `zudo-composer.assets.view` | `src/app/studio/assets/assets-state.ts` |

These rules hold for all of them:

1. The value never enters authored data, a workspace snapshot, a precondition or a
   digest. Unsaved text does so only through **Save draft**.
2. The editor works without storage. Only unsaved text is lost with it, so the
   editor then warns before the tab closes.
3. Every read and write is wrapped in `try`/`catch` (privacy modes, sandboxed
   documents).
4. Keys start with `zudo-composer`.

`scripts/check-headless-boundary.mjs` enforces the other side: no `localStorage`,
`sessionStorage` or IndexedDB global may appear under the domain storage trees,
`src/site-project`, `src/shared`, `server`, `plugins`, or in the workspace storage,
seeding, snapshot and provider-integration modules of `src/app`.

The `BroadcastChannel` refresh-hint bus in `src/shared/persistence-generation.ts`
is not storage and is unaffected.
