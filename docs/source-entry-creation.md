# Adding Entries in a source-owned project

Page templates, page structure and components stay in source code, but the
author can add Entries to the collections those pages list. Choose the type in
Content, or the list on a page in Sitemap, and select **Add entry**. Composer
starts the new Entry in the same group as the Entries beside it and gives it
the next number, so it appears where you are working. Nothing is written until
you save the draft.

`openSiteProjectSource`, which `zudo-composer dev` uses, allows this for every
collection:

- A collection may hold as many Entries as its longest unfiltered list shows.
  A list with conditions, or one that only pins certain Entries, does not limit
  it.
- An Entry that no list takes is kept and marked **Needs attention**. It shows
  on the site once its values match a list, or once source code places it.
- A collection whose Entries hold the title and description of one page each
  (a `pageMetadata` row with a `recordId`) is left out. Such an Entry comes with
  its page, and only source code adds a page.

A host that starts the server itself through `startComposerDevServer` passes the
same map as `sourceContent.createLimits`, next to the reviewed policy, the
approved fingerprint and the recovery callback. `sourceCreationLimits(project,
pageMetadata)` from `zudo-composer/authoring` computes it, and
`createLimits: { notes: 50 }` allows at most 50 current notes, counting every
lifecycle state. The author cannot add to a model that is missing from the map.
Singles and other providers never allow it.

The server compares the workspace with its reviewed structure, checks the Entry
ID and the limit, and commits against the current Content token. Removing a limit
stops new Entries after a server restart. Existing records and their history stay.
