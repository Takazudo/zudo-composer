# Local operation

Composer runs completely on your machine: Content-AI can answer through the
Claude Code or Codex CLI you are already signed in to, or through an offline
deterministic fake, and Hosted Content can be edited and published to a local
artifact through a local host's HTTP API. None of this needs an API key,
Cloudflare, Access, D1, a Git publisher or a deployment.

## Four modes, three independent choices

| Mode | Content storage | What runs | Where it is described |
| --- | --- | --- | --- |
| **Browser demos** | The visitor's browser, until the demo is reset | The hosted demo editors and static sites | [hosted demo](./hosted-demo.md) |
| **Local Hosted Content** | SQLite, served over loopback HTTP, with local artifacts | The public Hosted Content service behind the Article CMS HTTP API | [Article CMS](#article-cms-consumer) |
| **Local Worker/D1 Hosted Content** | A local D1 database inside the pinned local workerd, persisted in a host-owned directory | The same Article CMS composed as a Worker | [Article CMS on a local Worker and D1](#article-cms-on-a-local-worker-and-d1) |
| **Production Hosted Content** | The host's own store, for example D1 | Contracts only here: the host owns auth, storage and delivery | [Hosted Content adapters](./hosted-content.md) |

Three choices are independent of each other and of the mode:

- **Content perspective.** `working` is the retained draft; `published` is
  the active canonical baseline. Reading `published` never filters the draft
  by lifecycle.
- **Content backend.** In-memory test storage, local SQLite, or a host's
  production adapter. They all implement the same `HostedStorage` contract
  and pass the same conformance runner.
- **AI provider.** `fake`, `claude-cli` or `codex-cli` (and the opt-in
  `anthropic`). The provider never changes where content is stored, and
  direct Anthropic API inference is not required for any local mode.

## Article CMS consumer

`fixtures/hosted-content-consumer/article-cms/` is a reference Hosted Content
host built only from public imports (`zudo-composer/hosted-content` and, for
its Node server, `/hosted-content/node`). The host owns the Article model and
its presentation metadata, the policy, the projection, the renderer and the
loopback HTTP contract (`article-cms/api.mjs`): the editorial reads
(`/api/state`, `/api/entries`, `/api/entry`, `/api/revisions`, `/api/compare`,
`/api/publication-status`, …), commands (`POST /api/execute`), the Content-AI
wire (`POST /api/ai`), the candidate render (`GET /api/ai/candidate`) and
local artifacts (`/artifacts/<publication>`).

It runs from an independently installed consumer, never from this checkout.
Install a pushed commit of this checkout once (it needs network), then start
the host from that directory:

```sh
pnpm hosted:install <full pushed sha> <consumer dir>   # = node scripts/install-hosted-consumer.mjs
cd <consumer dir>
node article-cms/server.mjs --data .zudo-local/article-cms --ai fake        # offline fake provider, port 4180
node article-cms/server.mjs --data .zudo-local/article-cms --ai claude-cli  # your signed-in Claude Code CLI
node article-cms/server.mjs --data .zudo-local/article-cms --ai codex-cli   # your signed-in Codex CLI
node article-cms/server.mjs --data .zudo-local/article-cms --ai off         # no new inference
```

`--data` and `--ai` are required, so the storage location and the Content-AI
provider are always explicit. A CLI provider runs in this Node process, never in
a client; add `--executable`, `--model` or `--timeout-ms` as needed. The start
banner prints the data file and the provider's current status. Content-AI
prepares a title/body proposal, returns its field differences and the candidate
render data, and applies or undoes it as one revision in the same history as
manual edits. See
[Content-AI for an independent host](./hosted-content.md#content-ai-for-an-independent-host).

The same data directory can be started with any provider, in any order, and is
never reseeded or reset when the provider changes. Stop the process (Ctrl+C or
SIGTERM) before starting it again with another `--ai`.

| | `fake`, `claude-cli`, `codex-cli` | `off` |
| --- | --- | --- |
| New proposal (Prepare) | Yes, through that provider only | Refused (`unavailable`); no CLI is started, probed or asked |
| Saved proposals, their field differences and candidate render | Yes | Yes |
| Apply or Undo of an existing proposal (write accounts, fresh render for Apply, current content) | Yes | Yes |
| Recovery of a committed Apply or Undo after a lost answer or restart | Yes; no render, model call or write permission needed | Yes, the same |
| Manual editing, history, compare, restore, publication | Yes | Yes |

A fresh Apply still needs the proposal to be unexpired, the identity of a
completed candidate render and the content unchanged since it was prepared; a
fresh Undo still needs the account's current write permission and no later
edit. Recovery only reads what the host already committed, and the same
operation can only commit once. `node article-cms/ai-http-proof.mjs` proves
this over loopback HTTP, including lost responses followed by restarts.

Data is one SQLite file plus local artifacts under the data directory. A
submitted publication writes a local artifact and activates it as the local
baseline; nothing is deployed. Each step resumes from the persisted
publication status, so a publication stopped after its artifact was verified
and before activation is activated exactly once at the next start.

### Article CMS on a local Worker and D1

The same Article CMS also runs as a Worker against a local D1 database, from the
same installed consumer. It serves the same HTTP contract
(`article-cms/api.mjs`) as the Node host; only the composition root differs.
`GET /api/host` names the active backend.

```sh
cd <consumer dir>
node article-cms/worker-host.mjs --data .zudo-local/article-cms-d1 --ai fake   # port 4181
node article-cms/worker-host.mjs --data .zudo-local/article-cms-d1 --ai off
```

- **Local only.** The launcher bundles the Worker once, starts
  the consumer's pinned workerd through Miniflare, and keeps the D1 state in
  `<data>/d1-state`. It needs no Cloudflare login, refuses remote bindings
  (`remote: true`) and remote flags, and is not in any deploy target registry.
- **One store per database.** The first start creates and seeds an empty
  database in one batch; later starts reopen it without writing and never reset
  or reseed it. A database that is neither empty nor a current Article store
  (unknown tables, an older or malformed marker, altered tables, a missing head)
  is refused at startup and left unchanged; there is no migration. Each
  backend keeps its own directory. Nothing is copied, merged or synchronized
  between SQLite and D1, and an editing session uses one backend.
- **AI.** `fake` (deterministic test provider, never model evidence) or `off`.
  Real Claude/Codex CLIs stay on the Node host; the Worker never runs or
  tunnels a local CLI.
- **Session.** An explicitly local fixture session: the trusted
  `ARTICLE_HOST` binding must say `sessionMode: "local-fixture"`, or the Worker
  refuses every request. It is not production login and has no anonymous-owner
  fallback.
- **Publication.** The artifact HTML and its digest are stored in D1, then
  activated as the local baseline; a stop after verification resumes on a later
  request after a restart. Nothing is deployed.

The adapter, its limits and outcome classes, and the proofs are described in
[`fixtures/hosted-content-consumer/D1.md`](../fixtures/hosted-content-consumer/D1.md).

## Kinds of evidence

| Kind | Talks to | Proves | Does not prove |
| --- | --- | --- | --- |
| **Fake** (`provider: "fake"`, fake CLI executables) | Nothing | The editing contract, validation, persistence, Apply/receipt/Undo, Stop, process handling | Anything about a real model or CLI |
| **Real binary harness** | The installed CLI, with a loopback **scripted** model endpoint | The CLI's protocol, the restricted profile (refused tools and writes), error mapping and Stop on that version | Model behavior or inference quality |
| **Real CLI usage** | Your installed CLI with your normal sign-in, and its model | The whole journey with a real model, per CLI | Production delivery or another CLI/version/OS |
| **Physical device** | A real phone or tablet browser on the local network | Touch, viewport and on-device behavior of the same journeys | Anything the other rows already cover |
| **Local Worker/D1** | The pinned local workerd and its D1 implementation | The D1 adapter's atomicity, refusals, uncertain outcomes and restart behavior; the Worker host's HTTP contract | Production D1, the network between a Worker and D1, replicas or Cloudflare-side failures |
| **Production check** | Hosted services | Not part of local operation; deferred | — |

Each row proves something different: a fake or scripted run never stands in
for real CLI usage, and real CLI usage never stands in for a physical device.

## Content history and Content-AI

Native filesystem Content and Hosted Content answer the same editorial
boundary (`src/content/editorial`): working and published reads, stable
identities, field edits, history, compare, restore and publication status.
Each backend keeps its own authoritative store; there is no second editable
copy.

- **Native history.** Every value change appends a revision and an
  operation receipt in the same Content generation commit. An existing
  workspace opens unchanged; its current values are recorded as an
  `initial` revision ("Values before history began") on the first change.
  Restore validates the old values against the current model and appends a
  new revision; an incompatible restore is refused with field diagnostics.
  Published values come from the activated SiteProject release and are
  never changed by an edit or a restore.
- **In the editor.** **History** on an open Entry lists its saved versions,
  compares any of them with the current values and restores one as a new
  version.
- **Content-AI.** When the host config has an `assistant`, **More → AI
  proposal** on an open Entry asks for a change to the text fields the host's
  field policy allows, for an Article its title and body. See below. The
  editor of a source-owned project does not offer it, because an applied
  proposal would skip the source checks a save there goes through.

### Content-AI proposals

**Prepare** asks the configured provider, validates the candidate against the
pinned Entry identity through the owning backend and writes no Content. The
proposal (id, Entry, pinned precondition, owner scope and actor, the exact
candidate and its digest, the operation key, creation and expiry times) is
stored create-only before the editor sees it, under `<dataDir>/content-ai/`
beside the native Content files. The service takes its proposal store as a
dependency, and the shared scenario runs it against local SQLite Hosted
Content too, with both this file store and the Article CMS host's own
create-only SQLite store. A hosted site supplies its own durable store. A record is never changed; whether it was applied or
undone is read back from the Content store's own receipts.

**Review.** The dialog shows the changed fields, the whole candidate text and
the **page with the proposal**: the working project is compiled the way the
page preview compiles it, with only this Entry's validated candidate overlaid
in memory, and the page that shows the Entry is rendered by the host's own
template, Mapping, components and styles. The text shows what will be stored;
the page shows how the site will present it (a Markdown heading or link as
rendered output, missing images or fonts as a failed render). Nothing is
saved while rendering.

**Apply.** A fresh Apply is available only once the frame has acknowledged
the current render of this exact candidate: the acknowledgement names the
proposal, its digest, the route and Mapping, and a digest of the rendered
dependencies, and only the latest render counts. The dialog always says where
it stands: preparing, rendering, ready to review, out of date, not shown,
applied or undone. A new proposal, a local edit, a change of Entry, or a new
render invalidates the approval, and after a reload the candidate must render
again. The editor checks this before it asks, and the service checks it again:
it refuses a fresh Apply without the candidate's digest. Apply is one keyed save through the same editorial path
as a human edit, with `content-ai` provenance; a stale Apply (the Entry
changed after Prepare) is refused, writes nothing and offers Prepare again.
A host without a renderer for the Entry shows a blocked state and never
enables Apply.

**Lost acknowledgements and restarts.** Apply and Undo first look up their
own operation key in the backend's receipts. If the commit happened and the
response was lost, or the process stopped right after the commit, the retry
returns the original receipt and adds no revision; it needs no new preview,
because nothing new is written. The browser keeps a per-Entry reference to
the last proposal (`localStorage`), so a reload reads the proposal and its
committed outcome back without calling the model. A restarted dev server
issues a new request capability, so an open page reloads before it can use
it, which Vite does by itself.

**Undo** restores the revision before the Apply as a new revision, pinned to
the state right after Apply, so it is refused rather than overwriting a later
human edit. A retried Undo recovers its own receipt the same way.

**Expiry.** An unapplied proposal can be freshly applied for 24 hours after
Prepare; after that the editor offers Prepare again. A committed Apply or
Undo stays recoverable for as long as its record exists, and records are
never pruned or reused: ids are random UUIDs, and the operation key derives
from the id. Proposals belong to their backend scope and actor; another
workspace, backend or actor gets "not found".

A provider decline is shown as a refusal. Publication stays the existing
explicit step, and `permission: "propose"` disables a fresh Apply and a fresh
Undo (committed ones stay recoverable).

**Provider status.** The editor separates "configured" from "can run now": a
CLI that is missing, too old, signed out or undeterminable is shown with its
reason, Prepare is disabled while it is unavailable, and saved proposals,
their committed results and the Entry's history stay readable. An
undeterminable sign-in is never shown as signed in.

`pnpm exec vitest run server/content-editorial` runs the decisive scenario
and the Content-AI scenario against both native files and local SQLite
Hosted Content, closing and reopening the store and the proposal records
between each half of a recovery. `pnpm test:browser:content-history` and
`pnpm test:browser:content-ai` drive a disposable copy of the Blog host with
the fake provider on port 4179, including a delayed and a failed render, a
lost Apply acknowledgement followed by a dev-server restart and reload, and a
lost Undo acknowledgement followed by a retry and a restart. CI runs both in
the `content-browser` job. These use fake replies and are not evidence of
model behavior.

### Content-AI real-CLI acceptance

`pnpm test:browser:content-ai:real-cli` is the Content-AI opt-in check. It runs one provider at a time through the independently
installed Article CMS, with your normal CLI sign-in, and never in CI:

```sh
pnpm hosted:install <pushed sha of this checkout> <consumer dir>   # once; needs network
pnpm test:browser:content-ai:real-cli -- --provider claude-cli --consumer <consumer dir> --plan
pnpm test:browser:content-ai:real-cli -- --provider claude-cli --consumer <consumer dir> --yes
```

- `--plan` prints the target data, provider, the one planned model call and
  the limits, and runs nothing; without `--yes` nothing runs either.
- The consumer's installed hosted-content payload must equal this checkout.
  The scratch host is a fresh copy of the checkout's `article-cms` fixture over
  that consumer's `node_modules`, with its own SQLite data in a temp dir; no
  existing workspace or data is opened.
- Exactly one model call (one title-only proposal for the "welcome" article);
  a second call is refused, every step runs once, and there is no retry until
  success and no fallback to the fake. `--timeout-ms` bounds the reply
  (default 180000).
- `--max-minutes` (default 10, at most 30) is a deadline for the whole run,
  set before the scratch host is created. The steps run as one process group
  (host, CLI). At the deadline their HTTP requests and the provider
  call are cancelled (the CLI's own process group is killed) and the host is
  closed; whatever is still running after a 15 s grace period is
  killed, and on Linux so is any process carrying the run's environment marker.
  Nothing outside the run is signalled, and Ctrl+C stops the run the same way
  (recorded as `interruptedIn`). The result is then written as `fail`
  with `deadline.timedOutPhase` naming the step (or `cleanup` when cleanup
  overran its grace), and the scratch host is removed unless `--keep`.
  `node scripts/content-ai/verify-real-cli-deadline.mjs --consumer <dir>` checks
  this with the fake CLI and proof-only stalls (a request that never answers, a
  render that never finishes, a provider that never replies, a stuck cleanup, Ctrl+C)
  and runs in CI; a fake dry run may run in CI, a real run never does.
- Steps: provider status → publish A, save B → prepare → rendered candidate →
  Apply → restart and recover the Apply → Undo → restart and recover the
  Undo, each through the host's HTTP API. They are judged by the changed field (title only), the saved
  values, the unchanged body, summary, author and published values, AI
  provenance, and receipt/history invariants — never by the wording, and the
  model call count must stay 1 through every recovery.
- A provider that is not ready records `blocked` (exit 3) without a model
  call. Results go to `verification/content-ai/real-cli/`; a dry run with the
  repository fake CLI (`--executable scripts/fixtures/assistant/fake-claude-cli.mjs
  --allow-fake-executable`) is labelled as such and written to
  `test-results/content-ai-real-cli-dry-run/` only.

Three different claims, recorded separately:

- **Configured**: `--provider` and `--executable` name the CLI; nothing is known
  about it yet.
- **Available**: the local status check passed (installed, supported version,
  signed in where the CLI can tell). The banner and `provider-status` show it; a
  check that cannot decide is `unknown`, never "signed in". No model was asked.
- **Exercised with a real model**: a `--yes` run whose result is labelled
  `normal-login real CLI inference` and `pass`. Only this row is model evidence.

**Still outstanding:** a Content-AI journey with a real model through
`claude-cli`, `codex-cli` or `anthropic` (the **Real CLI usage** row above)
and the **Physical device** row. Neither is claimed by the fake lanes or a
dry run.

## Production delivery runs from main CI

Hosted-demo production delivery is enabled
(`scripts/hosted-demo/delivery-state.mjs` is `"enabled"`): a successful `main`
push CI run deploys its verified artifacts. Local work never deploys; see
[hosted demo](./hosted-demo.md).

## Changes from the earlier plan

- **Added:** explicit provider selection (`fake`, `claude-cli`, `codex-cli`,
  `anthropic`) without fallback; the Claude Code and Codex CLI providers with
  fixed restricted profiles; a deterministic fake provider and fake CLI
  executables on the same structured reply contract; real-binary harnesses;
  the persistent local AI host; the Hosted Content editorial API with durable revision history; the
  installed Article CMS consumer; native Content history behind the shared
  editorial boundary; Content-AI for the Article text fields the host's
  field policy allows (title, summary and body).
- **Replaced:** completion no longer waits for direct Anthropic API live
  inference or for production delivery. Real use is verified with each
  CLI's normal sign-in through an opt-in command.
- **Deferred:** Pinsel API migration and production settings; production
  resources, remote D1, Access, a real Git publisher, Cloudflare delivery and
  releases; Content-AI edits to non-text fields (references and assets);
  arbitrary HTML/CSS/JSX and new components;
  task-specific draft branches, partial Apply and Markdown range edits;
  Windows-native CLI support; physical-device checks.
