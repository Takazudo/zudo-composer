# Disposable hosted demo

`pnpm demo:build-editor <sample|shop|landing|blog|dir>` builds the selected host's
demo editor into `<hostDir>/dist-editor`. Names map explicitly to the four demo
hosts: `sample`, `shop`, `landing` and `blog`; for example, `shop` selects
`packages/demo-webshop`. `pnpm demo:build-editors` discovers the host fleet with
`discoverPackedHosts` and builds each editor one at a time. The matching browser
lane is `pnpm test:browser:demo-editor [sample|shop|landing|blog]`; it serves
prepared editor artifacts on port 4175 and never rebuilds them.
The ordinary `pnpm build`, installed package and local development endpoints keep
their existing behavior. The demo publishes no filesystem APIs or release server.

Each editor bundles its host's `site-project.json`, generated from that host's
`site-project.ts` and `content/`. The build reads and validates it against the
host's pack, injects `virtual:demo-editor-project` into the browser bootstrap,
and derives the manifest's project revision from that same snapshot.
Vite is rooted at the host so dependency and stylesheet resolution follow the
host's config. The builder loads the tool's shared HTML under a host-rooted
module ID; no host `index.html` is required or changed. The deployed demo needs
no filesystem. It never reads an activated local SiteProject or arbitrary host
directories. Mapping, Sitemap and Composition records start from the bundled
project on every load.

What a visitor saves in Content and Assets stays in their browser (IndexedDB): it
survives a reload and shows in every tab. It belongs to one version of the bundled
project and files, so a deploy that changes those starts from its own content
again. "Reset this demo" in the guide brings that content back and removes the
visitor's files. A browser that keeps nothing for a site loses the edits on a
reload, and the demo line then says so. Text that was typed but not saved yet is
kept by the browser, as in the local editor.

Every demo host binds its `site-project.json` source, so the build emits the
source-owned domain configuration (`sourceOwned` plus the host's limits for new
Entries from `sourceCreationLimits`). The editor is the local one: page structure
is read-only, Content and Assets are editable. Content saves go through the same
editorial boundary, backed by the store in the browser, so each save is a
revision with history, compare and restore. The live preview beside the editor
renders the open page in a same-origin frame from this tab's values, unsaved ones
included. Building and activating a release need a local host and are not offered.

The test fixture helper and isolated browser seed lanes use the sample host's JSON.
`pnpm sample:check`, included in `check` and both editor build commands, rejects
duplicate sample files, fixed project imports in the editor, and hand-edited
generated JSON.
`pnpm cms:check` also verifies the studio's derived ready CMS. Regenerate all
hosts with `pnpm cms:regenerate` after changing authored content. The installed
tool's `files` allowlist excludes demo hosts, `src/test`, and `src/hosted-demo`;
repository test runners supply the sample to their disposable hosts explicitly.

