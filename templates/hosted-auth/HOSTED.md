# Private workspace

Use Node 26.15.0 and pnpm 12.30.1. Install from the committed Git lock with
`pnpm install --frozen-lockfile`. Disposable preview output needs its original
packed overrides in a scratch copy first. Install the matching browser with
`pnpm exec playwright install chromium`. Reserve loopback port 4177.

Run `pnpm auth:setup`, `pnpm auth:migrate` again and `pnpm auth:status`.
These commands use separate local Teams and content D1 databases under
`.local-auth`. The insert runs only for a missing sample row. They never modify
authoring storage. `pnpm auth:proof` starts a separate disposable installation
at http://127.0.0.1:4177 and drives Chromium through enrollment and re-entry.
Set PROOF_LOCALE to ja for Japanese. Only this process simulates Google, accepts
.test mail into memory and blocks unhandled outbound requests. It closes on
completion. Do not expose the process or log request bodies, cookies or URLs.

## Application boundary

Worker output lives in dist/auth, separate from dist-site. Build visitor files with `pnpm build:site` and the two Workers with
`pnpm auth:build`. Bind only dist-site as PUBLIC with Worker-first routing
for every request. Disable alternate asset origins, fallback routing and direct
access to private storage. The visitor root and its compiled JS, CSS and
content-addressed public PNGs are public. Never put private data in that build.
Keep the CLI studio on a trusted local machine. Never serve the source tree,
CMS, editor build, proof entry or development server. The application serves
/team, /signin, /settings and /workspace/studio. The project guard requires
active membership on reads and an admin and matching Origin for approval.
Machine tokens do not grant personal access. No public enrollment is enabled.

Use hosted/bindings.example.json as an inventory, not a deployment configuration.
Bind DB to Teams only, CONTENT to a distinct database with hosted/content.sql,
and any authoring store separately. The schema alone leaves the workspace unavailable.
Before admitting traffic, provision the studio review in CONTENT with
`INSERT INTO review (project, title) VALUES ('studio', ?)`, binding the reviewed
title once. Preserve existing rows during upgrades. Only the local migration
seeds sample content. A missing table or studio row returns 503 from /ready
and authorized workspace reads and approvals. Approval changes one pending
row and returns 303. A repeated approval returns 409.

Set AUTH_ORIGIN to the exact canonical HTTPS origin without path or trailing
slash and LOCALE to en or ja. Use the platform secret store for AUTH_SECRET,
BOOTSTRAP_EMAIL, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Never commit
values. Generate a random AUTH_SECRET of at least 32 characters.
Set BOOTSTRAP_EMAIL only
for the designated first administrator. After verified enrollment remove that
setting and confirm /ready remains 204. Keep another verified administrator
before removing access. Use an existing enabled login for recovery and
/signin/reset with a fresh password code. Never reset the installation ledger
or reassign a provider identity to recover an account.

## Private sender and Google

Connect MAIL only through a private service binding with no public routes,
preview or development URL. Match AUTH_ORIGIN exactly. Configure a verified
FROM and bind OUTBOUND to an internal sender accepting POST /send at
https://sender.internal with JSON fields from, to, subject and text. Keep
provider credentials in that sender alone. Require a 2xx only after acceptance.
The private MAIL endpoint takes POST https://mail.internal/code with email,
code and origin. Only google-link and password-set may add purpose. Reject
everything else. An uncertain handoff must not be retried automatically.
Test sender readiness separately. /ready cannot prove delivery.

Omit both Google settings to disable Google. Otherwise register the exact
origin plus /api/auth/callback/google, provision both GOOGLE_CLIENT_ID and
GOOGLE_CLIENT_SECRET as secrets. Keep only the runtime's openid and email
scopes. Sign in with an existing method first and confirm the matching address
before connecting. Cancel leaves the existing login intact.

## Staged activation and rollback

Verify a coordinated backup of both databases before migrating. Apply
applyTeamsMigrations(DB) then applyTeamsCredentialMigrations(DB) from
zudo-composer/hosted-teams. Inspect both migration status ledgers for pending,
unknown and mismatched checksums. Roll out the sender first, then the schema,
then the new app. Older configurations omit PASSWORDS and continue to use
the core schema. Enable PASSWORDS=enabled only after measuring the exact
Worker with two simultaneous requests under the target CPU and memory limits.
Leave it omitted if capacity is unknown. Never reduce scrypt cost. Check
/ready for 204 and separately verify content, sender and each enabled login.
Disable passwords by removing the flag, leaving extension tables intact.
Keep a working alternative login before disabling a provider. Do not roll back
populated tables. A database restore loses later updates and may revive revoked
sessions or grants. Reconcile membership and invalidate stale access before
reopening traffic. A backup cannot recover unavailable provider credentials.
