# Source-authority browser host

`scripts/run-host-browser.mjs` builds this variant of the disposable host for
every installed-host browser spec (`tests/browser/source-*.pw.ts`). It starts
from `fixtures/host`, then

- sets `authoringAuthority: "source"`, `nativeEditing` and a `hostDocument`
  renderer (`renderer.mjs`), so `/sitemapper`, `/composer` and the page view
  render the read-only source structure with its saved page preview;
- points `styles` at `base.css`, a pack-level entry with **no preflight** and
  one host-declared cascade layer, so the lane proves the editor chrome's own
  reset and that it stays below every host layer (#1106);
- produces the CMS with `seed --ready-workspace` instead of activating a
  release.

Because the host keeps its root `site-project.json`, `zudo-composer dev` opens
the generic SiteProject source binding, so Content saves go through the
reviewed source path. The four `packages/demo-*` hosts use the same source
authority with real pack-rendered previews (`docs/demo-sites/README.md`); this
fixture stays the minimal shell for the `source-*` browser specs.