The editor reads assets from its host's configured store. The current adapter
in `scripts/hosted-demo/prepare.ts` accepts the demo hosts' active catalogs,
keeps every immutable version for each active record and every active folder
(including empty folders), and verifies record shape, MIME signature, length,
checksum and real file paths. Trash and unreferenced bytes are omitted. The
full per-host asset snapshot and verifier contract is tracked separately in
[issue 611](https://github.com/Takazudo/zudo-composer/issues/611).
Committing assets alone does not publish them: the editor build must export and
deploy the assets. No uploads are sent to a server.

Assets metadata retains the regular canonical `/uploaded-assets/` URLs. The demo's
own files are static files of its site, loaded when a page or tile shows them. A
file that a visitor adds stays in the browser, and the demo-only service worker
hands it to the pages: it holds no data, cache or database, asks the exact
requesting client, with a four-second timeout, and fails closed for an address
that neither the client nor the site knows. The isolated Composer iframe forwards
asset requests only to its matching host. Opening the demo waits at most ten
seconds for the worker. Where a browser allows none, the demo opens without it and
its pages miss only what a visitor added.

`/website-preview` and `/site` are visitor documents. Opened directly, both show
the public bundled sample without what a visitor edited.

Build output includes `demo-editor-manifest.json` with the full **40-character
Git sourceRevision**, the separate **64-character projectSourceRevision**, and
SHA-256 checksums of every final deployable file except the manifest itself.
The `assets` map records every active immutable uploaded version; it has no
fixed asset count. Active folders remain in the bundled snapshot even when
empty, while trashed records and unreferenced bytes stay out. The workspace
baseline is separately computed from canonical SiteProject JSON as a
**64-character SHA-256 project revision**. These are different identities and
must never be substituted for one another.

Verification for the deployment/acceptance lane:

- `pnpm exec vitest run src/hosted-demo scripts/hosted-demo`
- `pnpm demo:build-editors`
- `pnpm test:browser:demo-editor`
- Serve the selected host's `dist-editor` with SPA fallback and correct asset MIME types on HTTPS
  (or loopback for testing), then verify all manifest hashes including `index.html`.
- Check `/`, `/content`, `/composer`, `/assets`, `/website-preview`, `/site` and
  nested site routes at desktop/narrow widths and light/dark themes. Confirm the
  host's images, upload and replace, that a saved edit and an upload are there
  after a reload, and the reset. The browser runner must use the machine-wide
  Playwright guard.
- Run ordinary `pnpm build && pnpm dist:boundary`; ordinary output must contain no
  demo editor seed, Worker, manifest or uploaded demo exports.

Deployment gates must validate this exact artifact before publishing its bytes.

## Thirteen deploy targets, one pipeline

The trusted-run deploy pipeline (`scripts/hosted-demo/deploy.mjs`,
`live-check.mjs` and `scripts/check-hosted-demo.mjs`) deploys thirteen independent
Cloudflare Workers, each on its own custom domain:

| Target key | Worker | cf mode | Domain | Artifact directory | Manifest | CI artifact |
| --- | --- | --- | --- | --- | --- | --- |
| `doc` | `zudo-composer` | `--mode doc` | `zudo-composer.zudolab.dev` | `doc/dist` | `doc-site-manifest.json` | `doc-site-<sha>` |
| `sample-sg` | `zc-sg-sample` | `--mode sample-sg` | `zc-sg-sample.zudolab.dev` | `styleguide/sample/dist` | `doc-site-manifest.json` | `sample-sg-site-<sha>` |
| `shop-sg` | `zc-sg-shop` | `--mode shop-sg` | `zc-sg-shop.zudolab.dev` | `styleguide/shop/dist` | `doc-site-manifest.json` | `shop-sg-site-<sha>` |
| `landing-sg` | `zc-sg-landing` | `--mode landing-sg` | `zc-sg-landing.zudolab.dev` | `styleguide/landing/dist` | `doc-site-manifest.json` | `landing-sg-site-<sha>` |
| `blog-sg` | `zc-sg-blog` | `--mode blog-sg` | `zc-sg-blog.zudolab.dev` | `styleguide/blog/dist` | `doc-site-manifest.json` | `blog-sg-site-<sha>` |
| `sample` | `zc-demo-sample` | `--mode sample` | `zc-demo-sample.zudolab.dev` | `packages/demo-sample/dist-site` | `site-manifest.json` | `demo-site-sample-<sha>` |
| `shop` | `zc-demo-shop` | `--mode shop` | `zc-demo-shop.zudolab.dev` | `packages/demo-webshop/dist-site` | `site-manifest.json` | `demo-site-shop-<sha>` |
| `landing` | `zc-demo-landing` | `--mode landing` | `zc-demo-landing.zudolab.dev` | `packages/demo-landing/dist-site` | `site-manifest.json` | `demo-site-landing-<sha>` |
| `blog` | `zc-demo-blog` | `--mode blog` | `zc-demo-blog.zudolab.dev` | `packages/demo-blog/dist-site` | `site-manifest.json` | `demo-site-blog-<sha>` |
| `sample-editor` | `zc-demo-sample-editor` | `--mode sample-editor` | `zc-demo-sample-editor.zudolab.dev` | `packages/demo-sample/dist-editor` | `demo-editor-manifest.json` | `demo-editor-sample-<sha>` |
| `shop-editor` | `zc-demo-shop-editor` | `--mode shop-editor` | `zc-demo-shop-editor.zudolab.dev` | `packages/demo-webshop/dist-editor` | `demo-editor-manifest.json` | `demo-editor-shop-<sha>` |
| `landing-editor` | `zc-demo-landing-editor` | `--mode landing-editor` | `zc-demo-landing-editor.zudolab.dev` | `packages/demo-landing/dist-editor` | `demo-editor-manifest.json` | `demo-editor-landing-<sha>` |
| `blog-editor` | `zc-demo-blog-editor` | `--mode blog-editor` | `zc-demo-blog-editor.zudolab.dev` | `packages/demo-blog/dist-editor` | `demo-editor-manifest.json` | `demo-editor-blog-<sha>` |

`scripts/hosted-demo/targets.mjs` is the single place naming these thirteen rows
and each target's artifact-verification shape. The `doc` target verifies
`doc/dist` against the documentation manifest contract above. The `sample-sg`
target verifies `styleguide/sample/dist` with the same doc-site manifest
contract. `shop-sg`, `landing-sg` and `blog-sg` verify their matching
`styleguide/<host>/dist` directories with that contract. Sample is built by
`pnpm sg:build-site`; one demo styleguide is built with
`pnpm sg:build-styleguide <shop-sg|landing-sg|blog-sg>`, and
`pnpm sg:build-styleguides` builds all four serially. The four demo websites verify a
`dist-site` directory (built by `pnpm demo:build-site
<sample|webshop|landing|blog>`, see [`docs/demo-sites/README.md`](./demo-sites/README.md))
against the static-site manifest contract in
[`server/site-build/artifact.mjs`](../server/site-build/artifact.mjs) —
`site-manifest.json` and a live route list read from each manifest's own
`routes` array. Each `demo-editor` target verifies its host's `dist-editor`
against `demo-editor-manifest.json` and the editor route contract. The `doc`
target's routes are derived from emitted HTML files (directory `index.html`
files become trailing-slash routes and standalone HTML files keep
extensionless routes). Its multi-page live check uses the target's `routeFile`
and `assetUrl` hooks to map each route and canonical asset URL. Index HTML
files are covered by their route checks; standalone `x.html` is fetched at
`/x` and `404.html` at `/404`, because
[Workers Static Assets redirects `.html` URLs](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/).
The config keeps the default `auto-trailing-slash` HTML handling and sets
`404-page` for unknown routes. ICO and XML assets accept their explicit MIME
alternatives while retaining exact hash checks. Local doc builds may omit
`sourceRevision`; production preflight requires the full SHA selected by the
trusted-run guard. The CI build uses the default shallow checkout, which also
passes the doc-history preBuild.

