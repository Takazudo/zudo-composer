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
