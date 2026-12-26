# Stylesheet architecture

Three separate CSS graphs share this tree, kept apart by document rather than
by namespace: the component pack and the editor declare the same `--color-*`
names, and a themeset is interchangeable and untrusted, so one merged sheet can
never be safe. A build-time `pnpm styles:isolation` gate, part of `pnpm check`,
fails the build if editor CSS reaches a preview or site document.

**Editor chrome.** `src/style.css` is the global entry, loaded by
`src/app/opening.tsx` for every authoring route. It imports `base.css`, which
imports `styles/app-tokens.css`, the one place where the editor's colors and
frame sizes are declared. The editor writes plain CSS
rules and no utility classes: Tailwind only compiles the pack's utilities, for
the documents that show the pack. The editor document never loads the host's
styles entry (`virtual:zudo-composer-host-styles`): the editor has to look the
same on every host, and one host's unlayered rules are enough to change the
weight of every heading in it. What a host styles is shown in documents of its
own, the page previews and the Markdown field's formatted view
(`/composer/preview`).

The chrome owns its reset. `src/chrome-reset.css` imports Tailwind preflight
into `layer(zc-chrome-preflight)` and is the first sheet of all: `src/App.tsx`
imports `app/opening.tsx` before anything else, so every other chrome rule sits
above it. It is an editor-document sheet like the others and
`pnpm styles:isolation` keeps it out of preview and visitor documents.

`app/frame/frame.css` holds the element defaults of the editor's surfaces under
`.cms-ui`, wrapped in `:where()` so any class outranks them, and the frame
itself. Every other sheet is imported by the module that renders it, so a part
of the editor and its CSS move together: the screens in `app/studio/`, the
search in `app/search/`, the field controls in `features/content/` and the image
picker in `features/assets/`. The barrels of the shared controls,
`components/ui/index.ts` and `components/overlay/index.ts`, carry theirs.

The sizes, colors and spacing come from an approved design.
`tests/browser/source-design.pw.ts` compares the running editor with it in both
themes and at eight window sizes, so a changed number fails there; see
[Editor design](../../docs/workspace-design.md).

**Formatted text.** `/composer/preview` is a same-origin frame whose entry
(`features/composer/preview/preview-entry.ts`) imports the host's styles entry
plus `features/composer/preview/preview.css`, and nothing of the editor chrome
sheet: `app-tokens.css` redeclares the same `--color-*` names the pack declares
and would repaint the text in the editor palette. `preview.css` only sets the
space around the text; the pack's Markdown component and the host style it.

**Visitor documents.** `/site` and `/website-preview` open as their own
document, mounted by `features/delivery/visitor-entry.ts`, which imports the
host's styles entry plus `features/delivery/visitor.css` — the same shape the
published static site ships, and none of the editor chrome sheet. The only
tool-owned UI inside that document is the preview strip
(`features/delivery/preview-strip.tsx`): it renders into an open Shadow DOM
with `all: initial` and its own sheet
(`features/delivery/preview-strip.css`), reading only `--zc-strip-*` tokens it
declares itself, so neither the host sheet nor the pack can style it.

Editor classes use a `cms-` or `sg-` prefix; the public delivery surface uses
`site-delivery`. Prefixes keep authored names apart from a host's classes and
from the utilities generated for its pack.

`scripts/check-class-names.mjs` is the class gate: tests may not name dead
classes, and TSX may not write numeric spacing utilities, which generate no CSS
in the editor.
