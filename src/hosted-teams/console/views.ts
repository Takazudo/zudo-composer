// Default server-rendered views of the teams console. Every view returns escaped markup from `html`; none emits a
// script, a style element or a style attribute, so pages work without JavaScript under a default-deny CSP.
import type { TeamRole } from "../roles";
import type { TeamsIdentity } from "../types";
import { html, type SafeHtml } from "./html";
import { fill, type TeamsConsoleLabels, type TeamsConsoleLocale } from "./labels";

export interface ConsoleViewContext {
  labels: TeamsConsoleLabels;
  locale: TeamsConsoleLocale;
  /** Turns a console path (`/settings`) into an href under the console's base path. */
  href(path: string): string;
  stylesheetHref: string;
}
/** A validation or refusal message. `field` is the id of the control it concerns; the summary links to it. */
export interface ConsoleError { message: string; field?: string }
export type ConsoleNav = "projects" | "settings" | null;
export interface ConsoleProjectRef { id: string; name: string; /** Host pages for this project, shown after the console's own tabs. */ links?: readonly ConsoleLink[] }
export interface ConsoleLink { label: string; href: string }
export interface ConsoleProjectRow extends ConsoleProjectRef { role: "admin" | "member"; editorHref: string | null }
export interface ConsoleMemberRow { userId: string; name: string; email: string; role: TeamRole; google: boolean }
export interface ConsoleInvitationRow {
  id: string; email: string; generation: number; issuerName: string | null; expires: number;
  status: "pending" | "accepted" | "cancelled" | "expired"; handoff: "unconfirmed" | "rejected" | "accepted";
}
export interface ConsoleAuditEntry { id: number; recorded: number; event: string; actor: string; subject: string }
/**
 * One connected OAuth app of the viewer. When `revokeAction` (a same-origin path) is given, the row has a disconnect
 * form that posts one field, `grant` = `id`, to it.
 */
export interface TeamsConnectedApp {
  id: string; name: string; projectId: string; projectName?: string; scopes: readonly string[];
  lastUsed: number | null; expires: number | null; revokeAction?: string;
}

interface Feedback { errors: readonly ConsoleError[]; notice: string | null }
/** `back`: the same-origin path to return to after signing in (an OAuth authorization request, for example). */
export interface SignInViewProps extends Feedback { sent: boolean; google: boolean; values: { email?: string }; back?: string | null }
export interface DashboardViewProps extends Feedback { viewer: TeamsIdentity; projects: readonly ConsoleProjectRow[]; canCreateProject: boolean; values: { id?: string; name?: string } }
export interface SettingsViewProps extends Feedback { viewer: TeamsIdentity; google: "connected" | "available" | "disabled"; connectedApps: readonly TeamsConnectedApp[]; values: { name?: string } }
export interface MembersViewProps extends Feedback {
  viewer: TeamsIdentity; project: ConsoleProjectRef; members: readonly ConsoleMemberRow[]; invitations: readonly ConsoleInvitationRow[]; values: { email?: string };
}
export interface ConfirmRevokeViewProps { viewer: TeamsIdentity; project: ConsoleProjectRef; member: ConsoleMemberRow }
export interface AuditViewProps { viewer: TeamsIdentity; project: ConsoleProjectRef; entries: readonly ConsoleAuditEntry[]; olderHref: string | null; newestHref: string | null }
export interface RefusalViewProps { viewer: TeamsIdentity | null; status: 403 | 404 }
export interface DocumentViewProps { title: string; body: SafeHtml; viewer: TeamsIdentity | null; nav: ConsoleNav }
/**
 * The OAuth consent page (`createOAuthServer({ renderConsent })`). The form posts to `action` with `decision` =
 * `allow` | `deny` and one `scope` field per selected scope; nothing is preselected.
 */
export interface ConsentViewProps {
  action: string; clientId: string; project: ConsoleProjectRef; person: { name: string; email: string }; resource: string;
  scopes: readonly { scope: string; description: string }[]; message: string | null;
}
/** An authorization-server error page or the standalone Connected apps page. */
export interface OAuthMessageViewProps { title: string; message: string }
export interface ConnectionsViewProps { person: { name: string; email: string }; connectedApps: readonly TeamsConnectedApp[]; revoked: boolean }

