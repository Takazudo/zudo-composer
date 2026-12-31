// Default server-rendered views of the teams console. Every view returns escaped markup from `html`; none emits a
// script, a style element or a style attribute, so pages work without JavaScript under a default-deny CSP.
import type { TeamRole } from "../roles";
import type { TeamsIdentity } from "../types";
import { html, type SafeHtml } from "./html";
import { consoleIcon, productMark } from "./icons";
import { fill, type TeamsConsoleLabels, type TeamsConsoleLocale } from "./labels";

export interface ConsoleViewContext {
  labels: TeamsConsoleLabels;
  locale: TeamsConsoleLocale;
  /** Turns a console path (`/settings`) into an href under the console's base path. */
  href(path: string): string;
  stylesheetHref: string;
  /** The appearance the reader chose in the editor. Without one the page follows their system. */
  theme?: "light" | "dark";
  /** The reader's IANA time zone. Without one times are in UTC. */
  timeZone?: string;
}
/** A validation or refusal message. `field` is the id of the control it concerns; the summary links to it. */
export interface ConsoleError { message: string; field?: string }
export type ConsoleNav = "projects" | "settings" | null;
export interface ConsoleProjectRef {
  id: string; name: string;
  editorHref?: string | null;
  /** Host pages for this project, shown after the console's own tabs. */
  links?: readonly ConsoleLink[];
}
export interface ConsoleLink { label: string; href: string }
export interface ConsoleProjectRow extends ConsoleProjectRef { role: "admin" | "member" }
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
export interface SignInViewProps extends Feedback { passwords?: boolean; sent: boolean; google: boolean; values: { email?: string }; back?: string | null }
export interface DashboardViewProps extends Feedback { viewer: TeamsIdentity; projects: readonly ConsoleProjectRow[]; canCreateProject: boolean; values: { id?: string; name?: string } }
export interface SettingsViewProps extends Feedback { readOnly?: boolean; passwords?: boolean; confirmation?: string | null; viewer: TeamsIdentity; google: "connected" | "available" | "disabled"; connectedApps: readonly TeamsConnectedApp[]; values: { name?: string } }
export interface MembersViewProps extends Feedback {
  viewer: TeamsIdentity; project: ConsoleProjectRow; members: readonly ConsoleMemberRow[]; invitations: readonly ConsoleInvitationRow[]; values: { email?: string };
}
export interface ConfirmRevokeViewProps { viewer: TeamsIdentity; project: ConsoleProjectRow; member: ConsoleMemberRow }
export interface AuditViewProps { viewer: TeamsIdentity; project: ConsoleProjectRow; entries: readonly ConsoleAuditEntry[]; olderHref: string | null; newestHref: string | null }
export interface RefusalViewProps { viewer: TeamsIdentity | null; status: 403 | 404 }
export interface DocumentViewProps { title: string; body: SafeHtml; viewer: TeamsIdentity | null; nav: ConsoleNav }
/**
 * The OAuth consent page (`createOAuthServer({ renderConsent })`). The form posts to `action` with `decision` =
 * `allow` | `deny` and one `scope` field per selected scope; nothing is preselected.
 */