The doc target's first production rollout happens after merge to `main` through
the pipeline's new-Worker path. It has no previous deployment to roll back to.
All four styleguide targets are new Workers. Sample keeps
`pnpm sg:build-site`; Shop, Landing and Blog use
`pnpm sg:build-styleguide <target>`. Each build writes the shared verified
`doc-site-manifest.json` into its own `styleguide/<host>/dist` directory.
Shop, Landing and Blog ship `public/_headers` rules so their copied
checksum-named images receive immutable caching and `nosniff` from Workers
Static Assets. The artifact manifest hashes those rules, while live checks
verify the resulting image response headers and bytes.
The first rollout of each target uses the existing missing-Worker path to bind its
custom domain after a successful `main` CI run. A conflicting Worker or DNS
binding fails closed and must be resolved by the owner; the workflow never
deletes or unbinds another Worker or domain.

`deploy.mjs`'s `preflightDeployment`/`deployHostedDemo`
and `live-check.mjs`'s `verifyLiveDeployment`/`verifyLiveWithRetries` take an
optional `target` (or the lower-level `manifestFileName`/`artifactVerifier`/
`liveRoutes` a target supplies). CLI callers must pass `--target` or set
`HOSTED_DEMO_TARGET`; there is no implicit target because the thirteen contracts
have different artifact shapes.
`scripts/hosted-demo/workflow-guard.mjs` needed no target parameter at all —
its trusted-run checks (successful same-repo `main` CI run, fresh `main` head)
never touch an artifact, a Worker name or a Cloudflare config, so the same
guard step runs unmodified for every target.

Target selection for the CLIs is the `HOSTED_DEMO_TARGET` environment variable
or the deploy script's `--target` option. For example,
`HOSTED_DEMO_TARGET=shop-editor pnpm hosted-demo:verify` and
`HOSTED_DEMO_TARGET=shop-editor pnpm hosted-demo:deploy` operate on the
shop editor's Worker, cf mode and `packages/demo-webshop/dist-editor`; use the
same form for any of the thirteen keys in the table above.

## Production rollout