/**
 * Renderers the console composes. A host replaces any subset through `createTeamsConsole({ views })`; the console keeps
 * authentication, form handling, status codes and headers. `document` wraps every page view.
 */
export interface TeamViews {
  document(props: DocumentViewProps, context: ConsoleViewContext): SafeHtml;
  signIn(props: SignInViewProps, context: ConsoleViewContext): SafeHtml;
  dashboard(props: DashboardViewProps, context: ConsoleViewContext): SafeHtml;
  settings(props: SettingsViewProps, context: ConsoleViewContext): SafeHtml;
  members(props: MembersViewProps, context: ConsoleViewContext): SafeHtml;
  confirmRevoke(props: ConfirmRevokeViewProps, context: ConsoleViewContext): SafeHtml;
  audit(props: AuditViewProps, context: ConsoleViewContext): SafeHtml;
  refusal(props: RefusalViewProps, context: ConsoleViewContext): SafeHtml;
  consent(props: ConsentViewProps, context: ConsoleViewContext): SafeHtml;
  oauthMessage(props: OAuthMessageViewProps, context: ConsoleViewContext): SafeHtml;
  connections(props: ConnectionsViewProps, context: ConsoleViewContext): SafeHtml;
}

export function formatTime(seconds: number | null | undefined): SafeHtml | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  const iso = new Date(seconds * 1000).toISOString();
  return html`<time datetime="${iso}">${iso.slice(0, 16).replace("T", " ")} UTC</time>`;
}
export function roleLabel(role: TeamRole, labels: TeamsConsoleLabels): string {
  return role === "admin" ? labels.roleAdmin : role === "member" ? labels.roleMember : labels.roleRevoked;
}

/** The focused error summary: the heading takes focus on load (autofocus, no script) and each item links to its field. */
export function errorSummary(errors: readonly ConsoleError[], labels: TeamsConsoleLabels): SafeHtml | null {
  if (!errors.length) return null;
  return html`<div class="zc-teams-alert zc-teams-alert--error" role="alert" aria-labelledby="error-summary-title">
<h2 id="error-summary-title" class="zc-teams-alert__title" tabindex="-1" autofocus>${labels.errorSummaryTitle}</h2>
<ul class="zc-teams-alert__list">${errors.map(error => html`<li>${error.field ? html`<a href="#${error.field}">${error.message}</a>` : error.message}</li>`)}</ul>
</div>`;
}
export function notice(text: string | null, labels: TeamsConsoleLabels): SafeHtml | null {
  if (!text) return null;
  return html`<div class="zc-teams-alert zc-teams-alert--notice" role="status"><p class="zc-teams-alert__title">${labels.noticeTitle}</p><p>${text}</p></div>`;
}

interface FieldOptions { id: string; name: string; label: string; hint?: string; type?: string; value?: string; autocomplete?: string; required?: boolean; inputmode?: string; pattern?: string; maxlength?: number; spellcheck?: boolean }
function fieldError(errors: readonly ConsoleError[], id: string): ConsoleError | undefined {
  return errors.find(error => error.field === id);
}
export function field(options: FieldOptions, errors: readonly ConsoleError[]): SafeHtml {
  const error = fieldError(errors, options.id);
  const described = [options.hint && `${options.id}-hint`, error && `${options.id}-error`].filter(Boolean).join(" ");
  return html`<div class="zc-teams-field${error ? " zc-teams-field--invalid" : ""}">
<label class="zc-teams-field__label" for="${options.id}">${options.label}</label>
${options.hint && html`<p class="zc-teams-field__hint" id="${options.id}-hint">${options.hint}</p>`}
${error && html`<p class="zc-teams-field__error" id="${options.id}-error">${error.message}</p>`}
<input class="zc-teams-input" id="${options.id}" name="${options.name}" type="${options.type ?? "text"}" value="${options.value ?? ""}"${described ? html` aria-describedby="${described}"` : null}${error ? html` aria-invalid="true"` : null}${options.autocomplete ? html` autocomplete="${options.autocomplete}"` : null}${options.required ? html` required` : null}${options.inputmode ? html` inputmode="${options.inputmode}"` : null}${options.pattern ? html` pattern="${options.pattern}"` : null}${options.maxlength ? html` maxlength="${String(options.maxlength)}"` : null}${options.spellcheck === false ? html` spellcheck="false"` : null}>
</div>`;
}

