This is an independent host renderer, outside Composer's package/workspace graph.
The consumer runner supplies its package identities, exact lock and durable
`src/snapshot.json`; it copies this directory into a fresh host directory.
No renderer source imports the Composer checkout or a sibling host project.

`src/project.ts` is the host's pure saved-snapshot projection. Its approved
route, linked layout, outlet, component and field mapping are authored once.
The service receives `projectHostedContent` as its `project` option, so a Worker
can prepare each new saved snapshot without compiling source. The page mapping
reads `content-filesystem/page/home`; the Content-owned `questions` reference
list determines FAQ membership/order. Newly created draft FAQ Entries appear
without a publication-only filter. Images resolve only through the supplied
approved version/checksum catalog.

`src/OfferPage.tsx` owns the actual zudo-react component and approved layout. Notes use host-only pinned `marked@16.3.0` and the SDK `rawHtml` element API to render headings, bold and safe links. The host rejects raw HTML, unsafe link schemes and Markdown images; approved images remain separate Content asset fields. Composer receives only the Markdown source string and never imports this parser or ProseMd.
The ZFB visitor route and the real `@takazudo/zudo-sg` story/registry route both
import this exact module and consume the same immutable snapshot projection.
The styleguide fixture is a host-owned catalog route using the engine's public
registry and `Story` contract. It does not exercise the optional full zudo-doc
catalog chrome. Visitor CSS is host owned.

From the generated renderer host directory:

```sh
pnpm exec zfb build
node scripts/verify-static.mjs
node scripts/verify-markdown.mjs
```

Build commands must run through the environment's heavy guard. The static check
executes actual emitted HTML assertions and never uses a live publication
provider.

The independent consumer also runs `node publication-render-proof.mjs ARTIFACTS`
from its package root through the heavy guard. This exercises two successive
publications for both an existing field and a newly created FAQ Entry through a
persisted local synthetic export sink. It renders the original immutable A and
B candidates separately with real ZFB and the registered SG story, verifies the
complete FAQ order and asset pin, and retains each static directory plus its
snapshot. It never calls a live publisher or claims a deployment.
