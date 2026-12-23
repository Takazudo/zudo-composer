# Artifacts sync

`zudo-composer sync` keeps a host's Composer data in a Git repository served by
[Cloudflare Artifacts](https://developers.cloudflare.com/artifacts/), through
`@takazudo/zudo-artifacts-store` 0.1.1. A checkout pushes explicit checkpoints
as linear Git commits, and another checkout pulls or clones them. The local data
directory stays the authority while you work. Git is the shared history between
checkouts, not a live database.

Tracking: [epic #1161](https://github.com/Takazudo/zudo-composer/issues/1161).
Hosted rollout is not part of this feature. Nothing here creates or changes a
Cloudflare account or Worker.

## Commands

```sh
zudo-composer sync status [--remote]
zudo-composer sync push [--remote <url>] [--on-top] [--message <text>]
zudo-composer sync pull [--discard-local]
zudo-composer sync clone <url>
```

Common options: `--root <host>`, `--namespace <ns>`, `--name <repo>`,
`--asset-store <dir>`, `--transport http|native`. Every command prints one JSON
object, `{ "ok": true, "result": … }` or `{ "ok": false, "error": { "code", "message" } }`,
and exits with 2 on error.

The remote URL is `https://<host>/git/<namespace>/<name>.git`. Plain `http` is
accepted only for a loopback host. The first push records the remote; it cannot
be changed once the checkout has history.

The same operations are exported from `zudo-composer/artifacts-sync`
(`syncStatus`, `syncPush`, `syncPull`, `syncClone`, `setSyncRemote`, and the
credential helpers).

## Credentials

Tokens are requested per operation and never written to disk, Git, state files,
logs or command output.

- `ZUDO_COMPOSER_SYNC_TOKEN_URL`: a token endpoint. Composer POSTs
  `{ namespace, name, scope }` (`read` or `write`) and expects
  `{ token, expiresAt }`. This is the shape the hosted consumers of the library
  already use.
- `ZUDO_COMPOSER_SYNC_TOKEN` (and optional `ZUDO_COMPOSER_SYNC_TOKEN_EXPIRES_AT`):
  one static token for both scopes.

Git commands run with no credential helper, no system config and a scratch
`HOME`. The token travels only in an `Authorization: Bearer` header and is
redacted from any Git error text.

## What is synced

A checkpoint captures every file under the host's data directory except:

| Kind | Paths | Handling |
| --- | --- | --- |
| Local-only | `assistant/`, `assistant-host-reviews/`, `content-ai/`, `edit-plans/`, `host-owner-capabilities/` | Never pushed. Pull and clone keep the local copy. |
| Transient | `.mutation.lock`, `.transaction-lock`, `.recovery-lock`, `.zudo-authoring.lock`, `.*.tmp`, `.upload-<hex>.stage`, `.release-tmp-*` | Ignored. |
| Recovery pending | `.reviewed-edit-journal.json` | Push and pull refuse until the edit is recovered. |
| Unclassified | anything outside the five domain roots and `workspaces/`, or an unknown dotfile | Push and pull refuse (`unclassified-data`). |

All domain roots (compositions, content, mappings, sitemaps, assets) must sit
inside the data directory. Links and special files are refused.

Uploaded asset bytes (`<assets>/versions/sha256-<hex>.<ext>`) are not stored in
Git. The tree carries `.zudo-artifacts/assets.json`, the library's asset
manifest with each id, SHA-256, size and media type. The bytes go to an asset
byte store, by default `<sync dir>/asset-bytes`, addressed by hash. Pull and
clone verify every byte against the manifest and refuse (`missing-assets`) rather
than substitute anything. Share the asset store between checkouts with
`--asset-store` or `ZUDO_COMPOSER_SYNC_ASSET_STORE` until a hosted byte store is
decided.

## Tree layout

```text
.zudo-composer/sync.json      descriptor: schema, data layout, renamed paths, empty dirs
.zudo-artifacts/assets.json   asset manifest
data/<path>                   every synced data file, mode 100644
```

Paths that are not portable on every Git client (reserved Windows names,
characters such as `:` or `?`, case collisions) get a stable portable name, and
the descriptor maps it back. Names that are not Unicode NFC are refused. The
same data always produces the same tree.

## Sync directory

Next to the data directory, `<data>.zudo-sync/` holds:

| Path | Purpose |
| --- | --- |
| `state.json` | remote, base commit and digest, path assignments, delivery jobs, backups |
| `snapshots/`, `objects/` | captured checkpoints waiting for delivery |
| `asset-bytes/` | default asset byte store |
| `staging-*` | a pull or clone being prepared |
| `backups/<stamp>-<reason>/` | the data directory as it was before a pull |
| `swap.json` | journal of an interrupted swap, recovered on the next command |
| `.sync.lock` | one sync command at a time (`sync-busy`) |

New hosts ignore `*.zudo-sync/`. Backups are never deleted automatically.

## Rules

- **Push** captures the data under the authoring lease (`authoring-busy` while an
  edit runs), skips an unchanged checkpoint, and delivers queued checkpoints in
  order. An offline push stays queued (`pending`) and the next push retries it.
  A lost response is reconciled, never pushed twice.
- **Conflict.** Delivery never force-pushes or merges. If the remote moved, the
  push ends with `conflict`. `push --on-top` drops the queued checkpoints and
  commits the current local data as a new commit on top of the remote head.
- **Pull** is fast-forward only. It refuses while a checkpoint is undelivered
  (`pending-delivery`), when the checkout has no base (`diverged`), and when
  local data changed since the base (`dirty`). `pull --discard-local` backs up
  the local data and replaces it.
- A pull stages the remote tree, verifies assets, rebuilds the tree and requires
  the same Git tree, then opens it with Composer's readers before swapping it
  in. The old data moves to a backup in the same rename step; an interrupted
  swap rolls forward or back on the next command.
- **Clone** needs a missing data directory and writes the staged data in place.
- The remote keeps full history. Deleting data locally and pushing removes it
  from the new commit only.

## Local proof

```sh
pnpm artifacts-sync:proof
```

The proof starts the Artifacts simulator from Miniflare on loopback with a small
token Worker (`verification/artifacts-sync/token-worker.mjs`), and drives the
installed CLI on two checkouts of `packages/demo-sample`: push, clone, pull both
ways, a conflict resolved with `--on-top`, a dirty refusal and `--discard-local`.
It then clones the repository with plain `git`, runs `git fsck --strict`, checks
linear history and that no asset bytes are in Git. `pnpm no-deploy:check` covers
the script.