**Production delivery is enabled** (owner decision D1, epic #1139):
`scripts/hosted-demo/delivery-state.mjs` is `"enabled"`. `pnpm no-deploy:check`
asserts the matching workflow shape: the `workflow_run` trigger follows only
completed `CI` runs on `main`, the job condition admits only a successful
same-repository push run or a manual dispatch, each target has its own
non-cancelling concurrency group, the guard runs from trusted `main` before any
Cloudflare secret, and the deploy step follows artifact verification. It also
feeds the guard eleven untrusted events (other event types, pull-request, fork,
other-branch and failed runs, a short SHA, a dispatch of a pull-request,
failed or non-CI run, and a stale `main` head) and requires a refusal for
each, and requires `deploy.mjs` to refuse before any cf call without
credentials.

To stop delivery, set the switch to `"stopped"` and return this workflow to a
dispatch-only trigger and condition in the same change; the audit then
requires both, and the guard and `deploy.mjs` refuse every event before any run
lookup, artifact access, credential use or cf call. A run queued by an older
copy of the workflow reads the guard from current `main`, so it is refused too.

The production workflow is `.github/workflows/hosted-demo-deploy.yml`, run as
a matrix of the thirteen targets above. A successful `main` run of `CI` is its
only automatic trigger. Each matrix leg downloads the artifact whose name
contains that target's prefix (`doc-site-`, `<name>-sg-site-`,
`demo-site-<name>-` or `demo-editor-<name>-`) and that
run's full commit SHA, verifies the artifact again, and passes the matching
directory to cf. Each target has its own concurrency group
(`hosted-demo-production-<target>`), so two rollouts of the *same* target
cannot overlap, but the thirteen targets can roll out concurrently with each
other. A manual `workflow_dispatch` requires `target`, `run_id` and `sha`:
`target` is one registry key from the table, while `run_id` and `sha` identify
a successful same-repository `main` CI run. The guard is loaded from a fresh
trusted `main` checkout (`trusted-main/`) before the selected release tree is
checked out into its own `release/` directory, so the trusted checkout and its
setup action's post step survive a successful rollout.

The deploy step requires both `CLOUDFLARE_ACCOUNT_ID` and a Cloudflare API
token. It fails visibly when either is absent or partial. `deploy.mjs` copies
`CLOUDFLARE_TOKEN` into `CLOUDFLARE_API_TOKEN`, the only token variable cf reads.
Local `cf auth login` sessions are useful for read-only checks and must never
be copied into GitHub secrets.

All thirteen Workers are configured by the one root `cloudflare.config.ts`
(the pinned `cf` CLI), which selects a target by `cf --mode <target key>`
and takes every value from `scripts/hosted-demo/targets.mjs`. Each target keeps
`workersDev: false`, `previewUrls: false`, its own `domains` entry and its asset
`notFoundHandling` (`404-page` for the doc and styleguide sites,
`single-page-application` otherwise). A missing or unknown mode fails, so no
cf command can fall back to a default Worker. The compatibility date is pinned
once in `targets.mjs`; no account ID or credential is committed. The config has
no assets directory field: every command passes the verified artifact directory
as cf's positional argument, and cf stages a copy of it as Build Output in the
ignored `.cloudflare/output/` before it uploads.

Before any upload, the workflow checks the active deployment and its single
100% version, records that exact version as the rollback target, and runs
`cf deploy <artifact> --mode <target> --dry-run`, which builds Build Output
locally and sends no API request. It then runs `cf workers versions create
<artifact> --mode <target>` with a unique run tag and message. Activation is
requested only for the version ID returned by that upload, as `cf workers
deployments create --strategy percentage --versions '[{"version_id":"<id>",
"percentage":100}]'`. A missing upload ID stops before activation. A command
failure after Cloudflare accepts the replacement still has the known ID
available for the ownership check. cf is run without `--force`, so it fails
closed instead of overwriting remote Worker changes it reports as conflicting.

CI runs the same dry run for every target after verifying its artifact
(`pnpm exec cf deploy <artifact> --mode <target> --dry-run`), so a config or
artifact that cf would reject fails the pull request rather than the rollout.

Every step that used Wrangler has a cf equivalent: version capture
(`cf workers deployments list` and `cf workers versions list`), upload,
activation, rollback and the first rollout's custom-domain binding. No step
stays on Wrangler, and Wrangler is no longer a dependency. The one difference is
that Cloudflare's deployments API takes no message, so an activation or rollback
deployment no longer carries one; the version's tag and message identify the
rollout instead.

