# Trusted host document renderer

A host draws its own pages in the editor. It names one trusted module, and the
editor shows what that module returns as the live preview. Hosts whose components
use zudo-react need no renderer of their own: see [Pack-rendered hosts](#pack-rendered-hosts).

```ts
hostDocument: {
  module: "my-site/renderer",
  rendererId: "my-site-production",
  rendererVersion: "1",
  capabilities: { version: 1, preview: "overlay", occurrences: true, metadata: true },
},
nativeEditing: { source: "workspace" },
```

The module is installed host code, exported through the host's own `exports` or a
package. Model responses cannot select it or supply HTML. What else `hostDocument`
can declare is in [names and order](structural-authoring.md#names-and-order) and
[metadata](source-metadata.md).

## What `renderDocument` gets and returns

The module exports `renderDocument(input)`, which returns one complete HTML
document. Use the same production page renderer and stylesheets as the static
build, and read nothing but the input: working files could already hold a later
draft.

| Input | Meaning |
| --- | --- |
| `purpose` | `"preview"` in the editor, `"visitor"` for the site itself |
| `route` | The compiled page |
| `project` | The site it was compiled from, with the edits the page should show |
| `targets` | What the page is made of: one item for each rendered component, with its `renderedNodeId` and owner |
| `assetPins` | The exact file versions this page may use |
| `identity` | Workspace, revision, page, component pack and renderer |

In a preview, put `data-composer-target="<renderedNodeId>"` on the elements a
component already draws. The marks are how a click on the page opens the right field,
how a list row points at its place, and how Structure outlines a component. Do not add
wrapper elements for them; a component that draws several elements may mark each of
them. Leave the marks out for visitors.

A preview also draws work in progress. An Entry may lack a title, a description or an
image, and an image may be named without a version. Draw the page with what is there and
keep strict checks for `purpose: "visitor"`.

## The live preview

The editor asks for a page together with the Entries whose values differ from the saved
ones. Unsaved text therefore shows on the real page within moments, and nothing is
written for it. `capabilities.preview: "overlay"` says that the renderer draws such
Entries from its input alone. With `"saved"`, or without `capabilities`, the page shows
saved Entries only, and the editor says so.

- The document runs in a frame of its own under the page's address, with the host's
  scripts and styles. A further edit changes the page in place; only when that is not
  possible does the page load again, at the same scroll position.
- A link to another page of the site opens that page in the editor. External links and
  forms are switched off, and a click on one says so.
- A page that cannot be drawn says so and offers no editing until it can.
- The formatted view of a Markdown field is not a page: it shows the text with the
  host's `styles` entry alone. Import the site's text styles and fonts there.
- Renderer source is read once. After changing it, restart the authoring server.
- `/website-preview` and `/site` are not available for these hosts and say so. Look at
  released pages in the host's own static build.

Set `hostDocument.jsxImportSource` to the JSX runtime of the host's framework when its
renderer imports TSX. The default is `@takazudo/zfb/zudo-react`. The renderer runs in a
module graph of its own, so this does not touch Composer's interface or the component
pack.

## Pack-rendered hosts

A host whose pages are rendered by its own zudo-react component pack does not
need to write a renderer. `zudo-composer/host-document` server-renders the
compiled route with that pack, the way static delivery renders it, and marks
the first element of every target in preview output. It adds no wrapper
elements, and visitor output has no marks.

```ts
// host-document.ts, exported as "my-site/host-document"
import { createPackDocumentRenderer } from "zudo-composer/host-document";
import { componentPack } from "my-site/components";
import { pageMetadata, site } from "./page-metadata";

export const { renderDocument } = createPackDocumentRenderer({
  pack: componentPack,
  stylesheets: ["/styles/base.css"],
  site, pageMetadata,
});
```

`stylesheets` are root-relative URLs. The editor serves the host's `styles`
entry from its root, so naming that entry is enough. `site` and `pageMetadata` are the
declarations of [`hostDocument`](source-metadata.md); without them the title is the page
name followed by `siteName`, which defaults to the project's name. `lang` defaults to
`en`. Client-only behaviour (for example a cart store) is not hydrated in the preview.

## Source binding for a generated SiteProject

When a source-authority host with a `hostDocument` keeps a generated root
`site-project.json`, `zudo-composer dev` opens a Content binding for it with no
start script. That JSON is the reviewed structure policy, and the selected saved
workspace is its workspace. The editor starts only when the workspace differs
from the policy in Content values alone. Otherwise it stops with the drifted
records; regenerate the workspace from source. How many Entries an author may
add is in [Adding Entries](source-entry-creation.md). A host with its own
structure source (Pinsel) passes `sourceContent` to `startComposerDevServer`
instead. Custom start scripts can reuse the same binding through
`openSiteProjectSource` from `zudo-composer/authoring`.

Every save asks the binding's `recovery` callback twice whether an interrupted
edit is pending. A host with its own binding answers with
`authoringWorkspaceRecovery({ composerConfig, workspaceId })` from
`zudo-composer/authoring`. It completes a page edit that stopped halfway, returns
`"unknown"` unless `workspaceId` is the selected ready workspace with all its
stores, and throws `authoring-busy` while another writer is in the middle of such
an edit. It reads no records, because the save captures and checks the whole
workspace itself. Capturing it once more in the callback only makes saves slow.

## Offline rendering of an approved capture

Use one trusted host renderer for preview and visitor output. Its input carries
`purpose` set to `"preview"` or `"visitor"`. Add selectable target attributes
only in preview. Render both modes from the supplied route and project. Reading
working files inside the renderer could substitute a later draft.

After the editor stops, retain the reviewed capture and its approval digest
separately. Load the same host module and independently resolve its renderer
and pack identities. Pass those identities to the installed build API.

```ts
import { renderReviewedHostSite } from "zudo-composer/site-build";

const site = await renderReviewedHostSite({
  snapshot, approvedDigest, host, pack, packIdentity, renderer,
});
```

The call verifies the capture, renderer identity, component pack and locked
bytes before returning documents and asset files in memory. The host owns the
trusted module binding, output paths and offline artifact verification. This
call grants no approval and performs no activation or deployment. Keep a newer
working capture separate. If the approval is stale or a version is missing,
stop and request a fresh review.
