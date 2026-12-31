# Creating a host

The thin `create-zudo-composer` package checks the installed runtime version and
calls its public `zudo-composer init` command. The runtime owns the templates,
canonical writers and initialization sequence. The generated project has no
dependency on the creator. Upgrade an existing host through its runtime
dependency and lockfile.

The bootstrap pnpm version is retained as `engines.pnpm`: packing strips the
tool's top-level `packageManager`, so source checks require both pins to agree.

```sh
zudo-composer init my-site
cd my-site
pnpm install --frozen-lockfile
pnpm dev
```

Use `--name @your-team/site` when the directory basename is not the desired
lowercase npm package name. The destination must not exist, even as an empty
directory. Its parent must already exist. The command preserves an existing
destination and does not initialize Git, upgrade a project or migrate data.

## Authority of the starter

The starter uses source authority, the primary model (code templates,
data-only CMS — see the
[README](../README.md#how-it-is-used)). Its frame,
home page, mapping and sitemap are code in `site-project.ts`, generated to
`site-project.json`; the editor saves Content values only. The generated
`zudo-composer.config.ts` needs no authority key, keeps the
default native editing source, and points `hostDocument` at the starter's own
`host-document.ts`. That file is the shared pack renderer
(`createPackDocumentRenderer` from `zudo-composer/host-document`, see
[docs/host-document-renderer.md](host-document-renderer.md#pack-rendered-hosts)),
rendering saved pages with the same pack and stylesheet as the static site
([#1134](https://github.com/Takazudo/zudo-composer/issues/1134)).

## First activation and retained files

Creation runs the canonical producer sequence in a fresh temporary project:

1. Copy the installed base tree, located relative to `import.meta.url`.
2. Generate `package.json`, `zudo-composer.config.ts`, `tsconfig.json`,
   `vitest.config.ts`, `.gitignore` and package-manager settings from code.
3. Install matching dependencies with the tool's declared pnpm version.
4. Run that project's installed `generate`, `assets import
   images-src/manifest.json` and `seed --ready-workspace` commands.
5. Copy the canonical immutable asset bytes to the default public delivery
   directory and publish the complete host to the new destination.

This chooses creation-time canonical production over a committed CMS template.
CMS data always comes from current writers; every new host has a selected,
completed workspace without a prerequisite manual seed. A release is used only
inside the ready producer's disposable storage. Creation retains no
`.zudo-site-project` activation. Later, `pnpm seed` explicitly activates the
committed aggregate; it is separate from opening the populated editor.

The starter contains three zudo-react components, a global frame and home page,
a content model and entry, a mapping, a sitemap, and one imported PNG. The base
files are copied verbatim, including the host's own test source. The pack reads
the host package name for its `./components` self-reference, and the
config names the `./host-document` self-reference. No provider
components or tool internals are copied into the host.

Commit every retained file together. The exact starter inventory in
[`scripts/creator-required-files.json`](../scripts/creator-required-files.json)
applies the [#545 fresh-clone contract](https://github.com/Takazudo/zudo-composer/issues/545)
to the starter's records:

| Contract category | Starter files |
| --- | --- |
| Ready runtime | Owned pack/styles/config and host document renderer; canonical Compositions, Content, Mapping and Sitemapper records; current pointers and completed workspace registry; Assets catalog/version and public image bytes |
| Authoring, regeneration and build | `site-project.ts`, canonical `site-project.json`, image manifest and source PNG |
| Tests, types, docs and hygiene | Own zudo-react/Vitest tests, TypeScript and Vitest configs, README, scratch-only `.gitignore` and `pnpm-workspace.yaml` |

A normal published creation also retains the registry lockfile. Installs, build
artifacts, release activation state and test output are on-demand scratch state.
After a clone-equivalent copy and install, `pnpm dev` opens the populated studio
without modifying or rebuilding the committed initial CMS.

The starter pins `@takazudo/zfb` to `10.2.1` so Composer and the pack share one
zudo-react runtime. Hosts with their own compatible packs can also pin
`10.1.0` or `10.2.0`.
The current `@zudo-composer/ui` pack requires `10.2.1`. Run
`node scripts/verify-zfb-peers.mjs` from the tool checkout to check strict
installation, frozen reinstallation and visitor builds with each supported
version and rejection of `10.0.0`.
Tailwind remains tool-supplied: the host owns only its CSS entry and `@source`.
The starter uses its own pack; adding `@zudo-composer/ui` requires the exact
`ui-handoff.json` Git spec documented in `CLAUDE.md`. Adopting it does not
introduce a pack version or weaken the package identity checks.

## Preview before publication

The current `zudo-composer@0.0.0` is unpublished. Plain registry installation of
that version is not a working bootstrap. Supply both tarballs from the same
build to an installed creator:

```sh
zudo-composer init my-site \
  --tool-tarball /absolute/path/zudo-composer-0.0.0.tgz \
  --contract-tarball /absolute/path/zudo-composer-component-contract-1.0.0.tgz
```

The [creator package guide](../packages/create-zudo-composer/README.md) explains
how to pack and install the matching launcher outside the project. From that
launcher, use a different absent destination to compare the two entry points.

```sh
./node_modules/.bin/create-zudo-composer second-site \
  --tool-tarball /absolute/path/zudo-composer-0.0.0.tgz \
  --contract-tarball /absolute/path/zudo-composer-component-contract-1.0.0.tgz
```

The runtime reads the archived package metadata, checks package names and
versions, and copies the archives into its temporary install area. Temporary
pnpm overrides resolve both the tool and contract there. Before invoking any
producer it verifies the installed package metadata and rejects dependencies
whose real paths escape that isolated install. It never uses the caller's root
`node_modules` or workspace dependency protocols. `tar` and the pinned `pnpm`
must be on `PATH` for this workflow.

The retained manifest still names matching versions. The temporary overrides,
archive copies, preview lockfile and `node_modules` are omitted. The preview is
portable source and ready CMS, not a claim that unpublished versions can be
installed from the registry. Until publication, a subsequent independent
installation must supply the same packed resolution again. The packed-host
lane owns that installation; its local paths belong only to its disposable
copy. No tool Git spec or machine-local dependency path is committed.

When tool and contract versions are published, the same CLI can use the normal
registry path and preserve the portable registry lockfile. Keep the creator and
runtime versions aligned whenever packaging the standalone launcher.

## Give agents the grammar

Before pointing an agent at a host's Composer, print what it may insert
where:

```sh
zudo-composer grammar
```

This reads the host's resolved component pack and active workspace and
renders, per published Global template whose outlet targets a container's
restricted slot (a [page kind](https://github.com/Takazudo/zudo-composer/blob/main/doc/src/content/docs/guides/page-kinds.mdx)),
the exact set of component kinds that slot accepts — the same rule every
Composer authoring surface enforces. `--json` emits the underlying `Grammar`
object instead of Markdown, and `--template <id>` narrows output to one
template. See the [CLI reference](https://github.com/Takazudo/zudo-composer/blob/main/doc/src/content/docs/setup/cli.mdx#grammar)
for flags and sample output. The starter host has no restricted page kind, so
a freshly created host's grammar has only the always-present "Pages without a
template" section; the command is most useful once the host's own components
declare slot rules.

## Checks

`pnpm consumer:boundary` also scans a verbatim template copy with its
code-generated configuration and checks every emitted dependency version. It
does not install dependencies or start a browser. Check a real generated tree:

```sh
node scripts/check-creator.mjs --host /absolute/path/my-site
```

That checks parity, the strict consumer boundary, and every required retained
file. Negative tests mutate tool, contract, zudo-react runtime and development dependency
versions, introduce a source reach-back, and exercise archive mismatch and
install escape/failure. A bounded source test drives the canonical writers and
reopens the resulting registry, then compares the exact retained inventory.
The packed lane separately proves the installed CLI, clone-equivalent install,
host tests/types/build and no-seed browser behavior outside the repository.

## Hosted authentication and an immutable Git install

Use `--hosted-auth` with either entry point to add a Worker-first public site,
a private Teams console, a project workspace and a separate MAIL adapter.
The default generator retains the original site. Read the generated HOSTED.md
before configuring any bindings. Use only disposable local resources for proof.

While publication is held, start at a clean, verified, published Git commit
of this repository that contains the options. Use the actual reviewed PR head
for rehearsal, then repeat at the real main merge commit. Check the output
of `git remote get-url origin` against the repository before proceeding.
Use Node 26.15.0 and pnpm 12.30.1. This creates the launcher outside the checkout.

```sh
set -eu
test -z "$(git status --porcelain)"
rev=$(git rev-parse --verify HEAD)
git fetch --no-tags https://github.com/Takazudo/zudo-composer.git "$rev"
test "$(git rev-parse FETCH_HEAD)" = "$rev"
pnpm install --frozen-lockfile
node scripts/check-hosted-payload.mjs --check verification/hosted-content/current-payload.json
scratch=$(mktemp -d)
mkdir "$scratch/archives" "$scratch/launcher"
for dir in . packages/component-contract packages/create-zudo-composer; do
  (cd "$dir" && pnpm pack --pack-destination "$scratch/archives")
done
cd "$scratch/launcher"
cat > package.json <<'JSON'
{"name":"local-launcher","private":true,"dependencies":{
  "create-zudo-composer":"file:../archives/create-zudo-composer-0.0.0.tgz",
  "zudo-composer":"0.0.0","@zudo-composer/component-contract":"1.0.0",
  "@takazudo/zfb":"10.2.1"}}
JSON
cat > pnpm-workspace.yaml <<'YAML'
packages: ['.']
overrides:
  zudo-composer: file:../archives/zudo-composer-0.0.0.tgz
  '@zudo-composer/component-contract': file:../archives/zudo-composer-component-contract-1.0.0.tgz
allowBuilds:
  esbuild: true
YAML
pnpm install --no-frozen-lockfile
pnpm install --frozen-lockfile
./node_modules/.bin/create-zudo-composer "$scratch/site" --runtime-rev "$rev" --hosted-auth
cd "$scratch/site"
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm auth:setup
pnpm auth:migrate
pnpm auth:status
pnpm auth:proof
pnpm check
```

The matching direct command is `./node_modules/.bin/zudo-composer init`
with the same flags and another absent absolute destination. Use a full
lowercase commit ID alone. The source CLI fetches the fixed repository and
checks contract-handoff.json. It installs the original package names at exact
root Git pins, allows preparation of that specific contract, checks installed
source against the launcher and retains a lock. Keep the disposable launcher
and its overrides outside the project. Do not combine --runtime-rev with
tarball preview. Scoped release rehearsals continue to use registry aliases.

## Existing sites

Upgrade in place on a branch. Review the runtime diff, update both Git
dependencies to the chosen revision and its contract handoff, and replace
the exact contract prepare key if the contract changed. Regenerate and review
the lock with pnpm install --no-frozen-lockfile, then run a frozen install,
type checks, tests and a site build. Preserve CMS, authoring and asset stores.

Authentication adoption is separate. Generate a disposable reference with
the same pins, review the Worker and private MAIL policies, adapt project
guards to every server read and write, and configure isolated stores and
private bindings. Follow HOSTED.md for migration, enrollment, backup,
recovery, provider checks and reversible enablement. Test against an isolated
copy with synthetic identities before changing any production configuration.
