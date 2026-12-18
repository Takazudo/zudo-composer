# Source-authority browser host

`scripts/run-host-browser.mjs` builds this variant of the disposable host for
every `tests/browser/source-*.pw.ts` spec. It starts from `fixtures/host`, then

- sets `authoringAuthority: "source"`, `nativeEditing` and a `hostDocument`
  renderer (`renderer.mjs`), so `/sitemapper`, `/composer` and the page view
  render the read-only source structure with its saved page preview;
- points `styles` at `base.css`, a pack-level entry with **no preflight** and
  one host-declared cascade layer, so the lane proves the editor chrome's own
  reset and that it stays below every host layer (#1106);
- produces the CMS with `seed --ready-workspace` instead of activating a
  release.

No Composer host in this repository uses source authority otherwise, so this is
the only browser coverage of that shell (#1107).
