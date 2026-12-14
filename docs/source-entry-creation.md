# Creating a draft in a source-owned project

A host can opt an existing local collection into creation through
`startComposerDevServer`. Supply `createLimits` alongside the reviewed
policy, approved fingerprint and recovery callback in `sourceContent`.
For example, `createLimits: { notes: 50 }` permits at most 50 current
entries in the local notes model, counting all lifecycle states.

Only opt in collections that permit a blank draft without a separate
membership transaction. Leave models with provider-managed placement or
other restrictions out of this map. Omitted models, singletons, invalid
limits and other providers cannot use this operation.

Choose the model in Content and select **Add entry**. Composer writes an
empty draft with a new identity. Fill in the fields in the entry editor.
A new draft may be outside a particular page query until its values,
publication state and sort position meet the source rules.

The server compares the current workspace with its reviewed structure,
checks the entry ID and capacity, and commits against the captured content
token. A conflict requires reloading the list. If the response is lost,
inspect the model for the original ID before creating another entry.
Removing the limit disables new creation after server restart. It leaves
existing records and history intact.
