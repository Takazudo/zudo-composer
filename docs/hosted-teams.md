# Hosted teams

`zudo-composer/hosted-teams` is the portable sign-in and team core for a hosted
Composer installation, the way a headless CMS service works: people are global
to the installation, and each **project** (one Site Project / Hosted Content
site) is its own team. Creating a project creates its team in the same D1
statement, with the creator as admin. It runs in a Worker or in Node, has no
DOM or UI runtime and imports no third-party package. Pages (sign-in, account,
members, audit) build on it separately; the OAuth authorization server is the
sub-entry `zudo-composer/hosted-teams/oauth` (see [App access](#app-access-oauth-21)).
The demo hosts and hosted demo editors keep mock sign-in only.

`zudo-composer/hosted-teams/testing` holds the test doubles: an in-memory MAIL
sink, a simulated Google provider and an outbound recorder that blocks
everything else.

## Product model

| Concept | Rule |
| --- | --- |
| Person | Global to the installation. Signs in with a one-time email code, or with Google after connecting it. |
| Project | The unit of content: one Site Project / Hosted Content site. Creating a project creates its team in the same D1 batch; the creator becomes admin. There is no team without a project. |
| Roles | `admin`, `member`, `revoked`, per project. One person can hold a different role in each project. The last admin of a project cannot be demoted or revoked (database trigger). |
| Invitation | An admin invites an email address to one project; the person joins as `member` by redeeming the emailed code. |
| Revocation | Ends access to that project at once and deletes the person's app grants and tokens for it; sessions stay valid for their other projects. |
| Bootstrap | `BOOTSTRAP_EMAIL` enrolls the installation's founder once; with `bootstrap-only` the fixed `bootstrapProject` is created with the founder as admin. |
| Project creation | Installation option `projectCreation`: `bootstrap-only` (only the fixed project), `founders` (the founder may create more), `any-verified-user`. |

Capabilities come from one exported table, `ROLE_CAPABILITIES`:

| Capability | member | admin |
| --- | --- | --- |
| Sign in, read drafts and published Content, prepare and review changes, publish reviewed changes, connect own apps | yes | yes |
| Manage the team (invite, resend, cancel, change roles, revoke) | | yes |
| Manage registered app clients and read credentials | | yes |
| Change project settings, read the audit log | | yes |

Every protected request rechecks membership and role for the addressed project.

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
`team_oauth_grants`, `team_oauth_codes`, `team_oauth_tokens` (digests only),
`team_read_credentials` (digests only).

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
  `<AUTH_ORIGIN>/api/auth/callback/google`. A member connects from Settings or confirms a
  fresh email code during console sign-in. Subsequent sign-ins need both the
  subject and verified email to match an active person. The state is single use, bound to the starting browser and session.
- Writes need a same-origin `Origin` header (`sameOrigin`); post-write
  redirects use `safeReturnPath`, never a request-supplied absolute URL.

## Mail contract

`POST https://mail.internal/code` sends JSON `{ email, code, origin }` for
sign-in, bootstrap and invitations. Only Google connection confirmation adds
`purpose: "google-link"`. Use it to tell recipients to enter the code in the
original open confirmation form within ten minutes of starting the connection.
Do not direct them to `/signin` or restart the countdown on resend. Hosts with
strict request validation must accept this optional field before adoption.

A 2xx response means `accepted`. A non-2xx response with
`X-Composer-Mail-Handoff: rejected` means `rejected`. Any other result is
`unconfirmed`. Composer never retries delivery.

## Guards

`withProjectMember(request, env, projectId, minRole, handler)` resolves the
person and their role before any private read: 403 for a cross-origin write,
401 without a session, 404 for a non-member or unknown project, 403 below
`minRole`. `projectMemberAuthorizer(env, projectId, { refuse })` is the
`authorize` callback for `createHostedContentService`; pass
`message => new HostedContentError("forbidden", message)`.

`readinessResponse(request, env)` answers a bodyless 204 or 503.

## App access (OAuth 2.1)

`zudo-composer/hosted-teams/oauth` is a per-project OAuth 2.1 authorization
server for the registered `APP_CLIENTS`. Each client is public (no secret),
bound to one project, has one exact callback and a maximum scope list.

```ts
import { createOAuthServer, withBearer } from "zudo-composer/hosted-teams/oauth";

const oauth = createOAuthServer({
  resources: [
    { path: "/mcp", projectId: "pinsel", scopes: ["read", "propose"] },
    { path: "/api/content/v1", projectId: "pinsel", scopes: ["read"] },
  ],
  signInPath: "/signin",                 // receives ?back=<authorization URL>
  connectionsPath: "/account/connections",
  // renderConsent, renderError, renderConnections: optional view overrides
});
// In fetch(): const answer = await oauth.handle(request, env); if (answer) return answer;
```

| Path | Method | Purpose |
| --- | --- | --- |
| `/.well-known/oauth-authorization-server` | GET | RFC 8414 metadata: endpoints, `code`, `S256`, auth method `none`, scopes |
| `/.well-known/oauth-protected-resource<path>` | GET | RFC 9728 metadata for each configured resource |
| `/oauth/authorize` | GET, POST | Consent (signed-in member, same-origin POST) |
| `/oauth/token` | POST (form) | `authorization_code` with PKCE, `refresh_token` |
| `/oauth/revoke` | POST (form) | RFC 7009; always 200 |
| `connectionsPath` | GET, POST | Connected apps: list, revoke (`grant` field) |

Scopes: `read` (published Content and the drafts members see), `propose`
(the remote MCP propose profile: Content-AI field proposals), `publish`
(issued and enforced here; the endpoint is the host's, see [Remote publish](#remote-publish)). A request asks
for scopes within the client's maximum (`offline_access` is accepted and
ignored); the consent page offers the intersection with the resource's
scopes and with what the member's role may grant (`grantableScopes`), with
nothing preselected.

- **Authorization request.** `response_type=code`, `client_id`,
  `redirect_uri`, `state` (required, at most 256 characters), `scope`,
  `resource` (the absolute URL of a configured resource of the client's
  project), `code_challenge` and `code_challenge_method=S256`; `plain` is
  refused. Until the client and its exact callback are validated (`clientFor`;
  only a loopback `http://127.0.0.1/callback` registration matches any port),
  every problem is an error page, never a redirect. After that, errors go to
  the callback with `error`, `state` and `iss`. A signed-out person is sent to
  `signInPath`, which the host must serve: carry `back` through the code
  forms and answer the verification with a 303 to `safeReturnPath(back)`
  (the headless reference Worker's `/auth/signin` is the minimum). A
  non-member gets a 403 page.
- **Consent.** Same-origin POST with `decision=allow|deny` and one `scope`
  field per chosen scope. Allow creates the grant (replacing the member's
  earlier connection of the same client to the same project), a code and a
  `client-grant` audit row, then answers 303 to the callback with `code`,
  `state` and `iss`. The consent page's CSP allows form submission to the
  callback's origin only.
- **Codes.** 32 random bytes, single use, 60 seconds, stored as SHA-256
  digests together with the exact callback, the resource and the PKCE
  challenge. Client, callback, expiry, resource and PKCE verifier are all
  checked before the code is consumed, so a failed exchange (a leaked code
  with a wrong verifier, another callback) leaves it usable until it expires.
  Only a second exchange that passes every check counts as reuse: it revokes
  the connection (`code-reuse-revoked`).
- **Tokens.** Opaque. Access tokens (`zca_…`) last 15 minutes; refresh tokens
  (`zcr_…`) rotate on every use and expire with the connection, 30 days after
  the code exchange. Both are HMAC-derived from `AUTH_SECRET`, the grant and a
  turn number, and stored only as SHA-256 digests. Repeating a refresh within
  one minute returns the same successor pair only while neither successor
  token has been used: not the successor refresh token, and not the successor
  access token on any bearer call (its first accepted use is recorded in
  `team_oauth_token_uses`). A spent refresh token presented after its
  successor was used, or after the minute, revokes the whole connection
  (`refresh-reuse-revoked`). The remaining window: for up to one minute after
  a rotation, and only until the rightful client first uses either new token,
  someone else holding the old refresh token receives the same live pair
  without detection; reuse is detected as soon as either party uses it. A
  refresh that fails for an ordinary reason (the member left, the connection
  ended, the successor access token was revoked) answers `invalid_grant`
  without a theft audit row. Token answers are `Cache-Control: no-store`;
  the token and revocation endpoints refuse an `Authorization` header and
  never read cookies. Form bodies on every endpoint are limited to 16 KiB:
  a larger `Content-Length` is refused before reading, and a body without
  one is read through a byte cap (413; `invalid_request` on the token and
  revocation endpoints). CORS (`*`, no credentials) is offered on the metadata,
  token and revocation endpoints only.
- **Revocation.** RFC 7009: revoking a refresh token ends the connection;
  revoking an access token deletes that token. `revokeConnection` (Connected
  apps) deletes the grant and all of its codes and tokens at once. Revoking a
  member deletes their grants for that project (database trigger). Each is
  audited (`token-revoked`, `app-grants-revoked`); app-access audit rows name
  the client id as their subject.

### Protecting a resource

`withBearer(request, env, { projectId, scope, resource, readCredentials? }, handler)`
(or `resolveBearer` for a result object) verifies the `Authorization: Bearer`
token on every call: digest match, expiry, the resource it was issued for, the
grant, the client still registered for the project and scope, and the
member's current role. It records `last_used` on the grant and the access
token's first accepted use. `scope` may be a
list, meaning any one of them; the principal reports the scopes it holds.
Missing or unusable tokens get 401 with
`WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource<path>"`
(plus `error="invalid_token"` when a token was sent); a valid token without
the scope gets 403 `insufficient_scope`. Cookies are never read.

For the remote MCP (`zudo-composer/hosted-content/mcp`), call
`resolveBearer` in `authenticate` with `scope: ["read", "propose"]` and pass
the principal's scopes as the grant's `scopes`, so `read` tools need `read`
and proposal tools need `propose` on every call; pass `bearerChallenge` as the
transport's `challenge`. See `fixtures/hosted-content-consumer/headless/worker.mjs`.

### Read credentials for build machines

`issueReadCredential(env, adminId, projectId, { label, expiresInDays? })`
returns a `zcb_…` token once and stores its digest; `listReadCredentials` and
`revokeReadCredential` are admin only. A credential belongs to the project,
not to the admin who issued it, and works only where a route passes
`readCredentials: true` (the published read API). Issue and revocation are
audited (`read-credential-issued`, `read-credential-revoked`). A read API
that should stay public simply skips `withBearer`.

`listConnections(env, userId, projectId?)` returns the person's live
connections (client, project, scopes, created, last use, expiry).
`pruneOAuth(db)` removes expired codes, connections, access tokens, spent
refresh tokens past their grace and expired read credentials.

## Remote publish

A member publishes reviewed content from their own Composer workspace to the
hosted store over HTTP. The endpoint is Hosted Content's; the guard and audit
are hosted teams'; the host joins them, so neither entry imports the other.

```ts
import { createComposerPublishEndpoint } from "zudo-composer/hosted-content";
import { openExistingD1HostedStorage } from "zudo-composer/hosted-content/d1";
import { authorizePublish, createOAuthServer, recordContentPublished } from "zudo-composer/hosted-teams/oauth";

const PUBLISH = "/api/publish";
const oauth = createOAuthServer({ resources: [{ path: PUBLISH, projectId: "pinsel", scopes: ["read", "publish"] }], /* … */ });
// In fetch(), after oauth.handle():
const endpoint = createComposerPublishEndpoint({
  path: PUBLISH,
  storage: () => openExistingD1HostedStorage(env.CONTENT_DB),
  digest, validate, createId, now,
  authorize: (request, action) => authorizePublish(request, env, { projectId: "pinsel", resource: PUBLISH }, action),
  record: ({ digest, actorId }) => recordContentPublished(env, "pinsel", actorId, digest),
});
const answer = await endpoint(request); // null outside <PUBLISH>/plan and <PUBLISH>/apply
```

Register the CLI as a loopback client in `APP_CLIENTS`:
`{ "id": "composer-cli", "project": "pinsel", "redirect": "http://127.0.0.1/callback", "scopes": ["read", "publish"] }`.

| Request | Body | Answer (200) |
| --- | --- | --- |
| `POST <path>/plan` | `{ "source": ComposerPublishSource }` | `{ "ok": true, "plan": ComposerPublishPlan }` |
| `POST <path>/apply` | `{ "source": …, "digest": "<approved plan digest>" }` | `{ "ok": true, "receipt": { "status", "digest", "publishedBy", "baseline", "definition", "counts"? } }` |

- **Authorization** runs before the body is read, from the bearer token only;
  cookies are never read. `authorizePublish` accepts `read` or `publish` to
  plan and only `publish` to apply, and `resolveBearer` rechecks the grant, the
  client and the member's current role (admin or member) on every call. Read
  credentials are refused. Refusals are the guard's 401 (with the
  `resource_metadata` challenge) and 403 `insufficient_scope`.
- **Apply** is `applyComposerPublish` against the store's own head: it
  re-plans, refuses a different digest, a moved `basedOn` or hosted drafts
  (409 `baseline-conflict`), commits only on the planned head version, never
  retries, and keys its receipt by the digest, so a retry after an unknown
  outcome answers `already-applied`. Revisions name the member as actor, and the
  receipt stores them as `publishedBy`.
- **Audit.** `recordContentPublished` writes one `content-published` row per
  digest (actor = member, subject = digest, project) and answers the recorded
  publisher, which the receipt reports as `publishedBy`. On `already-applied`
  the hook's `actorId` is the original publisher from the stored receipt, never
  the member retrying. If recording fails
  the endpoint answers 500 `record-failed`; sending the same publish again
  answers `already-applied` and records it.
- **Errors** are `{ "ok": false, "error": { "code", "message" } }`: 400
  `invalid-request`, 405, 413 over `maxBytes` (default 8 MiB), 415 without
  `application/json`, 422 `invalid-value` (structural check or the host's
  `validate`, whose message is shown), 409 conflicts, 500 with an unknown
  outcome. Every answer is `Cache-Control: no-store`.

### The CLI

```sh
zudo-composer hosted login --origin https://cms.example --client composer-cli [--project pinsel] [--scope "publish"] [--no-open]
zudo-composer hosted plan --remote https://cms.example --source source.json --output reviewed.json
zudo-composer hosted publish --remote https://cms.example --plan reviewed.json --approve <plan digest>
zudo-composer hosted logout --origin https://cms.example
```

- **Login** reads the resource and authorization-server metadata (the
  authorization server must be the same origin), starts a one-shot listener on
  `127.0.0.1` at a random port, and asks for `code` with PKCE S256, a 256-bit
  `state` and the exact callback `http://127.0.0.1:<port>/callback`, repeated
  at the token endpoint. It prints the sign-in URL and opens a browser only
  through a fixed opener without a shell (`open`, `rundll32`, or `xdg-open` on
  a desktop session); `--no-open` only prints. A `/callback` without this
  sign-in's `state` gets 400 and is ignored, so a stray or forged request
  cannot end the sign-in; the first one with the matching `state` settles it
  (a code, or a refusal for an `error` answer or a foreign `iss`) and the
  listener closes. It times out after `--timeout` seconds (default 300). `--origin` is
  `https://…`, or `http://127.0.0.1:<port>` for local tests.
- **Credentials** go to `$XDG_CONFIG_HOME/zudo-composer/hosted-credentials.json`
  (else `~/.config/zudo-composer/`, `%APPDATA%\zudo-composer` on Windows): a
  0600 file in a 0700 directory, written atomically, one entry per origin
  (`client`, `project`, `scope`, `resource`, endpoints, the token pair and its
  expiry). A path inside any Git work tree is refused, rechecked before every
  write (login, refresh, logout), and a file other users can read or another
  user owns is refused. Tokens never appear in output, logs or arguments.
- **Refresh** happens before expiry and once after a 401 `invalid_token`,
  under a lock file so two commands never rotate one token. The lock holds an
  owner token (pid and a random value) and is removed only by its owner; it
  counts as abandoned after 5 minutes, well past the longest hold (two 30 s
  refresh requests). Every rotated
  refresh token is stored. A refresh whose answer was lost is sent once more
  with the same token; the server's replay grace returns the same pair while
  neither new token was used. `invalid_grant` (revoked, expired, no longer a
  member) deletes the stored entry.
- **Plan** writes a reviewed plan file (`kind: "zudo-composer-reviewed-publish"`,
  the remote, the source and the plan) and refuses to overwrite one. **Publish**
  refuses a digest other than the file's or another remote before sending,
  then checks that the receipt names the approved digest (otherwise it exits
  non-zero: the outcome is unknown) and prints `status`, `publishedBy` and the
  receipt. For `already-applied` and `up-to-date` it also says on stderr who
  published the digest and that nothing new was written. **Logout** revokes the refresh token (ending the
  connection) and deletes the entry.

The source is the host's `ComposerPublishSource` (for Pinsel,
`pinselPublishSource(...)` written as JSON). The direct D1 apply stays for
local proofs.

## Verification

`pnpm hosted-teams:check` runs the unit tests,
`fixtures/hosted-content-consumer/teams-proof.mjs` and
`fixtures/hosted-content-consumer/oauth-proof.mjs` (a scripted MCP client:
discovery, PKCE consent with a subset, allowed and refused tools, refresh,
replay, reuse revocation, Connected apps and member revocation) and
`fixtures/hosted-content-consumer/publish-proof.mjs` (the installed CLI's
`hosted login|plan|publish|logout` for two members: publish, retry, read-only
grant and revoked member refused, private credential file) on local workerd
and D1.

## Console pages

`zudo-composer/hosted-teams/console` renders the account and team pages on
top of these services, server-side and without client JavaScript:

```ts
import { createTeamsConsole } from "zudo-composer/hosted-teams/console";
import stylesheet from "zudo-composer/hosted-teams/console.css"; // as text (a Wrangler Text rule or `?raw`)

const teamsConsole = createTeamsConsole({
  stylesheet, locale: "ja", projectCreation: "bootstrap-only",
  bootstrapProject: { id: "pinsel", name: "Pinsel" },
});
export default { fetch: (request, env, ctx) => teamsConsole.fetch(request, env, ctx) };
```

Without `stylesheet`, serve `console.css` yourself (for example from static
assets) at `stylesheetHref`. `handle()` answers `null` for paths the console
does not own so a host can route the rest; `fetch()` answers its 404 page.
Other options: `basePath` (for example `/account`), `labels` (overrides for
the `en` or `ja` table), `views` (replace any of the `TeamViews` renderers;
build markup with the escaping `html` template), `connectedApps` and
`revokeConnectedApp` (default: the viewer's grants from `listConnections`
and `revokeConnection` of `zudo-composer/hosted-teams/oauth`),
`editorHref`, `projectLinks` (the host's own pages for a project, such as a
read-credentials page; same-origin paths only, chosen per role; an admin sees
them after Members and Audit log, a member sees them alone), and `homePath`
(where the host serves the project list when its root is something else, such
as an editor at `/`: the console's links and redirects to the list go there
with their query, and the host routes that path to the console's root). A
project's `editorHref` is a button on the project list and on each of the
project's pages.

The pages have the editor's look. They follow the reader's system for light
and dark, unless the cookie `zudo-composer-theme` says `light` or `dark`; the
hosted editor writes that cookie from the appearance chosen in it. Times are
in the reader's own zone, which Cloudflare gives as `request.cf.timezone`, and
in UTC where the request carries none.

### A page of the host's own

`hostPage()` draws a page the host routes itself in the same frame: the
project's name, the way to its editor and its tabs, with the page's own link
among `projectLinks` open. A guest is sent to sign in and back, and someone
without `minRole` gets the console's 403 or 404 page. The host still guards
its own writes, for example with `withProjectMember`. Build the body from
`html`, `field`, `notice`, `errorSummary`, `formatTime` and `consoleIcon`, and
from the classes of `console.css` such as `zc-teams-section` and
`zc-teams-table`:

```ts
import { formatTime, html } from "zudo-composer/hosted-teams/console";

return teamsConsole.hostPage(request, env, {
  title: "Backups", projectId: "pinsel", minRole: "admin", href: "/projects/pinsel/backups",
  body: async (context, viewer) => html`<h1 class="zc-teams-title">Backups</h1>
<p class="zc-teams-intro">Last run: ${formatTime(await lastRun(viewer), context)}</p>`,
});
```

### App consent in the console look

`teamsConsole.oauthPages` holds the options that make the authorization
server's pages part of the console: console-styled `renderConsent`,
`renderError` and `renderConnections`, the console `stylesheet`, its
`signInPath` (which carries `back` through the code and Google forms and
returns there after signing in) and `connectionsPath` `<basePath>/settings/apps`.
The authorization server keeps its own headers, so the consent page's CSP
still allows `form-action` to the client's callback origin. Route the
authorization server before the console:

```ts
import { createOAuthServer } from "zudo-composer/hosted-teams/oauth";

const oauth = createOAuthServer({ resources: [{ path: "/mcp", projectId: "pinsel", scopes: ["read", "propose"] }], ...teamsConsole.oauthPages });
export default {
  fetch: async (request, env, ctx) => await oauth.handle(request, env) ?? teamsConsole.fetch(request, env, ctx),
};
```

A host that keeps its own views passes them through `views` (`consent`,
`oauthMessage`, `connections`) or straight to `createOAuthServer`.

| Method | Path | Who | Result |
| --- | --- | --- | --- |
| GET | `/signin` | guest | Email form, code form, Google button when configured; a same-origin `back` is carried in the forms |
| POST | `/signin/code` | guest | Always 303 to `/signin?sent=1` (400 only for a malformed address); mail goes through `ctx.waitUntil` |
| POST | `/signin/verify` | guest | 303 to `back`, or to `/`, with the session; or 400 with the error summary |
| POST | `/signin/google`, `/settings/google` | guest / member | 303 to Google (sign-in / connect) |
| GET, POST | `/signin/link` | guest | Review the verified Google address, request a code, confirm the link or cancel |
| GET | `/api/auth/callback/google` | — | Fixed path outside `basePath` |
| GET | `/` | member | Projects with role; create form when the policy allows |
| POST | `/projects` | creator | 303, or 400 / 403 / 409 |
| GET, POST | `/settings`, `/settings/profile` | member | Profile, Google, connected apps, sign-out |
| POST | `/settings/apps/revoke` | member | Disconnect the app grant named by the `grant` field: 303, 400, or 409 when it is gone |
| POST | `/signout` | member | 303 to `/signin` |
| GET | `/projects/<id>/members` | admin | Members and invitations; members 403, others 404 |
| POST | `/projects/<id>/invite`, `/resend`, `/cancel`, `/role` | admin | 303, 400, 409, or 503 for a mail failure |
| GET, POST | `/projects/<id>/members/<user>/revoke`, `/projects/<id>/revoke` | admin | Confirmation page, then 303 |
| GET | `/projects/<id>/audit` | admin | Audit rows with names, 50 per page |

Every response carries `Content-Security-Policy: default-src 'none';
style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors
'none'; base-uri 'none'`, except that a page showing a Google button adds
`https://accounts.google.com` to `form-action`, because browsers apply
`form-action` to the redirect a form post follows. Pages carry
`PRIVATE_HEADERS`: `Referrer-Policy: same-origin` and `Cache-Control: private,
no-store, no-transform` (Cloudflare adds its analytics script to a zone's pages,
and this policy would block it). Errors render a summary whose heading takes
focus through `autofocus` and links to each field.

`pnpm test:browser:hosted-teams` drives these pages in Chromium against the
reference host in `fixtures/hosted-teams-console/` (local workerd and D1,
in-memory MAIL, simulated Google, every other request blocked), including an
app consent for a synthetic registered client: a signed-out start, sign-in
back to the request, a chosen subset, the redirect to its loopback callback,
the grant on Settings and its disconnection. Then it draws nine pages at
1280, 768, 390 and 320 px in both appearances: none may be wider than its
window, and axe may find nothing. It owns port 4177 and the callback port 4178
and writes the screenshots to `test-results/hosted-teams-console/`.

## Google sign-in setup

1. In Google Auth Platform, create an OAuth consent screen (External; Testing
   is enough for `openid email`, which needs no listed test users) and a
   **Web application** client.
2. Add exactly one authorized redirect URI: `<AUTH_ORIGIN>/api/auth/callback/google`.
   No trailing slash, no wildcard, no JavaScript origin.
3. Request only `openid` and `email`.
4. Store the client id and secret as the Worker secrets `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`. Until both exist the Google controls are hidden and
   the endpoints answer 404; email codes keep working.

Google never creates a person, changes a role or grants API access. A signed-in
member can connect Google from Settings. On the hosted console, a visitor who
chooses Google before connecting it can also finish directly during sign-in.

1. A matching linked subject and verified email sign an active member in as
   usual. Otherwise, after a valid Google response, the console shows the
   address Google verified and asks whether to connect. This page and the
   code request give the same response for an unknown address, a pending
   invitation, an unavailable connection or an eligible member.
2. Request a fresh code and choose **Connect Google and sign in** within ten
   minutes. The code goes only to an eligible existing member at the verified
   address. The normal mail handoff, one-minute resend limit and replacement
   of previous sign-in codes apply. This code is bound to the pending attempt.
   A normal login or invitation code cannot confirm a link, and a link code
   cannot sign in through the ordinary code form.
3. Confirmation rechecks the original member, verified address, active access
   and availability of both the subject and the member’s provider slot. One
   D1 batch links the subject, consumes the proof and creates the session and
   audit events. The member returns to the requested local destination.
   Cancelling discards the attempt and returns to sign-in.

The pending request uses a random HttpOnly browser cookie, a separate form
identifier and a short-lived verification record. It stores no Google tokens.
The standalone `googleCallback` API for hosts without the console still
requires a prior connection.

## Operator checklist

Done outside the code by the installation's operator, never by a development
session:

1. Create the D1 database for `DB`, and a separate one for Hosted Content
   storage (for example `CONTENT_DB`). Migrations are applied by the deploy
   through `applyTeamsMigrations`, never by hand or by reseeding.
2. Set up Cloudflare Email Sending for the sender domain and deploy the private
   mail Worker behind the `MAIL` service binding (no public route). It accepts
   only `POST https://mail.internal/code` under the [mail contract](#mail-contract).
3. Set `AUTH_ORIGIN` (canonical HTTPS origin, no trailing slash) and
   `APP_CLIENTS` (each client: one exact callback, its project, maximum scopes;
   loopback CLI clients as `http://127.0.0.1/callback`).
4. Set the secrets `AUTH_SECRET` (at least 32 random characters, kept stable)
   and `BOOTSTRAP_EMAIL`. Add the Google secrets when the client exists.
5. Disable `workers.dev` and preview URLs; bind only the canonical custom domain.
6. Check `<AUTH_ORIGIN>/ready`: 204 with no body means ready; 503 names no
   reason, so compare bindings with this list.
7. The founder signs in with the code sent to `BOOTSTRAP_EMAIL`, then the
   operator deletes the `BOOTSTRAP_EMAIL` secret.

Never copy a local `cf` or OAuth login into a secret, and never paste a secret
value into an issue, chat, commit or log.
