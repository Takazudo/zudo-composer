# Structural authoring and host ownership

Composer is a reusable authoring product. Pinsel is the acceptance consumer for
[full adoption](https://github.com/zudolab/pinsel/issues/51). A generic feature is
not accepted for that effort until an independent immutable install uses it in
Pinsel's real scenario. The component contract establishes schema compatibility;
it does not establish rendering compatibility between zudo-react and another runtime.

## Primary model

Page templates, page structure, components and Content rules are host code. Composer
shows them read-only and edits only data: Content values and Assets. The page an author
sees while editing is drawn by the host's own renderer. The `workspace` authority was
removed ([#1141](https://github.com/Takazudo/zudo-composer/issues/1141)): a structural
change is a reviewed code change
([#1139](https://github.com/Takazudo/zudo-composer/issues/1139),
[#1127](https://github.com/Takazudo/zudo-composer/issues/1127)). Authors write down what
they want changed on the map, as requests that are copied as text.

Tools can still insert a paragraph, list, image or table into an isolated page of a host
that declares `nativeEditing`, through the CLI described in
[native editing](native-editing.md). The editor itself never does.

## Ownership before editing

A Sitemap describes route-backed pages and hierarchy. Internal compositions,
patterns, and Mapping fragments are not additional public pages. A semantic
component instance has an ID independent of order, typed fields, and named slots
with constraints. Its parent owns arrangement and slot order; the child owns its
supported content and presentation properties. Decorative wrappers do not need
to become prominent authoring nodes.

Content records own shared values. A placement references those records through
Mapping; it must not silently copy a bound value to Composition props. Show the
source record and affected uses when editing a shared value. A live reference and
a detached pattern copy have different semantics and must be distinguishable.
Identify selections by provider, composition record and canonical node ID, using
materialization provenance for repeated rendered nodes. A node ID alone is not
globally unique. Route and positional context belong to the trusted host renderer.

See [Mapping entry identity and explicit pins](mapping-entry-identity.md) for
read-only record identity bindings and strict pinned selection semantics.
[Lists that follow references](mapping-reference-queries.md) describes lists that take
what refers to one Entry, and lists that stand inside the Entries of another list.

## Names and order

A pack names its components for developers. Four settings under `hostDocument` say how
an author should read them. They change names and order only: what a component owns, where
it sits and what may be edited stay as the source says.

```ts
hostDocument: {
  // …
  componentPresentation: {
    "site.section": { name: "Section", labelProp: "title", heading: true },
    "site.course-list": { place: "Courses" },
    "site.price-cards": { place: "Prices", propPlaces: { note: "Under the prices" } },
    "site.text-link": { name: "Link", place: "{section} link" },
    "site.stack": { transparent: true },
  },
  entryPresentation: {
    course: { title: "name", subtitle: "price" },
    year: { title: "label", subtitle: "{count} results" },
  },
  typeOrder: ["page-copy", "course", "course-step", "year"],
  listOrder: { lessons: ["course", "course-step"] },
},
```

**`componentPresentation`**, by component id:

| Key | Meaning |
| --- | --- |
| `name` | What the component is called, in place of the pack's title |
| `place` | What the spot on the page where it stands is called. `{section}` stands for the name of the section around it |
| `propPlaces` | By prop, what the spot of one of its texts is called |
| `labelProp` | The text prop that names one use of it, such as the title of a section |
| `heading` | Its label also names what follows it in the same slot, up to the next heading. Needs `labelProp` |
| `transparent` | It only arranges what it holds, so nothing is named after it and Structure leaves it out |

The places an Entry shows in ("Our courses", "Hero") get their names from these. A `place`
with a `labelProp` reads as both, such as "Heading · Our courses". Without a `place`, a
component goes by the heading above it or the section around it. Structure gives every
`place` a card of its own; one named after its `{section}` follows the sections of the page.
Leave `labelProp` out where the text only repeats the title of the page. Unknown components,
unknown props and a `labelProp` that holds no text are refused at startup.

**`entryPresentation`**, by Content type id, says what names an Entry in lists: `title` is
the key of a field, `subtitle` the key of a field or a sentence with field keys in braces.
Left out, the first text fields do it.

**`typeOrder`** lists the ids of the Content types in the order authors know them. The
sidebar and the Content list start in this order, and the types left out follow.

**`listOrder`**, by sitemap page id, names the Content types whose lists come first on that
page. The others follow in the order the page shows them.

A list goes by the number field with the key `order`, unless its rules sort by something
else. A type reads as one part of the site instead of a list when its model says so, or
when it holds one Entry and every rule on it takes a single Entry without a condition or a
sort.

## The live preview

The preview is the page itself: the host's renderer draws it with whatever is being typed,
and nothing is written for it. What the renderer gets, what it must mark, and what the
preview does with links, scripts and errors is in
[the renderer's contract](host-document-renderer.md).

- **Draft** shows the saved values with the unsaved ones on top. **Original** shows what
  the site publishes now, for hosts that can tell.
- An Entry need not be complete to be shown. A new one joins its lists at once, and each of
  its empty text fields shows the name of the field until something is typed. Building a
  release stays strict.
- An Entry that no rule takes is kept, marked **Needs attention**, and shown nowhere.
- The places an Entry shows in come from the Content rules, never from names or guesses,
  so a shared value lists every page it changes. What a host's renderer reads on its own,
  without a rule or a metadata declaration, cannot be found this way.

When another browser or process saves something, open editors read it and keep the unsaved
text on top. If the same field changed in both, the author chooses between the two texts.

## Native authority and capture

A host explicitly selects native workspace authority. Generated build artifacts
must neither make that workspace read-only nor reseed it during startup.
Initialization imports Composition, Content, Mapping and Sitemap into staged
native filesystem stores. It is not a transaction across all four domains and
is not a hybrid D1 Content/filesystem structure adapter. A failed stage cannot be
represented as an activated complete workspace.

A reviewable capture must bind workspace/schema identity, all four domains,
component and renderer identity, and referenced Assets. Reuse durable mutation
tokens and session coordination. Flush or refuse unsaved editor sessions; verify
a common stable read interval, refuse or retry changed state, and build from the
reviewed immutable capture rather than recapturing current state. Snapshot A must
remain buildable after later draft B without changing B. Do not expose private
storage paths or require hosts to assemble snapshots through unrelated reads.

A saved unassigned Sitemap page can be captured and reopened before its source
is chosen. Capture retains that exact unassigned node; it does not declare the
workspace render-ready. Assets inspection still covers every saved Content entry,
Composition and component default, plus all materialized routes. The only tolerated
source exception during authoring capture is an `unassigned-page` for an actual
unassigned node in the active Sitemap: that node has no source to materialize.
A new blank-slug child inherits its parent's path. Capture can tolerate the
resulting collision group only when every participant is such an unassigned
placeholder or the one successfully materialized assigned destination at that
exact path. Multiple assigned destinations remain blocked, including expanded
Mapping entries sharing one Sitemap node ID. No route or node is removed from
the captured project, and ordinary compiler collision diagnostics are unchanged.
Unknown managed references, missing/corrupt Assets, other route errors and changed
state still refuse capture. Release compilation, exact snapshot build and Assets
trash inspection keep their strict completeness rules, with one exception: trash
inspection accepts an Entry that lacks required values or an address, because
everything it uses is in its own values. Assign a source and capture
again before building; never rewrite an earlier incomplete snapshot to make it pass.

For a staged pack/schema migration, `isAuthoringWorkspaceSourceCurrent` from
`zudo-composer/authoring` checks the original snapshot digest, full native source
project and tokens, Assets and prepared public bytes without requiring the new
runtime to match the old renderer identity. Its `pack` is the currently installed
pack used to open inspection; this check does not compile or certify compatibility.
Keep the original writer stopped, check before staging and again before selecting
the staged authority. Refusal leaves the original authority intact. Normal capture,
`isAuthoringWorkspaceSnapshotCurrent` and exact build still require matching pack
and renderer identities. A source check alone is never an activation transaction
or proof that a migrated project renders correctly.

## Host Content value policy

A host can configure `contentValidation: { module: "my-site/content-policy",
id: "my-site-content", version: "1" }` independently of Content-AI availability.
The public package module exports a synchronous `validateContentField` function.
Import `ContentFieldValidationInput`, `ContentPolicyIssue`, or
`ContentValidationModule` as types from `zudo-composer/authoring`.

The callback receives a deeply frozen clone of `{ providerId, model, entry,
field, value, previousValue, purpose }` and returns an array of `{ code, message }`
diagnostics (empty means accepted). The owning store supplies the actual model,
field and provider after built-in schema/reference validation; a value-write
request cannot supply its own schema. Removing an optional value supplies
`undefined`. Required-field completeness remains Composer's existing contract.
Callbacks cannot transform data, perform inference or return promises; thrown,
async or malformed results refuse without a canonical write. Treat the callback
as trusted deterministic host code, not a sandbox for untrusted code.

The editor asks the same callback while an author types and shows each `message`
under its field, so a wrong value is seen before it is saved; a refused save marks
the same fields. Write a message as one sentence for that author, without ids: the
field's label stands above it. `code` is for the host's own tests. A hosted CMS
gets the callback through `providers.validateContentField`
([hosted authoring](hosted-authoring.md#the-apps-providers)).

This is **field-local validation**, not a cross-field or cross-store transaction
API. During writes, only changed values and entries affected by a model schema
change are checked. Do not use unrelated values in the context to implement
cross-field invariants. Model changes remain separately owned schema operations.
Human entry writes, batch transactions, native editorial saves, AI staging and
Apply, and new restore/Undo operations share this policy. AI allowlists continue
to control which fields the model may propose; they do not grant permission to
violate the host value policy. A new Undo restoring a forbidden historical value
refuses and preserves history rather than silently changing the stored revision.

Existing records, revisions, receipts, captures and immutable releases remain
readable. Editorial published-value reads use verified immutable Content data
without requiring the current visitor runtime to match an older release; visitor
rendering retains its strict runtime compatibility check. Explicit
initialization/import can preserve known historical inputs; startup never
rewrites, rejects or reseeds a whole store because of the new policy. Unchanged historical values may remain while unrelated fields are edited.
Before a new publication, all values of the selected published entries are
checked, even if their draft values were imported unchanged. Correct an invalid
selected value explicitly before publishing it. Retained unselected published
entries are not rewritten. Exact rendering of an old capture remains separate
from authorization to publish new content.

Policy source identity includes transitive module dependencies and host config.
It participates in renderer/capture and release toolchain identities, including
caller-supplied release toolchains. A supplied `installedPackDigest` describes the
base pack identity; the Content-policy marker is always derived from the current
host configuration, never accepted from a caller. Native Content-AI proposals also persist that
identity in their rendered-candidate digest; fresh Apply after a policy change
requires another review. Loaded policy source changes require a process restart,
including when another loader is created, because native ESM dependencies can
remain cached. Validation repeats inside the Content writer and before release
stage/activation; it is not an atomic transaction across stores. Already committed
Apply/Undo receipts and already active release retries remain recovery-first.
A fresh activation of an older release with a different policy identity refuses;
retain that release as recovery evidence and review a new candidate explicitly.

## AI uses the same ownership and validation

In-product AI (Content-AI) must receive the current selection, owners, references,
architectural constraints and supported capabilities through its actual provider
context/tool path. This Markdown is development guidance, not proof that a
restricted model receives it. Proposals do not mutate canonical data before
explicit Apply. Human and AI edits use the same validators and owner domains.
Refuse stale proposals, recover lost responses through receipts, and guard Undo
against subsequent edits. Mixed-domain requests require proven atomicity or
separate clearly reviewed operations; never silently apply only half a request.
Unsupported requests must explain the missing capability.

## Local proposal review

Configure `nativeProposalReview` on the source dev server with the private proposal directory and
the original grant binding. Check grant expiry and revocation in `current()`. Resolve an independent
editor session for the exact draft in `editor(request, draftId)`. Possession of the URL or an agent
grant never authenticates the editor.

Grant `permits(actor, entry, fieldIds)` only for fields the editor can inspect and review, including
historical and proposed values. Return only authorized route paths from `reviewPaths(actor, draftId)`.
The default hides all paths. Usage counts cover visible mapped occurrences only and are partial.
For staged media, authorize the exact version in `permitsImage(actor, draftId, asset)`. Without this
permission the entire media proposal is unavailable. The browser receives version metadata only.

A stale proposal can be rejected. Prepare a fresh proposal against the new revision to apply changes.
Only an explicit editor decision can apply a single existing native entry. Creation, multiple owners
and staged media promotion remain unsupported. Removing the review configuration disables this
endpoint without modifying saved entries or proposal receipts.

## Cross-repository acceptance workflow

1. Specify a Pinsel scenario and reproduce the generic limitation.
2. Implement and document the smallest justified generic capability in Composer.
3. Review it, generate public façades, and run focused and current-head gates.
4. The integration manager pins the exact immutable package and contract revisions
   in Pinsel, updates its lockfile and compatibility ledger, and frozen-installs.
5. Verify the same Pinsel scenario through its renderer, persistence, restart and
   exact static output. Independent review follows executable docs without chat.
6. Merge eligible reviewed work under repository policy, confirm integration and
   record actual source/package/workspace/scenario/check evidence in task issues.

The manager owns root manifests, lockfiles, dependency pins and shared public
exports. Parallel workers own disjoint files; shared schema changes are serialized.
Preserve demo regeneration and installed boundary gates. Historical fixtures stay
as historical migration proof while newly authored states use stronger current
contracts. Never weaken a test merely to obtain green CI.

## Data and delivery holds

Composer's clean-break authority covers its own demos, never a consumer's data. Moving
that data needs its exact export and an authorized reachable host: rehearse, fence the
old writer, capture the final revision, stage and validate, then switch one authority.
Keep the original stores, history and snapshots as read-only recovery, and restore the
original authority on failure. An implementation in Composer implies no move of owner data.

Fake providers prove deterministic integration, not authenticated inference. Record
live-provider acceptance that could not run as NOT_RUN with the exact missing
configuration, and preserve the owner's model, effort and service tier. Work in this
repository authorizes no package publication, remote D1 change, domain change or real
inquiry delivery in a consumer.
