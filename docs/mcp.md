# Local saved-state MCP

Run `zudo-composer mcp` in a trusted project directory using the installed Node
24 runtime. The command loads the project's regular `composer.mcp.mjs` file.
The host module executes as trusted local code. Inspect it before starting the
process. Reserve stdout for protocol messages. Do not log credentials or site
data. A tool cannot change the directory or select another module.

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

The helper omits references and nested fields. It reports partial coverage for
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

The optional async `decode(bytes, { limitInputPixels })` must fully decode one
image within the limit and return format, width, height and page count.
Omitting it removes upload from discovery and denies direct calls. Uploads
are private proposal data. The host owns directory retention and secure
disposal. Successful store transactions prune expired rows.

This increment supports whole editable fields on existing entries, up to 20
changes. Keep unsupported fields read-only. Nested paths, draft rendering and human acceptance are still pending. The adapter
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