function documentView(props: DocumentViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels } = context;
  const current = (nav: ConsoleNav) => props.nav === nav ? html` aria-current="page"` : null;
  return html`<!doctype html>
<html lang="${context.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${props.title} · ${labels.productName}</title>
<link rel="stylesheet" href="${context.stylesheetHref}">
</head>
<body class="zc-teams">
<a class="zc-teams-skip" href="#main">${labels.skipToContent}</a>
<header class="zc-teams-header">
<div class="zc-teams-header__inner">
<span class="zc-teams-brand">${labels.productName}</span>
${props.viewer && html`<nav class="zc-teams-nav" aria-label="${labels.mainNavigation}">
<a class="zc-teams-nav__link" href="${context.href("/")}"${current("projects")}>${labels.projects}</a>
<a class="zc-teams-nav__link" href="${context.href("/settings")}"${current("settings")}>${labels.settings}</a>
</nav>
<form class="zc-teams-header__signout" method="post" action="${context.href("/signout")}"><button class="zc-button zc-button--quiet" type="submit">${labels.signOut}</button></form>`}
</div>
</header>
<main id="main" class="zc-teams-main" tabindex="-1">
${props.body}
</main>
</body>
</html>
`;
}

const backField = (back: string | null | undefined) => back ? html`<input type="hidden" name="back" value="${back}">` : null;