### Local preview with cf

`pnpm hosted-demo:preview --target <key>` previews one built target locally:
it verifies the artifact, stages it with `cf deploy <artifact> --mode <key>
--dry-run`, checks that cf staged exactly the Worker settings in
`targets.mjs`, and serves the staged assets with Miniflare (cf's own local
runtime, pinned to the same version as cf's child) using the target's asset
routing and `_headers`. Add `--check` to run the production live checker
against the loopback URL and exit; `--port <n>` fixes the port. It never
contacts Cloudflare. cf's own `cf dev` needs a Vite plugin or Wrangler
delegate, which assets-only targets do not have. Local builds record a source
revision only when `GITHUB_SHA` is set, for example
`GITHUB_SHA=$(git rev-parse HEAD) pnpm demo:build-site sample`.

### First-rollout owner runbook

The root-domain move is a clean break. Before the first production rollout,
delete the retired Workers `zudo-composer`, `zudo-composer-doc`,
`zudo-composer-demo-shop`, `zudo-composer-demo-landing` and
`zudo-composer-demo-blog` from the `zudolab.dev` account. Confirm that their
old custom-domain bindings and DNS records are gone, then let the current
target's plain `cf deploy` create the replacement Worker and binding. The
new `doc` target intentionally reuses the `zudo-composer` name after this clean
break. The four styleguide Workers (`zc-sg-sample`, `zc-sg-shop`, `zc-sg-landing`
and `zc-sg-blog`) have no retired workers and follow the missing-Worker
first-rollout path. Bind only the domain declared by each target's `domains` entry; if
Cloudflare reports a collision, stop and resolve that exact target with the
owner. Never delete or unbind a different Worker or domain.
Delete only those exact retired names; never delete a current `zc-demo-*` or
editor Worker as part of this cleanup.

The owner can delete the retired scripts explicitly (or use the Cloudflare
dashboard when a custom-domain binding needs separate cleanup):

```sh
# Preview each deletion with --dry-run first. Set CLOUDFLARE_ACCOUNT_ID when
# the login has several accounts.
pnpm exec cf workers delete zudo-composer --force
pnpm exec cf workers delete zudo-composer-doc --force
pnpm exec cf workers delete zudo-composer-demo-shop --force
pnpm exec cf workers delete zudo-composer-demo-landing --force
pnpm exec cf workers delete zudo-composer-demo-blog --force
```

If a first deploy is interrupted and only one of `cf workers deployments list`
or `cf workers versions list` reports the Worker missing, the pipeline refuses to continue.
That is a partial-first-deploy state: stop the workflow, delete the named
target Worker after confirming the target key and Worker name, verify both listings now
report the Worker missing, and rerun the same target. Do not use a versioned
upload or a guessed rollback to repair a partial Worker. A genuinely new
Worker is created by plain `cf deploy`, has no rollback target, and gets
the longer first-hostname live-check budget; a failed first live check remains
red and is recovered by a later run after the operator has inspected it.

For a targeted manual run, the `workflow_dispatch` form is:

```text
target=<all|doc|sample-sg|shop-sg|landing-sg|blog-sg|sample|shop|landing|blog|sample-editor|shop-editor|landing-editor|blog-editor>
run_id=<successful-main-ci-run-id>
sha=<full-main-commit-sha>
```

Selecting `target: all` (the default) includes every registry target exactly
once; selecting one key limits the matrix to that target. The guard still
checks that the run is successful, belongs to this repository, was produced by
a `main` push, and matches the current `main` head.

### First rollout of a new target

A target whose Worker has never been uploaded has no deployments and no
rollback target, so the versioned path above cannot bootstrap it: `cf workers
deployments list` fails with Cloudflare error `10007`, and `cf workers versions
create` would not bind the config's `domains` entry even if it succeeded —
custom domains are applied by `cf deploy` (or `cf workers triggers deploy`), not
by a version upload.

`deploy.mjs` therefore detects that exact state and creates the first
deployment with a plain `cf deploy <artifact> --mode <target>`, which creates
the script, uploads the assets, deploys the version and binds the custom domain
in one call.
Detection is narrow: *both* `deployments list` and `versions list` must report
the script missing. A Worker that answers one and not the other is an
unexplained state and still fails before any mutation. The first version
carries the same rollout tag and message as a versioned upload, and its active
version ID is read back from Cloudflare rather than parsed from command output.

A first deployment's live check also gets a longer budget (about two minutes of
retries instead of seven seconds): it is waiting on a hostname this very call
created, and a resolver that answers with AAAA before A makes the first fetch
fail outright on an IPv4-only runner. Later rollouts keep the short budget —
their domain already resolves.