export interface ConsentViewProps {
  authoring?: { environment: string; returnHost: string };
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

/** `2026-12-26 05:38 JST`: the reader's own time where the context knows their zone, UTC elsewhere. */
export function formatTime(seconds: number | null | undefined, context?: Pick<ConsoleViewContext, "locale" | "timeZone">): SafeHtml | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  const moment = new Date(seconds * 1000);
  const part = Object.fromEntries(new Intl.DateTimeFormat(context?.locale ?? "en", {
    timeZone: context?.timeZone ?? "UTC", timeZoneName: "short", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(moment).map(({ type, value }) => [type, value]));
  return html`<time datetime="${moment.toISOString()}"><span>${part.year}-${part.month}-${part.day}</span> <span>${part.hour}:${part.minute} ${part.timeZoneName}</span></time>`;
}
export function roleLabel(role: TeamRole, labels: TeamsConsoleLabels): string {
  return role === "admin" ? labels.roleAdmin : role === "member" ? labels.roleMember : labels.roleRevoked;
}

/** The focused error summary: the heading takes focus on load (autofocus, no script) and each item links to its field. */
export function errorSummary(errors: readonly ConsoleError[], labels: TeamsConsoleLabels): SafeHtml | null {
  if (!errors.length) return null;
  return html`<div class="zc-teams-alert zc-teams-alert--error" role="alert" aria-labelledby="error-summary-title">
${consoleIcon("circle-alert", 18)}
<div><h2 id="error-summary-title" class="zc-teams-alert__title" tabindex="-1" autofocus>${labels.errorSummaryTitle}</h2>
<ul class="zc-teams-alert__list">${errors.map(error => html`<li>${error.field ? html`<a href="#${error.field}">${error.message}</a>` : error.message}</li>`)}</ul></div>
</div>`;
}
/** What just happened, in one line. */
export function notice(text: string | null, id?: string): SafeHtml | null {
  if (!text) return null;
  return html`<div class="zc-teams-alert zc-teams-alert--notice" role="status">${consoleIcon("circle-check", 18)}<p${id ? html` id="${id}"` : null}>${text}</p></div>`;
}

interface FieldOptions {
  id: string; name: string; label: string; hint?: string; type?: string; value?: string; autocomplete?: string; required?: boolean;
  maxlength?: number;
  /** An address, an id or a code: a phone's keyboard neither capitalizes nor corrects it. */
  verbatim?: boolean;
  /** Takes the focus when the page opens: the one thing the reader came for. */
  autofocus?: boolean;
  /** The id of a further text that explains the field. */
  describedBy?: string;
}
export function field(options: FieldOptions, errors: readonly ConsoleError[]): SafeHtml {
  const error = errors.find(candidate => candidate.field === options.id);
  const described = [options.describedBy, options.hint && `${options.id}-hint`, error && `${options.id}-error`].filter(Boolean).join(" ");
  return html`<div class="zc-teams-field${error ? " zc-teams-field--invalid" : ""}">
<label class="zc-teams-field__label" for="${options.id}">${options.label}</label>
<input class="zc-teams-input" id="${options.id}" name="${options.name}" type="${options.type ?? "text"}" value="${options.value ?? ""}"${described ? html` aria-describedby="${described}"` : null}${error ? html` aria-invalid="true"` : null}${options.autocomplete ? html` autocomplete="${options.autocomplete}"` : null}${options.required ? html` required` : null}${options.maxlength ? html` maxlength="${options.maxlength}"` : null}${options.verbatim ? html` autocapitalize="none" autocorrect="off" spellcheck="false"` : null}${options.autofocus ? html` autofocus` : null}>
${options.hint && html`<p class="zc-teams-field__hint" id="${options.id}-hint">${options.hint}</p>`}
${error && html`<p class="zc-teams-field__error" id="${options.id}-error">${error.message}</p>`}
</div>`;
}

function documentView(props: DocumentViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels, theme } = context;
  const current = (nav: ConsoleNav) => props.nav === nav ? html` aria-current="page"` : null;
  return html`<!doctype html>
<html lang="${context.locale}"${theme ? html` data-theme="${theme}"` : null}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${theme ?? "light dark"}">
<title>${props.title} · ${labels.productName}</title>
<link rel="stylesheet" href="${context.stylesheetHref}">
</head>
<body class="zc-teams">
<a class="zc-teams-skip" href="#main">${labels.skipToContent}</a>
<header class="zc-teams-bar">
<div class="zc-teams-brand">${productMark()}<b>${labels.productName}</b></div>
${props.viewer && html`<span class="zc-teams-sep"></span>
<nav class="zc-teams-nav" aria-label="${labels.mainNavigation}">
<a class="zc-teams-nav__link" href="${context.href("/")}"${current("projects")}>${consoleIcon("folders", 18)}${labels.projects}</a>
<a class="zc-teams-nav__link" href="${context.href("/settings")}"${current("settings")}>${consoleIcon("settings", 18)}${labels.settings}</a>
</nav>
<form class="zc-teams-bar__end" method="post" action="${context.href("/signout")}"><button class="zc-button zc-button--ghost" type="submit">${consoleIcon("log-out")}<span class="zc-teams-bar__word">${labels.signOut}</span></button></form>`}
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
  // Someone who has a code, or just mistyped one, sees the code first.
  const codeFirst = props.sent || props.errors.some(error => error.field === "code");
  const primary = (first: boolean) => first ? " zc-button--primary" : "";
  const request = html`<section class="zc-teams-panel__part" aria-labelledby="request-title">
<h2 class="zc-teams-section__title" id="request-title">${codeFirst ? labels.newCodeTitle : labels.requestTitle}</h2>
<p class="zc-teams-section__intro">${labels.signInIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/code")}" novalidate>
${backField(props.back)}
${field({ id: "email", name: "email", label: labels.email, hint: labels.emailHint, type: "email", value: props.values.email, autocomplete: "email", required: true, maxlength: 254, verbatim: true }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${primary(!codeFirst)}" type="submit">${consoleIcon("mail")}${labels.sendCode}</button></div>
</form>
${props.google && html`<p class="zc-teams-divider"><span>${labels.or}</span></p>
<p class="zc-teams-section__intro" id="google-setup">${labels.googleSetupHint}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/google")}">${backField(props.back)}<div class="zc-teams-actions"><button class="zc-button" type="submit" aria-describedby="google-setup">${labels.signInWithGoogle}</button></div></form>`}
</section>`;
  const code = html`<section class="zc-teams-panel__part" aria-labelledby="code-title">
<h2 class="zc-teams-section__title" id="code-title">${labels.codeTitle}</h2>
<p class="zc-teams-section__intro">${labels.codeIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signin/verify")}" novalidate>
${backField(props.back)}
${field({ id: "code", name: "code", label: labels.code, hint: labels.codeHint, autocomplete: "one-time-code", required: true, maxlength: 64, verbatim: true, autofocus: props.sent && !props.errors.length, describedBy: props.sent ? "code-sent" : undefined }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button${primary(codeFirst)}" type="submit">${labels.verifyCode}</button></div>
</form>
</section>`;
  return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.signInTitle}</h1></div>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
${props.sent && notice(labels.codeSent, "code-sent")}
${codeFirst ? [code, request] : [request, code]}
${props.passwords && html`<div class="zc-teams-panel__part"><div class="zc-teams-actions">
<a class="zc-button" href="${href("/signin/password")}${props.back ? "?back=" + encodeURIComponent(props.back) : ""}">${labels.passwordSignIn}</a>
<a href="${href("/signin/reset")}${props.back ? "?back=" + encodeURIComponent(props.back) : ""}">${labels.passwordSetup}</a>
</div></div>`}
</div></div>`;
}

export function linkView(link: { id: string; email: string }, sent: boolean, invalid: boolean, { href, labels }: ConsoleViewContext): SafeHtml {
  const errors = invalid ? [{ field: "code", message: labels.linkInvalid }] : [];
  const attempt = html`<input type="hidden" name="attempt" value="${link.id}">`;
  const action = href("/signin/link");
  return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.linkTitle}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part">
<p class="zc-teams-section__intro">${fill(labels.linkIntro, { email: link.email })}</p>
${sent && html`${notice(labels.linkSent, "link-sent")}
<form class="zc-teams-form" method="post" action="${action}">
${attempt}
${field({ id: "code", name: "code", label: labels.code, hint: labels.codeHint, autocomplete: "one-time-code", required: true, maxlength: 64, verbatim: true, autofocus: !invalid, describedBy: "link-sent" }, errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit" name="action" value="confirm">${labels.linkConfirm}</button></div>
</form>`}
<form class="zc-teams-form" method="post" action="${action}">
${attempt}
<div class="zc-teams-actions">
<button class="zc-button${sent ? "" : " zc-button--primary"}" type="submit" name="action" value="send">${sent ? labels.resend : labels.sendCode}</button>
<button class="zc-button zc-button--ghost" type="submit" name="action" value="cancel">${labels.linkCancel}</button>
</div>
</form>
</section></div></div>`;
}

const projectMark = (name: string) => html`<span class="zc-teams-pmark" aria-hidden="true">${[...name.trim()][0]?.toUpperCase()}</span>`;
const named = (text: string) => html`<span class="zc-teams-visually-hidden"> (${text})</span>`;

function dashboard(props: DashboardViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  return html`<div class="zc-teams-head"><h1 class="zc-teams-title" id="projects-title">${labels.dashboardTitle}</h1></div>
<p class="zc-teams-intro">${labels.dashboardIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
${props.projects.length ? html`<table class="zc-teams-table" aria-labelledby="projects-title">
<thead><tr><th scope="col">${labels.projectName}</th><th scope="col">${labels.role}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.projects.map(project => html`<tr>
<th scope="row"><div class="zc-teams-project">${projectMark(project.name)}<span><span class="zc-teams-strong">${project.name}</span> <span class="zc-teams-mono">${project.id}</span></span></div></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${project.role}">${roleLabel(project.role, labels)}</span></td>
<td class="zc-teams-table__actions" data-label="${labels.actions}"><div class="zc-teams-inline">
${project.role === "admin" && html`<a class="zc-button zc-button--small" href="${href(`/projects/${project.id}/members`)}">${labels.members}${named(project.name)}</a>
<a class="zc-button zc-button--small" href="${href(`/projects/${project.id}/audit`)}">${labels.audit}${named(project.name)}</a>`}
${project.editorHref && html`<a class="zc-button zc-button--small zc-button--primary" href="${project.editorHref}">${consoleIcon("pencil", 14)}${labels.openEditor}${named(project.name)}</a>`}
</div></td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noProjects}</p>`}
${props.canCreateProject && html`<section class="zc-teams-section" aria-labelledby="create-title">
<h2 class="zc-teams-section__title" id="create-title">${labels.createProjectTitle}</h2>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/projects")}" novalidate>
${field({ id: "project-name", name: "name", label: labels.projectName, value: props.values.name, required: true, maxlength: 80 }, props.errors)}
${field({ id: "project-id", name: "id", label: labels.projectId, hint: labels.projectIdHint, value: props.values.id, required: true, maxlength: 63, verbatim: true, autocomplete: "off" }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${consoleIcon("plus")}${labels.createProject}</button></div>
</form>
</section>`}`;
}

export function connectedAppsTable(apps: readonly TeamsConnectedApp[], context: ConsoleViewContext): SafeHtml {
  const { labels } = context;
  if (!apps.length) return html`<p class="zc-teams-empty">${labels.connectedAppsEmpty}</p>`;
  return html`<table class="zc-teams-table" aria-labelledby="apps-title">
<thead><tr><th scope="col">${labels.appName}</th><th scope="col">${labels.appScopes}</th><th scope="col">${labels.appLastUsed}</th><th scope="col">${labels.appExpires}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${apps.map(app => html`<tr>
<th scope="row"><span class="zc-teams-strong">${app.name}</span><br><span class="zc-teams-muted">${labels.appProject}: ${app.projectName ? `${app.projectName} (${app.projectId})` : app.projectId}</span></th>
<td data-label="${labels.appScopes}">${app.scopes.map(scope => labels.scopeNames[scope] ?? scope).join(", ")}</td>
<td data-label="${labels.appLastUsed}">${formatTime(app.lastUsed, context) ?? labels.never}</td>
<td data-label="${labels.appExpires}">${formatTime(app.expires, context) ?? labels.never}</td>
<td class="zc-teams-table__actions" data-label="${labels.actions}">${app.revokeAction && /^\/(?![/\\])/.test(app.revokeAction) && html`<form method="post" action="${app.revokeAction}"><input type="hidden" name="grant" value="${app.id}"><button class="zc-button zc-button--small zc-button--danger" type="submit">${labels.revokeApp}${named(app.name)}</button></form>`}</td>
</tr>`)}</tbody>
</table>`;
}

function settings(props: SettingsViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels, href } = context;
  return html`<div class="zc-teams-head"><h1 class="zc-teams-title">${labels.settingsTitle}</h1></div>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
<section class="zc-teams-section" id="profile" aria-labelledby="profile-title">
<h2 class="zc-teams-section__title" id="profile-title">${labels.profileTitle}</h2>
<p class="zc-teams-section__intro">${labels.email}: <span class="zc-teams-strong">${props.viewer.email}</span></p>
${props.readOnly ? html`<p class="zc-teams-section__intro">${labels.displayName}: <span class="zc-teams-strong">${props.viewer.name}</span></p>
<p class="zc-teams-section__intro">${labels.settingsSignIn}</p>`
    : html`<form class="zc-teams-form zc-teams-form--row" method="post" action="${href("/settings/profile")}" novalidate>
${field({ id: "display-name", name: "name", label: labels.displayName, hint: labels.displayNameHint, value: props.values.name ?? props.viewer.name, autocomplete: "name", required: true, maxlength: 80 }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${consoleIcon("check")}${labels.saveProfile}</button></div>
</form>`}
</section>
${props.passwords && html`<section class="zc-teams-section"><h2 class="zc-teams-section__title">${labels.password}</h2>
<div class="zc-teams-form"><div class="zc-teams-actions"><a class="zc-button" href="${href("/settings/password")}">${labels.passwordSetup}</a></div></div></section>`}
${props.google !== "disabled" && html`<section class="zc-teams-section" id="google" aria-labelledby="google-title">
<h2 class="zc-teams-section__title" id="google-title">${labels.googleTitle}</h2>
${props.google === "connected"
    ? html`<p class="zc-teams-section__intro">${labels.googleConnected}</p>`
    : props.confirmation ? html`<p class="zc-teams-section__intro">${fill(labels.googleAvailable, { email: props.viewer.email })}</p>
<form class="zc-teams-form" method="post" action="${href("/settings/google")}">
<input type="hidden" name="confirmation" value="${props.confirmation}">
<div class="zc-teams-actions"><button class="zc-button" type="submit" name="action" value="connect">${labels.connectGoogle}</button>
<a class="zc-button zc-button--ghost" href="${href("/")}">${labels.cancel}</a></div></form>`
    : html`<p class="zc-teams-section__intro">${labels.refreshIntro}</p>
<div class="zc-teams-form"><div class="zc-teams-actions"><a class="zc-button" href="${href("/settings/google")}">${labels.connectGoogle}</a></div></div>`}
</section>`}
<section class="zc-teams-section" id="apps" aria-labelledby="apps-title">
<h2 class="zc-teams-section__title" id="apps-title">${labels.connectedAppsTitle}</h2>
${connectedAppsTable(props.readOnly ? props.connectedApps.map(app => ({ ...app, revokeAction: undefined })) : props.connectedApps, context)}
</section>
<section class="zc-teams-section" id="signout" aria-labelledby="signout-title">
<h2 class="zc-teams-section__title" id="signout-title">${labels.signOutTitle}</h2>
<p class="zc-teams-section__intro">${labels.signOutIntro}</p>
<form class="zc-teams-form" method="post" action="${href("/signout")}"><div class="zc-teams-actions"><button class="zc-button" type="submit">${consoleIcon("log-out")}${labels.signOut}</button></div></form>
</section>`;
}

/** A project page's frame: the project, the way to its editor, and the tabs this viewer may open. `current` is the href of the open tab. */
export function projectHeader(project: ConsoleProjectRow, current: string, { labels, href }: ConsoleViewContext): SafeHtml {
  const base = `/projects/${project.id}`;
  const forAdmins: readonly ConsoleLink[] = [{ label: labels.members, href: href(`${base}/members`) }, { label: labels.audit, href: href(`${base}/audit`) }];
  const tabs = [...project.role === "admin" ? forAdmins : [], ...project.links ?? []];
  return html`<div class="zc-teams-head">
<a class="zc-teams-back" href="${href("/")}" title="${labels.back}">${consoleIcon("arrow-left", 18)}<span class="zc-teams-visually-hidden">${labels.back}</span></a>
<p class="zc-teams-project">${projectMark(project.name)}<b>${project.name}</b><span class="zc-teams-mono">${project.id}</span></p>
${project.editorHref && html`<a class="zc-button zc-button--primary" href="${project.editorHref}">${consoleIcon("pencil")}${labels.openEditor}</a>`}
</div>
${tabs.length > 0 && html`<nav class="zc-teams-tabs" aria-label="${labels.projectNavigation}">
${tabs.map(tab => html`<a class="zc-teams-tabs__link" href="${tab.href}"${tab.href === current ? html` aria-current="page"` : null}>${tab.label}</a>`)}
</nav>`}`;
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
  return html`${projectHeader(props.project, href(`${base}/members`), context)}
<h1 class="zc-teams-title" id="members-title">${labels.membersTitle}</h1>
<p class="zc-teams-intro">${labels.membersIntro}</p>
${errorSummary(props.errors, labels)}
${notice(props.notice)}
<table class="zc-teams-table" id="members" aria-labelledby="members-title">
<thead><tr><th scope="col">${labels.name}</th><th scope="col">${labels.role}</th><th scope="col">${labels.google}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.members.map(member => {
    const self = member.userId === props.viewer.userId;
    const selectId = `role-${member.userId}`;
    return html`<tr>
<th scope="row"><span class="zc-teams-strong">${member.name}</span>${self && html` <span class="zc-teams-muted">${labels.you}</span>`}<br><span class="zc-teams-muted">${member.email}</span></th>
<td data-label="${labels.role}"><span class="zc-teams-badge zc-teams-badge--${member.role}">${roleLabel(member.role, labels)}</span></td>
<td data-label="${labels.google}">${member.google ? labels.yes : labels.no}</td>
<td class="zc-teams-table__actions" data-label="${labels.actions}">${member.role === "revoked" ? null : html`<div class="zc-teams-inline">
<form class="zc-teams-inline" method="post" action="${href(`${base}/role`)}">
<input type="hidden" name="user" value="${member.userId}">
<label class="zc-teams-visually-hidden" for="${selectId}">${fill(labels.roleFor, { name: member.name })}</label>
<select class="zc-teams-select" id="${selectId}" name="role">
<option value="admin"${member.role === "admin" ? html` selected` : null}>${labels.roleAdmin}</option>
<option value="member"${member.role === "member" ? html` selected` : null}>${labels.roleMember}</option>
</select>
<button class="zc-button zc-button--small" type="submit">${labels.changeRole}${named(member.name)}</button>
</form>
<a class="zc-button zc-button--small zc-button--danger" href="${href(`${base}/members/${member.userId}/revoke`)}">${labels.revoke}${named(member.name)}</a>
</div>`}</td>
</tr>`;
  })}</tbody>
</table>
<section class="zc-teams-section" id="invite" aria-labelledby="invite-title">
<h2 class="zc-teams-section__title" id="invite-title">${labels.inviteTitle}</h2>
<p class="zc-teams-section__intro">${labels.inviteIntro}</p>
<form class="zc-teams-form zc-teams-form--row" method="post" action="${href(`${base}/invite`)}" novalidate>
${field({ id: "invite-email", name: "email", label: labels.email, type: "email", value: props.values.email, autocomplete: "off", required: true, maxlength: 254, verbatim: true }, props.errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" type="submit">${consoleIcon("mail")}${labels.invite}</button></div>
</form>
</section>
<section class="zc-teams-section" id="invitations" aria-labelledby="invitations-title">
<h2 class="zc-teams-section__title" id="invitations-title">${labels.invitationsTitle}</h2>
${props.invitations.length ? html`<table class="zc-teams-table" aria-labelledby="invitations-title">
<thead><tr><th scope="col">${labels.email}</th><th scope="col">${labels.status}</th><th scope="col">${labels.expires}</th><th scope="col">${labels.actions}</th></tr></thead>
<tbody>${props.invitations.map(row => {
    const target = fill(labels.invitationFor, { email: row.email });
    const reference = html`<input type="hidden" name="id" value="${row.id}"><input type="hidden" name="generation" value="${String(row.generation)}">`;
    return html`<tr>
<th scope="row">${row.email}${row.issuerName && html`<br><span class="zc-teams-muted">${labels.issuedBy}: ${row.issuerName}</span>`}</th>
<td data-label="${labels.status}"><span><span class="zc-teams-state zc-teams-state--${row.status}">${invitationStatus(row, labels)}</span><br><span class="zc-teams-muted">${labels.delivery}: ${handoffLabel(row, labels)}</span></span></td>
<td data-label="${labels.expires}">${formatTime(row.expires, context)}</td>
<td class="zc-teams-table__actions" data-label="${labels.actions}">${row.status === "accepted" ? null : html`<div class="zc-teams-inline">
<form method="post" action="${href(`${base}/resend`)}">${reference}<button class="zc-button zc-button--small" type="submit">${labels.resend}${named(target)}</button></form>
${row.status === "pending" && html`<form method="post" action="${href(`${base}/cancel`)}">${reference}<button class="zc-button zc-button--small zc-button--danger" type="submit">${labels.cancelInvitation}${named(target)}</button></form>`}
</div>`}</td>
</tr>`;
  })}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noInvitations}</p>`}
</section>`;
}

function confirmRevoke(props: ConfirmRevokeViewProps, { labels, href }: ConsoleViewContext): SafeHtml {
  const base = `/projects/${props.project.id}`;
  return html`<div class="zc-teams-narrow"><section class="zc-teams-panel" aria-labelledby="revoke-title">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title" id="revoke-title" tabindex="-1" autofocus>${labels.revokeTitle}</h1></div>
<div class="zc-teams-panel__part">
<p>${fill(labels.revokeIntro, { name: props.member.name, email: props.member.email, project: props.project.name })}</p>
<form class="zc-teams-panel__foot" method="post" action="${href(`${base}/revoke`)}">
<input type="hidden" name="user" value="${props.member.userId}">
<a class="zc-button" href="${href(`${base}/members`)}">${labels.keepAccess}</a>
<button class="zc-button zc-button--danger" type="submit">${labels.confirmRevoke}</button>
</form>
</div>
</section></div>`;
}

/** Digests identify a published version; their start is enough to tell two apart. */
const auditSubject = (subject: string) => /^[a-f0-9]{64}$/.test(subject)
  ? html`<span class="zc-teams-mono" title="${subject}">${subject.slice(0, 12)}</span>` : html`<span class="zc-teams-muted">${subject}</span>`;

function audit(props: AuditViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels, href } = context;
  return html`${projectHeader(props.project, href(`/projects/${props.project.id}/audit`), context)}
<h1 class="zc-teams-title" id="audit-title">${labels.auditTitle}</h1>
<p class="zc-teams-intro">${labels.auditIntro}</p>
${props.entries.length ? html`<table class="zc-teams-table" aria-labelledby="audit-title">
<thead><tr><th scope="col">${labels.when}</th><th scope="col">${labels.event}</th><th scope="col">${labels.actor}</th><th scope="col">${labels.subject}</th></tr></thead>
<tbody>${props.entries.map(entry => html`<tr>
<td data-label="${labels.when}">${formatTime(entry.recorded, context)}</td>
<th scope="row" data-label="${labels.event}">${labels.events[entry.event] ?? entry.event}</th>
<td data-label="${labels.actor}"><span class="zc-teams-muted">${entry.actor}</span></td>
<td data-label="${labels.subject}">${auditSubject(entry.subject)}</td>
</tr>`)}</tbody>
</table>` : html`<p class="zc-teams-empty">${labels.noAudit}</p>`}
${(props.olderHref || props.newestHref) && html`<nav class="zc-teams-inline" aria-label="${labels.auditTitle}">
${props.newestHref && html`<a class="zc-button zc-button--small" href="${props.newestHref}">${labels.newest}</a>`}
${props.olderHref && html`<a class="zc-button zc-button--small" href="${props.olderHref}">${labels.older}</a>`}
</nav>`}`;
}

/** A page that only says one thing. */
function message(title: string, text: string, { labels, href }: ConsoleViewContext, back = true): SafeHtml {
  return html`<div class="zc-teams-narrow"><div class="zc-teams-message">
<h1 class="zc-teams-message__title">${title}</h1>
<p>${text}</p>
${back && html`<p><a class="zc-button" href="${href("/")}">${labels.back}</a></p>`}
</div></div>`;
}

function refusal(props: RefusalViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels } = context;
  return props.status === 403 ? message(labels.forbiddenTitle, labels.forbiddenIntro, context, !!props.viewer) : message(labels.notFoundTitle, labels.notFoundIntro, context, !!props.viewer);
}

function consent(props: ConsentViewProps, { labels }: ConsoleViewContext): SafeHtml {
  const errors: ConsoleError[] = props.message ? [{ message: labels.consentNothingSelected, field: `scope-${props.scopes[0]?.scope ?? ""}` }] : [];
  return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.consentTitle}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part" aria-labelledby="consent-app">
<h2 class="zc-teams-section__title" id="consent-app">${props.clientId}</h2>
<p class="zc-teams-section__intro">${fill(labels.consentIntro, { client: props.clientId, name: props.person.name, email: props.person.email, project: props.project.name })}</p>
<p class="zc-teams-section__intro">${labels.consentResource}: <span class="zc-teams-mono">${props.resource}</span></p>
${props.authoring && html`<p class="zc-teams-section__intro">${fill(labels.consentDestination ?? "{environment} · {host}", { environment: props.authoring.environment, host: props.authoring.returnHost })}</p>`}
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
</div></div>`;
}

function oauthMessage(props: OAuthMessageViewProps, context: ConsoleViewContext): SafeHtml {
  return message(props.title, props.message, context);
}

function connections(props: ConnectionsViewProps, context: ConsoleViewContext): SafeHtml {
  const { labels } = context;
  return html`<div class="zc-teams-head"><h1 class="zc-teams-title" id="apps-title">${labels.connectedAppsTitle}</h1></div>
<p class="zc-teams-intro">${props.person.email}</p>
${notice(props.revoked ? labels.appRevoked : null)}
${connectedAppsTable(props.connectedApps, context)}`;
}

/** The built-in views. Pass a subset of replacements as `views` to `createTeamsConsole`. */
export const teamViews: Readonly<TeamViews> = Object.freeze({
  document: documentView, signIn, dashboard, settings, members, confirmRevoke, audit, refusal, consent, oauthMessage, connections,
});

interface PasswordPage {
  mode: "login" | "request" | "replace";
  email: string;
  viewer: TeamsIdentity | null;
  errors: ConsoleError[];
  back: string | null;
  binding?: string;
}
export function passwordView(props: PasswordPage, { labels, href }: ConsoleViewContext) {
  const { mode, viewer, email, errors } = props;
  const login = mode === "login";
  const action = href(viewer ? "/settings/password" : login ? "/signin/password" : "/signin/reset");
  const back = props.back ? "?back=" + encodeURIComponent(props.back) : "";
  const title = login ? labels.passwordSignIn : labels.passwordSetup;
  return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${title}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part">
${!login && html`<p class="zc-teams-section__intro">${labels.passwordIntro}</p>`}
${mode === "replace" && notice(labels.passwordSent, "reset-sent")}
<form method="post" action="${action}" class="zc-teams-form" novalidate>
${backField(props.back)}
${props.binding && html`<input type="hidden" name="binding" value="${props.binding}">`}
${viewer || mode === "replace" ? html`<p class="zc-teams-section__intro">${email}</p><input type="hidden" name="email" value="${email}" autocomplete="username">`
    : field({ id: "email", name: "email", type: "email", label: labels.email, value: email, autocomplete: "username", required: true, verbatim: true }, errors)}
${mode === "replace" && field({ id: "code", name: "code", label: labels.code, autocomplete: "one-time-code", verbatim: true, required: true, autofocus: !errors.length, describedBy: "reset-sent" }, errors)}
${mode !== "request" && field({ id: "password", name: "password", type: "password", label: login ? labels.password : labels.newPassword,
    autocomplete: login ? "current-password" : "new-password", hint: login ? undefined : labels.passwordHint, required: true }, errors)}
<div class="zc-teams-actions"><button type="submit" class="zc-button zc-button--primary" name="action" value="${mode}">${mode === "request" ? labels.sendProof : title}</button>
<a class="zc-button zc-button--ghost" href="${href(viewer ? "/settings" : "/signin" + back)}">${labels.cancel}</a></div>
${login && html`<a href="${href("/signin/reset" + back)}">${labels.passwordSetup}</a>`}
</form>
${mode === "replace" && html`<form class="zc-teams-form" method="post" action="${action}">
${backField(props.back)}
${props.binding && html`<input type="hidden" name="binding" value="${props.binding}">`}
<input type="hidden" name="email" value="${email}">
<div class="zc-teams-actions"><button class="zc-button" type="submit" name="action" value="request">${labels.refreshCode}</button></div>
</form>`}
</section></div></div>`;
}

export function refreshView(viewer: TeamsIdentity, binding: string, sent: boolean, invalid: boolean, { href, labels }: ConsoleViewContext) {
  const errors = invalid ? [{ field: "code", message: labels.codeInvalid }] : [];
  const action = href("/settings/google");
  const hidden = html`<input type="hidden" name="binding" value="${binding}">`;
  return html`<div class="zc-teams-narrow"><div class="zc-teams-panel">
<div class="zc-teams-panel__head"><h1 class="zc-teams-panel__title">${labels.googleTitle}</h1></div>
${errorSummary(errors, labels)}
<section class="zc-teams-panel__part">
<p class="zc-teams-section__intro">${labels.refreshIntro} ${viewer.email}</p>
${sent && html`${notice(labels.codeSent, "code-sent")}
<form class="zc-teams-form" method="post" action="${action}">${hidden}
${field({ id: "code", name: "code", label: labels.code, autocomplete: "one-time-code", required: true, verbatim: true, autofocus: !invalid, describedBy: "code-sent" }, errors)}
<div class="zc-teams-actions"><button class="zc-button zc-button--primary" name="action" value="verify">${labels.refreshVerify}</button></div></form>`}
<form class="zc-teams-form" method="post" action="${action}">${hidden}
<div class="zc-teams-actions"><button class="zc-button" name="action" value="send">${labels.refreshCode}</button>
<a class="zc-button zc-button--ghost" href="${href("/settings")}">${labels.cancel}</a></div></form>
</section></div></div>`;
}
