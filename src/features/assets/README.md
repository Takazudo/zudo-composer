# Files in the editor

What the editor knows about a project's files, apart from the Assets screen
itself, which is `src/app/studio/assets`. The image and file fields of Content
use the same modules.

- `library.ts` reads the configured Assets provider and changes it. Changes run
  one after another, each against the revision that was read, and the library is
  read again after each. A refused change says why in words an author can act on.
- When nobody knows whether a change was saved, nothing else is written until
  `check()` has looked. A storage repair the provider asks for is not bypassed.
- A replacement keeps the file's id and all its earlier versions. Assets then
  saves the new version into every Entry field that named the replaced one. An
  older version, and a version written into a text or into source code, stays as
  it was chosen. The Trash keeps the record and its bytes.
- A file goes to the Trash only when a complete reading of the saved project finds
  no use of it, and the project is checked again right before each write. The
  server decides once more for the files the site's source code names. Content and
  Assets are separate stores, so this is not one transaction.
- `files.ts` puts the library's files and the host's own `public` files into one
  list. The host's files belong to its source code: they can be looked at,
  downloaded and used, never changed here.
- `transfer.ts` takes such a file into the library when Content uses it. A file
  with the same bytes is reused instead of uploaded twice.
- `asset-picker.tsx` hands a typed `ContentAssetUse` to the field that opened it
  as soon as a file is chosen or uploaded. The field owns the value. Alternative
  text, caption and labels belong to that use, not to the file's note.

An absent provider leaves Assets unavailable; there is never a sample library in
its place.

`tests/browser/source-assets.pw.ts` proves the screen with real files in a
disposable host project.