function signIn(props: SignInViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${labels.signInTitle}</h1>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
${props.sent && html`<div class="zc-teams-alert zc-teams-alert--notice" role="status"><p>${labels.codeSent}</p></div>`}
<section class="zc-teams-card" aria-labelledby="request-title">
<h2 class="zc-teams-card__title" id="request-title">${labels.signInTitle}</h2>
<p class="zc-teams-card__intro">${labels.signInIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/code")}" novalidate>
${backField(props.back)}
${field({ id: "email", name: "email", label: labels.email, hint: labels.emailHint, type: "email", value: props.values.email, autocomplete: "email", required: true, maxlength: 254, spellcheck: false }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${props.sent ? "" : " zc-button--primary"}" type="submit">${labels.sendCode}</button></div>
</form>
${props.google && html`<p class="zc-teams-divider"><span>${labels.or}</span></p>
<form class="zc-teams-form" method="post" action="${href("/signin/google")}">${backField(props.back)}<div class="zc-teams-actions"><button class="zc-button" type="submit">${labels.signInWithGoogle}</button></div></form>`}
</section>
<section class="zc-teams-card" aria-labelledby="code-title">
<h2 class="zc-teams-card__title" id="code-title">${labels.codeTitle}</h2>
<p class="zc-teams-card__intro">${labels.codeIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/verify")}" novalidate>
${backField(props.back)}
${field({ id: "code", name: "code", label: labels.code, hint: labels.codeHint, autocomplete: "one-time-code", required: true, maxlength: 64, spellcheck: false }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${props.sent ? " zc-button--primary" : ""}" type="submit">${labels.verifyCode}</button></div>
</form>
</section>
</div>`;
}

function dashboard(props: DashboardViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  return html`<h1 class="zc-teams-title">${labels.dashboardTitle}</h1>
<p class="zc-teams-intro">${labels.dashboardIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
<section class="zc-teams-card" aria-labelledby="projects-title">
<h2 class="zc-teams-card__title" id="projects-title">${labels.projects}</h2>
${props.projects.length ? html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.projectName}</th><th scope="col">${labels.role}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.projects.map(project => html`<tr>
<th scope="row" data-label="${labels.projectName}"><span class="zc-teams-strong">${project.name}</span> <span class="zc-teams-muted zc-teams-mono">${project.id}</span></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${project.role}">${roleLabel(project.role, labels)}</span></td>
<td data-label="${labels.actions}"><div class="zc-teams-inline">
${project.editorHref && html`<a class="zc-teams-link" href="${project.editorHref}">${labels.openEditor}<span class="zc-teams-visually-hidden"> (${project.name})</span></a>`}
${project.role === "admin" && html`<a class="zc-teams-link" href="${href(`/projects/${project.id}/members`)}">${labels.members}<span class="zc-teams-visually-hidden"> (${project.name})</span></a>
<a class="zc-teams-link" href="${href(`/projects/${project.id}/audit`)}">${labels.audit}<span class="zc-teams-visually-hidden"> (${project.name})</span></a>`}
</div></td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noProjects}</p>`}
</section>
${props.canCreateProject && html`<section class="zc-teams-card" aria-labelledby="create-title">
<h2 class="zc-teams-card__title" id="create-title">${labels.createProjectTitle}</h2>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/projects")}" novalidate>
${field({ id: "project-name", name: "name", label: labels.projectName, value: props.values.name, required: true, maxlength: 80 }, props.errors)}
${field({ id: "project-id", name: "id", label: labels.projectId, hint: labels.projectIdHint, value: props.values.id, required: true, maxlength: 63, spellcheck: false, autocomplete: "off" }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${labels.createProject}</button></div>
</form>
</section>`}`;
}

export function connectedAppsTable(apps: readonly TeamsConnectedApp[], labels: TeamsConsoleLabels): SafeHtml {
  if (!apps.length) return html`<p class="zc-teams-empty">${labels.connectedAppsEmpty}</p>`;
  return html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.appName}</th><th scope="col">${labels.appProject}</th><th scope="col">${labels.appScopes}</th><th scope="col">${labels.appLastUsed}</th><th scope="col">${labels.appExpires}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${apps.map(app => html`<tr>
<th scope="row" data-label="${labels.appName}" class="zc-teams-mono">${app.name}</th>
<td data-label="${labels.appProject}">${app.projectName ? html`<span class="zc-teams-strong">${app.projectName}</span> ` : null}<span class="zc-teams-muted zc-teams-mono">${app.projectId}</span></td>
<td data-label="${labels.appScopes}">${app.scopes.map(scope => labels.scopeNames[scope] ?? scope).join(", ")}</td>
<td data-label="${labels.appLastUsed}">${formatTime(app.lastUsed) ?? labels.never}</td>
<td data-label="${labels.appExpires}">${formatTime(app.expires) ?? labels.never}</td>
<td data-label="${labels.actions}">${app.revokeAction && /^\/(?![/\\])/.test(app.revokeAction) && html`<form method="post" action="${app.revokeAction}"><input type="hidden" name="grant" value="${app.id}"><button class="zc-button zc-button--danger" type="submit">${labels.revokeApp}<span class="zc-teams-visually-hidden"> (${app.name})</span></button></form>`}</td>
</tr>`)}</tbody>
</table>`;
}

function settings(props: SettingsViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  return html`<h1 class="zc-teams-title">${labels.settingsTitle}</h1>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
<section class="zc-teams-card" id="profile" aria-labelledby="profile-title">
<h2 class="zc-teams-card__title" id="profile-title">${labels.profileTitle}</h2>
<p class="zc-teams-card__intro">${labels.email}: <span class="zc-teams-strong">${props.viewer.email}</span></p>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/settings/profile")}" novalidate>
${field({ id: "display-name", name: "name", label: labels.displayName, hint: labels.displayNameHint, value: props.values.name ?? props.viewer.name, autocomplete: "name", required: true, maxlength: 80 }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${labels.saveProfile}</button></div>
</form>
</section>
${props.google !== "disabled" && html`<section class="zc-teams-card" id="google" aria-labelledby="google-title">
<h2 class="zc-teams-card__title" id="google-title">${labels.googleTitle}</h2>
${props.google === "connected"
    ? html`<p class="zc-teams-card__intro"><span class="zc-teams-badge zc-teams-badge--ok">${labels.yes}</span> ${labels.googleConnected}</p>`
    : html`<p class="zc-teams-card__intro">${labels.googleAvailable}</p>
<form class="zc-teams-form" method="post" action="${href("/settings/google")}"><div class="zc-teams-actions"><button class="zc-button" type="submit">${labels.connectGoogle}</button></div></form>`}
</section>`}
<section class="zc-teams-card" id="apps" aria-labelledby="apps-title">
<h2 class="zc-teams-card__title" id="apps-title">${labels.connectedAppsTitle}</h2>
${connectedAppsTable(props.connectedApps, labels)}
</section>
<section class="zc-teams-card" aria-labelledby="signout-title">
<h2 class="zc-teams-card__title" id="signout-title">${labels.signOutTitle}</h2>
<p class="zc-teams-card__intro">${labels.signOutIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signout")}"><div class="zc-teams-actions"><button class="zc-button" type="submit">${labels.signOut}</button></div></form>
</section>`;
}

function projectHeader(project: ConsoleProjectRef, active: "members" | "audit", { labels, href }: ConsoleViewContext): SafeHtml {
  const current = (tab: string) => tab === active ? html` aria-current="page"` : null;
  return html`<p class="zc-teams-back"><a class="zc-teams-link" href="${href("/")}">${labels.back}</a></p>
<p class="zc-teams-eyebrow"><span class="zc-teams-strong">${project.name}</span> <span class="zc-teams-mono zc-teams-muted">${project.id}</span></p>
<nav class="zc-teams-tabs" aria-label="${labels.projectNavigation}">
<a class="zc-teams-tabs__link" href="${href(`/projects/${project.id}/members`)}"${current("members")}>${labels.members}</a>
<a class="zc-teams-tabs__link" href="${href(`/projects/${project.id}/audit`)}"${current("audit")}>${labels.audit}</a>
${(project.links ?? []).map(link => html`<a class="zc-teams-tabs__link" href="${link.href}">${link.label}</a>`)}
</nav>`;
}

function invitationStatus(row: ConsoleInvitationRow, labels: TeamsConsoleLabels): string {
  return { pending: labels.statusPending, accepted: labels.statusAccepted, cancelled: labels.statusCancelled, expired: labels.statusExpired }[row.status];
}
function handoffLabel(row: ConsoleInvitationRow, labels: TeamsConsoleLabels): string {
  return { accepted: labels.handoffAccepted, rejected: labels.handoffRejected, unconfirmed: labels.handoffUnconfirmed }[row.handoff];
}

function members(props: MembersViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels, href } = context;
  const base = `/projects/${props.project.id}`;
  return html`${projectHeader(props.project, "members", context)}
<h1 class="zc-teams-title">${labels.membersTitle}</h1>
<p class="zc-teams-intro">${labels.membersIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice, labels)}
<section class="zc-teams-card" id="members" aria-labelledby="members-title">
<h2 class="zc-teams-card__title" id="members-title">${labels.membersTitle}</h2>
<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.name}</th><th scope="col">${labels.role}</th><th scope="col">${labels.google}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.members.map(member => {
    const self = member.userId === props.viewer.userId;
    const selectId = `role-${member.userId}`;
    return html`<tr>
<th scope="row" data-label="${labels.name}"><span class="zc-teams-strong">${member.name}</span>${self && html` <span class="zc-teams-muted">${labels.you}</span>`}<br><span class="zc-teams-muted">${member.email}</span></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${member.role}">${roleLabel(member.role, labels)}</span></td>
<td data-label="${labels.google}">${member.google ? labels.yes : labels.no}</td>
<td data-label="${labels.actions}">${member.role === "revoked" ? null : html`<div class="zc-teams-inline">
<form class="zc-teams-inline" method="post" action="${href(`${base}/role`)}">
<input type="hidden" name="user" value="${member.userId}">
<label class="zc-teams-visually-hidden" for="${selectId}">${fill(labels.roleFor, { name: member.name })}</label>
<select class="zc-teams-select" id="${selectId}" name="role">
<option value="admin"${member.role === "admin" ? html` selected` : null}>${labels.roleAdmin}</option>
<option value="member"${member.role === "member" ? html` selected` : null}>${labels.roleMember}</option>
</select>
<button class="zc-button" type="submit">${labels.changeRole}<span class="zc-teams-visually-hidden"> (${member.name})</span></button>
</form>
<a class="zc-button zc-button--danger" href="${href(`${base}/members/${member.userId}/revoke`)}">${labels.revoke}<span class="zc-teams-visually-hidden"> (${member.name})</span></a>
</div>`}</td>
</tr>`;
  })}</tbody>
</table>
</section>
<section class="zc-teams-card" id="invite" aria-labelledby="invite-title">
<h2 class="zc-teams-card__title" id="invite-title">${labels.inviteTitle}</h2>
<p class="zc-teams-card__intro">${labels.inviteIntro}</p>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href(`${base}/invite`)}" novalidate>
${field({ id: "invite-email", name: "email", label: labels.email, type: "email", value: props.values.email, autocomplete: "off", required: true, maxlength: 254, spellcheck: false }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${labels.invite}</button></div>
</form>
</section>
<section class="zc-teams-card" id="invitations" aria-labelledby="invitations-title">
<h2 class="zc-teams-card__title" id="invitations-title">${labels.invitationsTitle}</h2>
${props.invitations.length ? html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.email}</th><th scope="col">${labels.status}</th><th scope="col">${labels.issuedBy}</th><th scope="col">${labels.expires}</th><th scope="col">${labels.delivery}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.invitations.map(row => {
    const target = fill(labels.invitationFor, { email: row.email });
    const reference = html`<input type="hidden" name="id" value="${row.id}"><input type="hidden" name="generation" value="${String(row.generation)}">`;
    return html`<tr>
<th scope="row" data-label="${labels.email}">${row.email}</th>
<td data-label="${labels.status}"><span class="zc-teams-badge zc-teams-badge--${row.status}">${invitationStatus(row, labels)}</span></td>
<td data-label="${labels.issuedBy}">${row.issuerName ?? ""}</td>
<td data-label="${labels.expires}">${formatTime(row.expires)}</td>
<td data-label="${labels.delivery}">${handoffLabel(row, labels)}</td>
<td data-label="${labels.actions}"><div class="zc-teams-inline">
${row.status !== "accepted" && html`<form method="post" action="${href(`${base}/resend`)}">${reference}<button class="zc-button" type="submit">${labels.resend}<span class="zc-teams-visually-hidden"> (${target})</span></button></form>`}
${row.status === "pending" && html`<form method="post" action="${href(`${base}/cancel`)}">${reference}<button class="zc-button zc-button--danger" type="submit">${labels.cancelInvitation}<span class="zc-teams-visually-hidden"> (${target})</span></button></form>`}
</div></td>
</tr>`;
  })}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noInvitations}</p>`}
</section>`;
}

function confirmRevoke(props: ConfirmRevokeViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels, href } = context;
  const base = `/projects/${props.project.id}`;
  return html`<div class="zc-teams-narrow">
<p class="zc-teams-back"><a class="zc-teams-link" href="${href(`${base}/members`)}">${labels.membersTitle}</a></p>
<section class="zc-teams-card zc-teams-card--danger" aria-labelledby="revoke-title">
<h1 class="zc-teams-title" id="revoke-title" tabindex="-1" autofocus>${labels.revokeTitle}</h1>
<p>${fill(labels.revokeIntro, { name: props.member.name, email: props.member.email, project: props.project.name })}</p>
<form class="zc-teams-form" method="post" action="${href(`${base}/revoke`)}">
<input type="hidden" name="user" value="${props.member.userId}">
<div class="zc-teams-actions">
<button class="zc-button zc-button--danger-solid" type="submit">${labels.confirmRevoke}</button>
<a class="zc-button" href="${href(`${base}/members`)}">${labels.keepAccess}</a>
</div>
</form>
</section>
</div>`;
}

function audit(props: AuditViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels } = context;
  return html`${projectHeader(props.project, "audit", context)}
<h1 class="zc-teams-title">${labels.auditTitle}</h1>
<p class="zc-teams-intro">${labels.auditIntro}</p>
<section class="zc-teams-card" aria-labelledby="audit-title">
<h2 class="zc-teams-card__title zc-teams-visually-hidden" id="audit-title">${labels.auditTitle}</h2>
${props.entries.length ? html`<table class="zc-teams-table">
<thead><tr><th scope="col">${labels.when}</th><th scope="col">${labels.event}</th><th scope="col">${labels.actor}</th><th scope="col">${labels.subject}</th></tr></thead>
<tbody>${props.entries.map(entry => html`<tr>
<td data-label="${labels.when}">${formatTime(entry.recorded)}</td>
<th scope="row" data-label="${labels.event}">${labels.events[entry.event] ?? entry.event}</th>
<td data-label="${labels.actor}">${entry.actor}</td>
<td data-label="${labels.subject}">${entry.subject}</td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noAudit}</p>`}
${(props.olderHref || props.newestHref) && html`<nav class="zc-teams-inline zc-teams-pager" aria-label="${labels.auditTitle}">
${props.newestHref && html`<a class="zc-teams-link" href="${props.newestHref}">${labels.newest}</a>`}
${props.olderHref && html`<a class="zc-teams-link" href="${props.olderHref}">${labels.older}</a>`}
</nav>`}
</section>`;
}

function refusal(props: RefusalViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  const forbidden = props.status === 403;
  return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${forbidden ? labels.forbiddenTitle : labels.notFoundTitle}</h1>
<p>${forbidden ? labels.forbiddenIntro : labels.notFoundIntro}</p>
${props.viewer && html`<p><a class="zc-teams-link" href="${href("/")}">${labels.back}</a></p>`}
</div>`;
}

/** The built-in views. Pass a subset of replacements as `views` to `createTeamsConsole`. */
function consent(props: ConsentViewProps, { labels }: ConsoleViewContext): SafeHtml {
  const errors: ConsoleError[] = props.message ? [{ message: labels.consentNothingSelected, field: `scope-${props.scopes[0]?.scope ?? ""}` }] : [];
  return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${labels.consentTitle}</h1>
${errorSummary(errors, labels)}
<section class="zc-teams-card" aria-labelledby="consent-app">
<h2 class="zc-teams-card__title" id="consent-app"><span class="zc-teams-mono">${props.clientId}</span></h2>
<p class="zc-teams-card__intro">${fill(labels.consentIntro, { client: props.clientId, name: props.person.name, email: props.person.email, project: props.project.name })}</p>
<p class="zc-teams-muted">${labels.consentResource}: <span class="zc-teams-mono">${props.resource}</span></p>
<form class="zc-teams-form" method="post" action="${props.action}">
<fieldset class="zc-teams-choices"${errors.length ? html` aria-describedby="consent-error" aria-invalid="true"` : null}>
<legend class="zc-teams-field__label">${labels.consentChoose}</legend>
${errors.length ? html`<p class="zc-teams-field__error" id="consent-error">${labels.consentNothingSelected}</p>` : null}
${props.scopes.map(({ scope, description }) => html`<label class="zc-teams-choice" for="scope-${scope}">
<input class="zc-teams-choice__box" type="checkbox" id="scope-${scope}" name="scope" value="${scope}">
<span><span class="zc-teams-strong">${labels.scopeNames[scope] ?? scope}</span><span class="zc-teams-choice__hint">${labels.scopeDescriptions[scope] ?? description}</span></span>
</label>`)}
</fieldset>
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit" name="decision" value="allow">${labels.consentAllow}</button><button class="zc-button" type="submit" name="decision" value="deny">${labels.consentDeny}</button></div>
</form>
</section>
</div>`;
}

function oauthMessage(props: OAuthMessageViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  return html`<div class="zc-teams-narrow">
<h1 class="zc-teams-title">${props.title}</h1>
<section class="zc-teams-card"><p class="zc-teams-card__intro">${props.message}</p>
<p><a class="zc-teams-link" href="${href("/")}">${labels.back}</a></p></section>
</div>`;
}

function connections(props: ConnectionsViewProps, { labels }: ConsoleViewContext): SafeHtml {
  return html`<h1 class="zc-teams-title">${labels.connectedAppsTitle}</h1>
${notice(props.revoked ? labels.appRevoked : null, labels)}
<section class="zc-teams-card" id="apps" aria-labelledby="apps-title">
<h2 class="zc-teams-card__title" id="apps-title">${props.person.email}</h2>
${connectedAppsTable(props.connectedApps, labels)}
</section>`;
}

export const teamViews: Readonly<TeamViews> = Object.freeze({
  document: documentView, signIn, dashboard, settings, members, confirmRevoke, audit, refusal, consent, oauthMessage, connections,
});
