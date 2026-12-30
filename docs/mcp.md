# Local saved-state MCP

Run `zudo-composer mcp` in a trusted project directory using the installed Node
24 runtime. The command loads the project's regular `composer.mcp.mjs` file.
The host module executes as trusted local code. Inspect it before starting the
process. Reserve stdout for protocol messages. Do not log credentials or site
data. A tool cannot change the directory or select another module.

## Remote MCP behind team sign-in

This page covers the local stdio MCP. The remote MCP
(`zudo-composer/hosted-content/mcp`) can be protected with OAuth 2.1 bearer
tokens from [hosted teams](./hosted-teams.md#app-access-oauth-21): a member
consents to a registered client for one project, `read` unlocks the read tools
and `propose` the proposal tools, and every call rechecks the token, its scope
and the member's current role. Cookies are ignored on `/mcp`. See
[headless-api.md](./headless-api.md) for the reference host.

## Read profile

The host exports two functions and an optional preview service.

- `authorize()` checks current membership, expiration and revocation. It returns
  `active`, `profile: "read"`, `workspaceId`, `principal`, `grantId`,
  `permissionRevision` and `expiresAt` (an ISO timestamp or null). Supply
  `previewOrigin` only for a private loopback renderer. Keep grant IDs opaque.
- `read(grant)` returns an immutable, already authorized saved projection.
  Bind the same workspace, principal, grant and permission revision. Supply
  `site`, an opaque `revision`, `pages`, `models`, `entries`, `assets` and
  `assetUsage`. Use the rows described by the tool schemas. Page rows include
  their full location list before pagination. Entry rows include their impact.
  Remove forbidden names, labels, values, references and counts at the provider
  boundary. Report partial coverage if any dependencies remain unresolved.
- `preview(grant, input)` may render a permitted saved page. Verify the revision
  and recheck access when serving its private link. Return the exact revision,
  path, render ID, preview URL, expiry and issues. Never redirect to a newer
  draft. Links expire within 15 minutes and must omit credentials, query and
  fragment. Screenshots are unsupported by this profile.

Initialize the connection, send `notifications/initialized`, then discover
`tools/list`. Use `composer_guide` to obtain the saved revision. Subsequent
reads require `source: { revision }`. Keep the filter and page size identical
between cursor requests. A changed permission revision requires a new session.
The adapter rejects drafts and mutation tools even when called directly.

## Projecting an installed capture

`projectSavedRead` from `zudo-composer/authoring` compiles an immutable capture
and uses Composer’s occurrence index. Supply the snapshot, installed pack,
pack identity and renderer identity as the first argument. The second is a
`SavedReadPolicy` bound to the current grant. List permitted paths with safe
labels, model and record IDs, scalar field IDs and exact asset versions. Use
`labelFieldId` and `detailFieldId` to distinguish records using visible fields.
A page grant exposes component structure. Exclude a page if that is sensitive.

By default the helper omits references and nested fields. It reports partial coverage for
body locations and unknown coverage for assets. No empty result authorizes
deletion. The host must resolve its own metadata capabilities and private
preview service before offering them.

## Experimental local proposals

A host opts in with a draft-profile grant and a trusted `drafts` export.
Its `directory` must be an operator-owned private directory (0700) outside
the application, repository, public output and any synchronized folders.
The synchronous `current()` callback must read the live grant during the
transaction. The async `authorize()` must agree with it. Rotate the permission
revision on every scope change. Use one grant per principal and workspace.
The host supplies an authenticated loopback review route at
`/review/<draftId>` on the preview origin. The ID carries no authorization.
The review page shows text values as text and an image use as a thumbnail
with its file name, type, size, alt text and version. Only a permitted
managed version of up to 256 KB (PNG, JPEG, GIF or WebP) is inlined as a
`data:` image; staged uploads never are. After Accept or Reject, the page
shows the decision without source-changed warnings.

The optional async `decode(bytes, { limitInputPixels })` must fully decode one
image within the limit and return format, width, height and page count.
Omitting it removes upload from discovery and denies direct calls. Uploads
are private proposal data. The host owns directory retention and secure
disposal. Successful store transactions prune expired rows.

This increment supports whole editable fields on existing entries, up to 20
changes. Keep unsupported fields read-only. Nested paths are unsupported. Only the authenticated local editor can accept or reject a proposal. The adapter
cannot approve, publish or promote staged files. Keep the profile disabled
on hosts without authenticated review. Existing saved reads remain available.

Creation requires an eligible list with editable schema fields and a pure
`proposeId(change, revision, pendingCreations)` policy. It must verify
provider membership, capacity, placement and ID availability against
the complete source, returning a proposed record ID or null without
reserving anything in canonical storage. Check these conditions again at
review. A metadata proposal requires a scoped page descriptor and a
`metadata(path, revision)` callback supplying the exact templateId, owner,
source policy and permitted assets for the same snapshot. Both callbacks
are synchronous. Composer resolves title parts through its metadata helper
and rejects duplicate edits to the same qualified field within a patch.

## Opting into project authoring

An operator can grant one project the `project-authoring` preset. Issue a
fresh draft grant and permission revision. Set `preset: "project-authoring"`
on the grant, the saved read policy and the native review binding. Existing
connectors keep their current scope. Never infer a grant from an open tab or
an agent-supplied project ID.

The host derives permitted pages, records, field IDs and exact asset
references from its project policy. There is no consent prompt per field.
Keep internal fields outside that projection. List visible fields that the
agent cannot propose in `readOnlyFieldIds` on the model. Include only
safe labels. Return a fresh projection on each read and rotate the
permission revision when access changes.

For metadata, supply a page's `metadata` declaration with a qualified
`owner`, `templateId`, `titleSuffix` and `fields` mapping each editable
input to its real field ID. Supply the matching template through
`drafts.metadata`. Pass only validated seven-field pins internally to
the resolver. Use `reviewPaths` and `reviewMetadata` for the editor's
independent route scope. Body and head locations are partial. Unknown
coverage cannot establish absence.

Use `composer_assets_list` with a query or exact asset reference.
Only a selectable, approved version can replace an image. An authorized
older version can still identify a current use. `composer_entry_get`
returns an image's exact reference and local alt, null for an unset
field, or `{"state":"withheld"}` when the version cannot be disclosed.
Do not replace withheld values. Look up locations with `composer_usage_get`.

Send one `entry.update` field in `composer_draft_patch` to change a use.
The following example assumes a trusted client has already selected
a row and read the entry's generation.

```js
const change = {
  kind: "entry.update",
  entry: row.record.entry,
  expectedEntryGeneration: row.record.generation,
  fields: [{ fieldId: "copy-cover", op: "set", value: { asset: selected.asset, alt: "" } }],
}
```

Only providerId, assetId and versionId belong in the asset reference.
Omit alt to retain the existing text. An explicit empty string remains
empty. The host preserves local captions and decoration. Use
`metadata.update` with the same three-key reference for a declared
`ogImage`. Replacing an image is a single-use operation. Staged bytes,
multiple records and mixed image changes cannot be applied together.

Configure the authenticated editor's `permits` for fields and
`permitsVersion(actor, draftId, ref)` for each managed version. Require
both the originating grant and the editor's current permissions.
`permitsImage` is separately reserved for inspecting staged uploads.
A stale revision or generation requires a fresh proposal. Recover a
lost acknowledgement with `composer_receipt_get` and the original key.
Only `commit_uncertain` (recovery `check_receipt`) means a write may have
happened. When the host's `read()` or another step fails before the
proposal store is touched, the call returns `unsupported` with recovery
`stop`, and the adapter writes one line to stderr naming the tool and the
error (local paths replaced with `<path>`). Stdout stays protocol-only.

A host offering `composer_preview` renders saved pages or accepts a
third argument containing authorized draft differences. Render on a
private copy. Echo the exact draftId and generation along with the
base revision and saved-preview response fields. Refuse unsupported
inputs. Bind link access to the same project, actor, permissions and
revision until expiry. The adapter checks the grant and generation
again after rendering. Omit the preview callback to hide this capability
for the preset. There are no MCP approval or publication tools.

## Hosted editor workspace

For an opt-in remote resource over the editor's saved drafts, see
[Hosted authoring](hosted-authoring.md#opt-in-mcp-authoring) and
[authoring client registration](hosted-teams.md#authoring-apps).
A legacy hosted proposal or grant cannot authorize a workspace write.