Nothing is rolled back when live verification fails on a first deployment —
the only prior state is "the Worker does not exist", which a rollback cannot
restore. The job fails red with the created version named, and the next run
takes the ordinary versioned path against it.

### Cloudflare API token scope

The token in `CLOUDFLARE_API_TOKEN` must be able to create a Worker, upload
static assets, and bind a custom domain in the `zudolab.dev` zone:

| Scope                                  | Why                                                        |
| --------------------------------------- | ----------------------------------------------------------- |
| Account › Workers Scripts › Edit        | create/update all thirteen Workers and upload their assets      |
| Account › Account Settings › Read       | `cf auth whoami`, the preflight's first call                |
| Zone › Workers Routes › Edit            | attach each `*.zudolab.dev` custom domain to its Worker     |
| Zone › DNS › Edit                       | the CNAME record a custom domain creates                    |
| Zone › Zone › Read                      | resolve the zone behind each domain                         |

Zone scopes are needed only on `zudolab.dev`. A custom domain cannot be bound
while a conflicting DNS record for the same hostname already exists — cf
creates the record itself.

After activation, the live checker fetches the manifest, every emitted asset,
and every route over bounded HTTPS requests — the static-site manifest
`routes` for the four demo sites, the editor manifest and editor route contract
for the four `demo-editor` targets, or the doc-site manifest `routes` for the
documentation and all four styleguide sites. Navigation route
requests send `Accept: text/html` and `Sec-Fetch-Mode: navigate`; asset requests
do not receive navigation headers. Responses must match the downloaded
manifest's bytes, checksums and MIME types. Cloudflare Web Analytics can inject
its RUM script into navigation HTML. The checker permits only the recognized
empty Cloudflare beacon script immediately before the closing body, then
requires every remaining HTML byte to match. It also fetches the canonical
entry URL without navigation headers and checks the original HTML checksum;
arbitrary scripts or other HTML changes still fail verification. Analytics
remains enabled. On any live failure, automatic
rollback is permitted only if the active version is still this run's known
uploaded version. It restores the exact version captured before the rollout,
verifies that version is active, and leaves the workflow failed so the incident
is visible. If production no longer serves the owned version, the workflow
refuses rollback and fails red for manual intervention.

Activation confirms only Cloudflare's control plane, so a PoP can still answer
the next request from its cache of the previous build. The live checker
therefore retries on a bounded budget of about two minutes, and each attempt
adds its own ordinal to the cache-busting query string so no attempt can be
served the cached response of an earlier one. The comparison never relaxes: a
document that never becomes the built artifact fails at the end of the budget.

A rollout that reached the rollback path had a captured active deployment, so
it was never a partial-first-deploy state and its Worker must not be deleted.
When the rollback itself fails or is refused, the failure names the captured
version to restore manually with the commands below.

For manual recovery, inspect the version tags and messages
(`cf workers versions list --worker <worker> --mode <target>`) and deploy the
captured version ID to 100% of that target's own Worker. A rollback is an
ordinary deployment of an earlier version; Cloudflare's deployments API takes no
message, so the rollout tag on each version is the record. For example:

```sh
pnpm exec cf workers deployments create --worker zudo-composer --mode doc \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-sg-sample --mode sample-sg \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-sg-shop --mode shop-sg \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-sg-landing --mode landing-sg \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-sg-blog --mode blog-sg \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-sample --mode sample \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-sample-editor --mode sample-editor \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-shop --mode shop \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-shop-editor --mode shop-editor \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-landing --mode landing \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-landing-editor --mode landing-editor \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-blog --mode blog \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'

pnpm exec cf workers deployments create --worker zc-demo-blog-editor --mode blog-editor \
  --strategy percentage --versions '[{"version_id":"<captured-version-id>","percentage":100}]'
```

Never use an older list entry as an inferred rollback target and never deploy
a directory other than the verified artifact for that exact target (see the
table above).
