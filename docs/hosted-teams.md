# Hosted teams (core)

`zudo-composer/hosted-teams` is the portable sign-in and team core for a hosted
Composer installation, the way a headless CMS service works: people are global
to the installation, and each **project** (one Site Project / Hosted Content
site) is its own team. Creating a project creates its team in the same D1
statement, with the creator as admin. It runs in a Worker or in Node, has no
DOM or UI runtime and imports no third-party package. Pages (sign-in, account,
members, audit) and the OAuth authorization server build on it separately.
The demo hosts and hosted demo editors keep mock sign-in only.

`zudo-composer/hosted-teams/testing` holds the test doubles: an in-memory MAIL
sink, a simulated Google provider and an outbound recorder that blocks
everything else.

## Bindings

The names are the operator contract.

| Binding | Kind | Notes |
| --- | --- | --- |
| `DB` | D1 | The installation's own database. Do not share it with Hosted Content storage, which refuses foreign tables. |
| `MAIL` | service binding | Private mail Worker; see the mail contract. |
| `AUTH_ORIGIN` | variable | Exact canonical origin without a trailing slash (`https://…`; `http://127.0.0.1:<port>` only locally). |
| `AUTH_SECRET` | secret | At least 32 characters. Rotating it signs everyone out. |
| `BOOTSTRAP_EMAIL` | secret | First administrator; remove it after enrollment. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secrets | Optional. Without both, Google endpoints answer 404 and codes keep working. |
| `APP_CLIENTS` | variable | JSON array of `{ id, project, redirect, scopes }`; scopes from `read`, `propose`, `publish`. |

Host options that are not bindings: `projectCreation`
(`bootstrap-only` default, `founders`, `any-verified-user`, recorded on the
installation at bootstrap) and `bootstrapProject` (`{ id, name }`, required
for `bootstrap-only`).

## Schema and migrations

`TEAMS_MIGRATIONS` are numbered up/down migrations (statements separated by
`\n-- next\n`). `applyTeamsMigrations(db)` applies every pending one in a single
D1 batch together with ledger rows in `team_migrations` holding
SHA-256(up + down); a changed migration is refused and fails readiness.
`applyTeamsMigrations(db, { down: true, target })` rolls back.

Tables: `user`, `session`, `account`, `verification` (Better Auth core
shapes; `session.token` holds a digest, `account` never stores provider
tokens), `team_installation`, `team_projects`, `team_project_members`
(`project_id, user_id, role, changed_by`), `team_invitations`, `team_codes`
(digests only), `team_audit` (actor, subject, project, event, time),
`team_oauth_grants`, `team_oauth_codes`, `team_oauth_tokens`.

Triggers keep the invariants in the database: project creation adds the admin
membership and audit row; the last admin of a project cannot be demoted or
revoked; revoking deletes that member's app grants (and their codes and tokens)
for that project and deletes their sessions only when no active membership
remains; redeeming a bootstrap or invitation code enrolls atomically.

## Sign-in and sessions

- Email codes: 128-bit, 15 minutes, single use, one per address per minute,
  stored as SHA-256 digests. `issueLoginCode` returns an outcome for the host,
  but the public answer must be identical for every outcome. Pass the Worker's
  `ctx.waitUntil` as the fourth argument (`{ waitUntil }`) so the mail handoff
  happens after the response and its round trip cannot hint at membership; the
  outcome is then `queued`. `redeemCode`
  answers `null` alike for every invalid, expired, consumed or cancelled code.
- Sessions: `__Host-zc-session` (HttpOnly, Secure, SameSite=Lax, Path=/, no
  Domain), an HMAC-signed random token, eight hours absolute, never refreshed.
- Google: Authorization Code + PKCE S256, `openid email`, callback exactly
  `<AUTH_ORIGIN>/api/auth/callback/google`. A signed-in member connects first;
  sign-in then needs both the subject and the verified email to match an active
  person. The state is single use, bound to the starting browser and session.
- Writes need a same-origin `Origin` header (`sameOrigin`); post-write
  redirects use `safeReturnPath`, never a request-supplied absolute URL.

## Mail contract

`POST https://mail.internal/code` with JSON `{ email, code, origin }`. A 2xx
is `accepted`; a non-2xx with `X-Composer-Mail-Handoff: rejected` is
`rejected`; anything else is `unconfirmed` and is never retried.

## Guards

`withProjectMember(request, env, projectId, minRole, handler)` resolves the
person and their role before any private read: 403 for a cross-origin write,
401 without a session, 404 for a non-member or unknown project, 403 below
`minRole`. `projectMemberAuthorizer(env, projectId, { refuse })` is the
`authorize` callback for `createHostedContentService`; pass
`message => new HostedContentError("forbidden", message)`.

`readinessResponse(request, env)` answers a bodyless 204 or 503.

## Verification

`pnpm hosted-teams:check` runs the unit tests and
`fixtures/hosted-content-consumer/teams-proof.mjs` on local workerd and D1.
