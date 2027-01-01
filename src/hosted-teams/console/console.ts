// The teams console: server-rendered sign-in, settings, project dashboard, members/invitations and audit pages over
// the hosted-teams services. Pages work without client JavaScript; every response carries a default-deny CSP.
import { cancelLink, confirmLink, pendingLink, sendLinkCode } from "../account-link";
import { GOOGLE_CALLBACK_PATH, handleGoogleCallback, googleConnectionProof, googleEnabled, googleStart, googleStatus, type GoogleFlowOptions } from "../google";
import { PRIVATE_HEADERS, normalizeEmail, normalizeName, safeReturnPath, sameOrigin, seeOther, validProjectId } from "../http";
import { issueLoginCode, redeemCode } from "../codes";
import { TOO_LARGE, listConnections, readCapped, revokeConnection, type OAuthServerOptions } from "../oauth";
import type { OAuthConnectionsView, OAuthConsentView, OAuthErrorView } from "../oauth-views";
import {
  cancelInvitation, canCreateProject, changeRole, createProject, invite, listInvitations, listMembers, listProjects,
  projectRole, readAudit, resendInvitation, revokeMember, type TeamsRefusal, type TeamsResult,
} from "../projects";
import { admit, issuePasswordCode, passwordLogin, refreshSettings, replacePassword, resetBrowser, sendSettingsCode, validPassword } from "../credentials";
import { hmacSign, hmacVerify } from "../crypto";
import { withProjectMember } from "../guard";
import { teamsReady } from "../readiness";
import { ACTIVE_USER_SQL, FRESH_SESSION_SQL, clearedSessionCookie, freshSession, resolveIdentity, signOut } from "../session";
import { THEME_COOKIE } from "../../theme/theme";
import type { HostedTeamsEnv, HostedTeamsOptions, TeamsIdentity } from "../types";
import { html, type SafeHtml } from "./html";
import { consoleLabels, type TeamsConsoleLabels, type TeamsConsoleLocale } from "./labels";
import {
  errorSummary, linkView, passwordView, refreshView, projectHeader, teamViews, type ConsoleAuditEntry, type ConsoleError, type ConsoleNav, type ConsoleLink, type ConsoleProjectRow,
  type ConsoleViewContext, type TeamViews, type TeamsConnectedApp,
} from "./views";

/** The console's Content-Security-Policy: nothing but same-origin styles, images and form posts. */
export const CONSOLE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
/**
 * The policy of a page that shows a Google button. Browsers enforce form-action on the redirects a form submission
 * follows, so the same-origin POST that answers 303 to Google's authorization endpoint needs that one origin too.
 */
export const CONSOLE_CSP_GOOGLE = CONSOLE_CSP.replace("form-action 'self'", "form-action 'self' https://accounts.google.com");
const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({ "Content-Security-Policy": CONSOLE_CSP, "X-Frame-Options": "DENY" });

export interface TeamsConsoleOptions extends HostedTeamsOptions {
  /** `en` (default) or `ja`. */
  locale?: TeamsConsoleLocale;
  /** Replacements for individual labels of the chosen locale. */
  labels?: Partial<TeamsConsoleLabels>;
  /** Replacements for any default view. */
  views?: Partial<TeamViews>;
  /** Mount point such as `/account`; default the origin root. The Google callback stays at `/api/auth/callback/google`. */
  basePath?: string;
  /**
   * Where the host serves the project list, when the console's own root (`<basePath>/`) is something else, such as
   * an editor at `/`. Links and redirects to the list go here, keeping their query; the host routes it to the console's root.
   */
  homePath?: string;
  /**
   * The text of `zudo-composer/hosted-teams/console.css`. When given, the console serves it at `<basePath>/console.css`;
   * otherwise the host serves that file itself (for example from static assets) at `stylesheetHref`.
   */
  stylesheet?: string;
  /** Same-origin path of the stylesheet. Default `<basePath>/console.css`. */
  stylesheetHref?: string;
  /**
   * The viewer's connected OAuth apps for the Settings page. Default: the viewer's grants from
   * `zudo-composer/hosted-teams/oauth` (`listConnections`), each with a disconnect form posting to
   * `<basePath>/settings/apps/revoke`.
   */
  connectedApps?: (env: HostedTeamsEnv, viewer: TeamsIdentity) => Promise<readonly TeamsConnectedApp[]>;
  /** Disconnects one of the viewer's apps; answers false when it is not theirs or already gone. Default `revokeConnection`. */
  revokeConnectedApp?: (env: HostedTeamsEnv, viewer: TeamsIdentity, grantId: string) => Promise<boolean>;
  /** A project's editor, linked from the project list and from the project's pages, or null for none. */
  editorHref?: (projectId: string) => string | null;
  /** The host's own pages for a project (same-origin paths), shown after Members and Audit log for a viewer with that role. */
  projectLinks?: (projectId: string, role: "admin" | "member") => readonly ConsoleLink[];
}
/** A page of the host's own in the console's frame, under the project's name and tabs. */
export interface ConsoleHostPage {
  title: string;
  projectId: string;
  /** Who may see it. A guest is sent to sign in and back; anyone else gets the console's 403 or 404 page. */
  minRole: "admin" | "member";
  /** The page's own link among `projectLinks`, shown as the open tab. */
  href: string;
  /** Default 200. */
  status?: number;
  body(context: ConsoleViewContext, viewer: TeamsIdentity): SafeHtml | Promise<SafeHtml>;
}
/** The Worker's execution context; only `waitUntil` is used. */
export interface TeamsConsoleContext { waitUntil(promise: Promise<unknown>): void }
export interface TeamsReviewPage {
  projectId: string; href: string; kind: "content" | "publish"; state: string; digest: string;
  client: string; environment: string; destination: string; counts: Record<string, number>;
  offset: number; total: number; rows: unknown[]; csrf: string | null;
}
export interface TeamsConsole {
  /** The controller gets a project actor and form proof, without session details or account data. */
  withReview?(request: Request, env: HostedTeamsEnv, projectId: string, minimum: "member" | "admin", action: (session: {
    actor: { userId: string; projectId: string; role: "member" | "admin" };
    sign(binding: string): Promise<string>;
    decision(binding: string): Promise<"approve" | "reject" | null>;
  }) => Promise<Response>): Promise<Response>;
  reviewPage?(request: Request, env: HostedTeamsEnv, view: TeamsReviewPage): Promise<Response>;
  /** Handle a console request; any other path answers the console's 404 page. */
  fetch(request: Request, env: HostedTeamsEnv, context?: TeamsConsoleContext): Promise<Response>;
  /** Handle a console request, or answer null for a path the console does not own so the host can route it. */
  handle(request: Request, env: HostedTeamsEnv, context?: TeamsConsoleContext): Promise<Response | null>;
  /** The answer for a page the host routes itself, with the console's look and headers. */
  hostPage(request: Request, env: HostedTeamsEnv, page: ConsoleHostPage): Promise<Response>;
  readonly views: Readonly<TeamViews>;
  readonly labels: Readonly<TeamsConsoleLabels>;
  readonly basePath: string;
  readonly stylesheetHref: string;
  /**
   * Console-styled pages and paths for `createOAuthServer({ resources, ...teamsConsole.oauthPages })`: the consent,
   * error and Connected apps pages render in the console's look (the authorization server keeps its own headers and
   * CSP), signed-out visitors sign in through the console and return to the request, and Connected apps lives at
   * `<basePath>/settings/apps`. Route `oauth.handle` before the console.
   */
  readonly oauthPages: Required<Pick<OAuthServerOptions, "signInPath" | "connectionsPath" | "stylesheet" | "renderConsent" | "renderError" | "renderConnections">>;
}

const NOTICES = ["signed-in", "joined", "project-created", "profile-saved", "google-connected", "invited", "resent", "cancelled", "role-changed", "revoked", "app-revoked"] as const;
type NoticeKey = (typeof NOTICES)[number];
const MAX_FORM_LENGTH = 8192;

export class TeamsConsoleConfigurationError extends Error {
  constructor(message: string) { super(message); this.name = "TeamsConsoleConfigurationError"; }
}

/** A stylesheet response for hosts that route `console.css` themselves. */
export function consoleStylesheetResponse(css: string): Response {
  return new Response(css, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}

function withSecurity(response: Response): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
}
function bare(status: number): Response {
  return new Response(null, { status, headers: { ...PRIVATE_HEADERS, ...SECURITY_HEADERS } });
}
/** Only a same-origin path or an https URL may become the editor link. */
function safeEditorHref(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  if (/^\/(?![/\\])\S*$/.test(value)) return value;
  try { return new URL(value).protocol === "https:" ? value : null; } catch { return null; }
}
/** What the pages follow of the reader: the appearance they chose in the editor, and their time zone as Cloudflare sees it. */
function readerOf(request: Request): Pick<ConsoleViewContext, "theme" | "timeZone"> {
  const theme = (request.headers.get("Cookie") ?? "").split(";").map(pair => pair.trim().split("=")).find(([name]) => name === THEME_COOKIE)?.[1];
  const timeZone = (request as { cf?: { timezone?: unknown } }).cf?.timezone;
  const reader: Pick<ConsoleViewContext, "theme" | "timeZone"> = theme === "light" || theme === "dark" ? { theme } : {};
  if (typeof timeZone !== "string") return reader;
  try { new Intl.DateTimeFormat("en", { timeZone }); return { ...reader, timeZone }; } catch { return reader; }
}
async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
  const text = await readCapped(request, MAX_FORM_LENGTH);
  return text === null || text === TOO_LARGE ? null : new URLSearchParams(text);
}

export function createTeamsConsole(options: TeamsConsoleOptions = {}): TeamsConsole & Required<Pick<TeamsConsole, "reviewPage" | "withReview">> {
  const passwords = options.passwords;
  const healthy = async (env: HostedTeamsEnv) => passwords === undefined || await teamsReady(env, { passwords });
  const network = (request: Request) => options.trustedNetwork ? options.trustedNetwork(request) : "installation";
  const basePath = options.basePath ?? "";
  if (basePath !== "" && !/^(?:\/[a-z0-9][a-z0-9-]*)+$/.test(basePath)) throw new TeamsConsoleConfigurationError("basePath must be empty or a lowercase path like /account.");
  const labels = consoleLabels(options.locale ?? "en", options.labels);
  const views: TeamViews = { ...teamViews, ...options.views };
  const homePath = options.homePath;
  if (homePath !== undefined && !/^(?:\/[a-z0-9][a-z0-9-]*)+$/.test(homePath)) throw new TeamsConsoleConfigurationError("homePath must be a lowercase path like /team.");
  const href = (path: string) => !/^\/(?:$|[?#])/.test(path) ? basePath + path
    : homePath !== undefined ? homePath + path.slice(1) : basePath ? basePath + path.slice(1) : path;
  const stylesheetHref = options.stylesheetHref ?? href("/console.css");
  if (!/^\/(?![/\\])\S*$/.test(stylesheetHref)) throw new TeamsConsoleConfigurationError("stylesheetHref must be a same-origin path.");
  const contextFor = (request: Request): ConsoleViewContext => ({ labels, locale: options.locale ?? "en", href, stylesheetHref, ...readerOf(request) });
  const teamsOptions: HostedTeamsOptions = { projectCreation: options.projectCreation, bootstrapProject: options.bootstrapProject, fetch: options.fetch };
  const googleOptions: GoogleFlowOptions = { fetch: options.fetch, failurePath: href("/google-failed"), connectedPath: href("/settings?notice=google-connected") };
  const noticeText: Record<NoticeKey, string> = {
    "signed-in": labels.signedIn, joined: labels.joined, "project-created": labels.projectCreated, "profile-saved": labels.profileSaved,
    "google-connected": labels.googleConnectedNotice, invited: labels.invited, resent: labels.resent, cancelled: labels.cancelled,
    "role-changed": labels.roleChanged, revoked: labels.revoked, "app-revoked": labels.appRevoked,
  };
  const appsRevokePath = href("/settings/apps/revoke");
  const connectedApps = options.connectedApps ?? (async (env: HostedTeamsEnv, viewer: TeamsIdentity): Promise<readonly TeamsConnectedApp[]> =>
    (await listConnections(env, viewer.userId)).map(connection => ({
      id: connection.grantId, name: connection.clientId, projectId: connection.projectId, projectName: connection.projectName,
      scopes: connection.scopes, lastUsed: connection.lastUsed, expires: connection.expires, revokeAction: appsRevokePath,
    })));
  const revokeConnectedApp = options.revokeConnectedApp ?? ((env: HostedTeamsEnv, viewer: TeamsIdentity, grantId: string) => revokeConnection(env, viewer.userId, grantId));
  const noticeFrom = (url: URL): string | null => {
    const key = url.searchParams.get("notice");
    return key && (NOTICES as readonly string[]).includes(key) ? noticeText[key as NoticeKey] : null;
  };

  function page(context: ConsoleViewContext, status: number, title: string, body: SafeHtml, viewer: TeamsIdentity | null, nav: ConsoleNav, google = false): Response {
    const markup = views.document({ title, body, viewer, nav }, context).toString();
    return new Response(markup, { status, headers: {
      ...PRIVATE_HEADERS, ...SECURITY_HEADERS, ...google ? { "Content-Security-Policy": CONSOLE_CSP_GOOGLE } : {}, "Content-Type": "text/html; charset=utf-8",
    } });
  }
  const redirect = (path: string, cookies: readonly string[] = []) => withSecurity(seeOther(href(path), cookies));
  /** Signing in leads back to the page someone wanted to see. */
  const toSignIn = (request: Request, home = false) => {
    const { pathname, search } = new URL(request.url);
    return redirect(home || (request.method !== "GET" && request.method !== "HEAD") ? "/signin" : `/signin?back=${encodeURIComponent(pathname + search)}`);
  };
  const refusalPage = (context: ConsoleViewContext, status: 403 | 404, viewer: TeamsIdentity | null) =>
    page(context, status, status === 403 ? labels.forbiddenTitle : labels.notFoundTitle, views.refusal({ viewer, status }, context), viewer, null);

  // ---- Sign-in
  function signInPage(context: ConsoleViewContext, status: number, url: URL, errors: ConsoleError[] = [], values: { email?: string } = {}, env?: HostedTeamsEnv, back: string | null = null): Response {
    const failure = url.searchParams.get("google");
    const googleErrors = failure === "failed" ? [{ message: labels.googleFailed }] : failure === "expired" ? [{ message: labels.linkExpired }] : [];
    const google = !!env && googleEnabled(env);
    const body = views.signIn({ passwords: !!passwords, sent: url.searchParams.get("sent") === "1", google, errors: [...googleErrors, ...errors], notice: passwords && url.searchParams.get("password") === "saved" ? labels.passwordSaved : noticeFrom(url), values, back }, context);
    return page(context, status, labels.signInTitle, body, null, null, google);
  }

  // ---- Dashboard and settings
  const editorHref = (projectId: string) => safeEditorHref(options.editorHref?.(projectId));
  async function dashboardPage(context: ConsoleViewContext, status: number, url: URL, env: HostedTeamsEnv, viewer: TeamsIdentity, errors: ConsoleError[] = [], values: { id?: string; name?: string } = {}): Promise<Response> {
    const projects = (await listProjects(env.DB, viewer.userId)).map(project => ({ ...project, editorHref: editorHref(project.id) }));
    const body = views.dashboard({ viewer, projects, canCreateProject: await canCreateProject(env.DB, viewer.userId), errors, notice: noticeFrom(url), values }, context);
    return page(context, status, labels.dashboardTitle, body, viewer, "projects");
  }
  async function settingsPage(context: ConsoleViewContext, status: number, url: URL, env: HostedTeamsEnv, viewer: TeamsIdentity, errors: ConsoleError[] = [], values: { name?: string } = {}): Promise<Response> {
    const googleErrors = url.searchParams.get("google") === "failed" ? [{ message: labels.googleConnectFailed, field: "google" }] : [];
    const apps = await connectedApps(env, viewer);
    const google = await googleStatus(env, viewer.userId);
    const confirmation = google === "available" ? await googleConnectionProof(env, viewer) : null;
    const readOnly = !confirmation && !await freshSession(env, viewer);
    const body = views.settings({ viewer, google, confirmation, readOnly, passwords: !!passwords, connectedApps: apps, errors: [...googleErrors, ...errors], notice: noticeFrom(url), values }, context);
    return page(context, status, labels.settingsTitle, body, viewer, "settings", !!confirmation);
  }

  // ---- Project pages
  /** The project as this viewer sees it, or the page that turns them away. */
  async function admitted(context: ConsoleViewContext, env: HostedTeamsEnv, viewer: TeamsIdentity, projectId: string, minRole: "admin" | "member"): Promise<ConsoleProjectRow | Response> {
    const role = validProjectId(projectId) ? await projectRole(env.DB, viewer.userId, projectId) : null;
    if (role !== "admin" && role !== "member") return refusalPage(context, 404, viewer);
    if (role !== "admin" && minRole === "admin") return refusalPage(context, 403, viewer);
    const project = await env.DB.prepare("SELECT id, name FROM team_projects WHERE id=?").bind(projectId).first<{ id: string; name: string }>();
    if (!project) return refusalPage(context, 404, viewer);
    const links = (options.projectLinks?.(projectId, role) ?? []).filter(link => typeof link.label === "string" && link.label.trim() !== "" && typeof link.href === "string" && link.href.length <= 2048 && /^\/(?![/\\])\S*$/.test(link.href));
    return { id: project.id, name: project.name, role, editorHref: editorHref(project.id), links };
  }
  async function membersPage(context: ConsoleViewContext, status: number, url: URL, env: HostedTeamsEnv, viewer: TeamsIdentity, project: ConsoleProjectRow, errors: ConsoleError[] = [], values: { email?: string } = {}): Promise<Response> {
    const [listed, invitations] = await Promise.all([listMembers(env, viewer.userId, project.id), listInvitations(env, viewer.userId, project.id)]);
    if (!listed.ok || !invitations.ok) return refusalPage(context, 403, viewer);
    const members = listed.value.map(member => ({ userId: member.userId, name: member.name, email: member.email, role: member.role, google: !!member.google }));
    const body = views.members({ viewer, project, members, invitations: invitations.value, errors, notice: noticeFrom(url), values }, context);
    return page(context, status, `${labels.membersTitle} · ${project.name}`, body, viewer, "projects");
  }
  async function auditPage(context: ConsoleViewContext, url: URL, env: HostedTeamsEnv, viewer: TeamsIdentity, project: ConsoleProjectRow): Promise<Response> {
    const limit = 50;
    const beforeParam = url.searchParams.get("before");
    const before = beforeParam && /^\d{1,15}$/.test(beforeParam) ? Number(beforeParam) : undefined;
    const read = await readAudit(env, viewer.userId, project.id, { before, limit });
    if (!read.ok) return refusalPage(context, 403, viewer);
    const rows = read.value;
    const ids = [...new Set(rows.flatMap(row => [row.actor, row.subject]))];
    const names = new Map<string, string>();
    // D1 binds at most 100 parameters per statement; one page can name 100 distinct ids plus the project.
    for (let start = 0; start < ids.length; start += 90) {
      const chunk = ids.slice(start, start + 90);
      const marks = chunk.map(() => "?").join(",");
      const users = (await env.DB.prepare(`SELECT id, name, email FROM user WHERE id IN (${marks})`).bind(...chunk).all<{ id: string; name: string; email: string }>()).results ?? [];
      for (const user of users) names.set(user.id, `${user.name} (${user.email})`);
      const invitations = (await env.DB.prepare(`SELECT id, email FROM team_invitations WHERE project_id=? AND id IN (${marks})`).bind(project.id, ...chunk).all<{ id: string; email: string }>()).results ?? [];
      for (const invitation of invitations) if (!names.has(invitation.id)) names.set(invitation.id, invitation.email);
    }
    const entries: ConsoleAuditEntry[] = rows.map(row => ({ id: row.id, recorded: row.recorded, event: row.event, actor: names.get(row.actor) ?? row.actor, subject: names.get(row.subject) ?? row.subject }));
    const auditHref = href(`/projects/${project.id}/audit`);
    const body = views.audit({
      viewer, project, entries,
      olderHref: rows.length === limit ? `${auditHref}?before=${rows[rows.length - 1].id}` : null,
      newestHref: before !== undefined ? auditHref : null,
    }, context);
    return page(context, 200, `${labels.auditTitle} · ${project.name}`, body, viewer, "projects");
  }

  function refusalMessage(reason: TeamsRefusal, invalid: string): string {
    switch (reason) {
      case "invalid": return invalid;
      case "too-soon": return labels.tooSoon;
      case "last-admin": return labels.lastAdmin;
      case "rejected": return labels.deliveryRejected;
      case "unconfirmed": return labels.deliveryUnconfirmed;
      default: return labels.stale;
    }
  }
  // 400 validation, 409 conflicts, 503 delivery failures; `forbidden` becomes the 403 page.
  const refusalCode = (reason: TeamsRefusal) => reason === "invalid" ? 400 : reason === "rejected" || reason === "unconfirmed" ? 503 : reason === "forbidden" ? 403 : 409;

  async function projectRoute(context: ConsoleViewContext, request: Request, url: URL, env: HostedTeamsEnv, viewer: TeamsIdentity, rest: string): Promise<Response | null> {
    const match = /^\/projects\/([^/]+)\/(members|audit|invite|resend|cancel|role|revoke)$/.exec(rest) ?? /^\/projects\/([^/]+)\/members\/([a-f0-9]{32})\/(revoke)$/.exec(rest);
    if (!match) return null;
    const projectId = match[1];
    const action = match[3] === "revoke" && match.length === 4 && /^[a-f0-9]{32}$/.test(match[2]) ? "confirm-revoke" : match[2];
    const project = await admitted(context, env, viewer, projectId, "admin");
    if (project instanceof Response) return project;
    const readOnly = action === "members" || action === "audit" || action === "confirm-revoke";
    if (readOnly !== (request.method === "GET" || request.method === "HEAD")) return bare(405);
    if (action === "members") return membersPage(context, 200, url, env, viewer, project);
    if (action === "audit") return auditPage(context, url, env, viewer, project);
    if (action === "confirm-revoke") {
      const listed = await listMembers(env, viewer.userId, project.id);
      const member = listed.ok ? listed.value.find(row => row.userId === match[2] && row.role !== "revoked") : undefined;
      if (!member) return refusalPage(context, 404, viewer);
      const body = views.confirmRevoke({ viewer, project, member: { userId: member.userId, name: member.name, email: member.email, role: member.role, google: !!member.google } }, context);
      return page(context, 200, labels.revokeTitle, body, viewer, "projects");
    }
    const form = await readForm(request);
    if (!form) return bare(400);
    const members = `/projects/${project.id}/members`;
    const finish = async (result: TeamsResult<unknown>, notice: NoticeKey, fieldId: string, invalid: string, values: { email?: string } = {}, anchor = "") => {
      if (result.ok) return redirect(`${members}?notice=${notice}${anchor}`);
      if (result.reason === "forbidden") return refusalPage(context, 403, viewer);
      const message = result.reason === "conflict" && action === "invite" ? labels.inviteConflict : refusalMessage(result.reason, invalid);
      return membersPage(context, refusalCode(result.reason), url, env, viewer, project, [{ message, field: fieldId }], values);
    };
    const generation = Number(form.get("generation"));
    switch (action) {
      case "invite": {
        const email = form.get("email") ?? "";
        return finish(await invite(env, viewer.userId, project.id, email), "invited", "invite-email", labels.inviteInvalid, { email }, "#invitations");
      }
      case "resend": return finish(await resendInvitation(env, viewer.userId, project.id, form.get("id"), generation), "resent", "invitations", labels.stale, {}, "#invitations");
      case "cancel": return finish(await cancelInvitation(env, viewer.userId, project.id, form.get("id"), generation), "cancelled", "invitations", labels.stale, {}, "#invitations");
      case "role": {
        const requested = form.get("role");
        const result = requested === "admin" || requested === "member" ? await changeRole(env, viewer.userId, project.id, form.get("user"), requested) : { ok: false as const, reason: "invalid" as const };
        return finish(result, "role-changed", "members", labels.stale);
      }
      case "revoke": return finish(await revokeMember(env, viewer.userId, project.id, form.get("user")), "revoked", "members", labels.stale);
    }
    return null;
  }

  async function handle(request: Request, env: HostedTeamsEnv, executionContext?: TeamsConsoleContext): Promise<Response | null> {
    const url = new URL(request.url);
    if (url.pathname === GOOGLE_CALLBACK_PATH) return !await healthy(env) ? bare(503) : withSecurity(await handleGoogleCallback(request, env, googleOptions, href("/signin/link")));
    let rest: string;
    if (basePath === "") rest = url.pathname;
    else if (url.pathname === basePath) rest = "/";
    else if (url.pathname.startsWith(basePath + "/")) rest = url.pathname.slice(basePath.length);
    else return null;
    const get = request.method === "GET" || request.method === "HEAD";
    const post = request.method === "POST";
    const context = contextFor(request);

    if (rest === "/console.css" && options.stylesheet !== undefined) return get ? consoleStylesheetResponse(options.stylesheet) : bare(405);
    const known = rest === "/" || rest === "/signin" || rest.startsWith("/signin/") || rest === "/signout" || rest === "/google-failed"
      || rest === "/settings" || rest.startsWith("/settings/") || rest === "/projects" || rest.startsWith("/projects/");
    if (!known) return null;
    if (!await healthy(env)) return bare(503);
    if (!get && !post) return bare(405);
    // Exact origin for every request, and a matching Origin header on every write (login CSRF included).
    if (!sameOrigin(request, env)) return bare(403);

    // Where to return after signing in: a same-origin path only (an OAuth authorization request, for example).
    const backOf = (value: string | null | undefined) => safeReturnPath(value, env.AUTH_ORIGIN, "") || null;
    const delivery = { waitUntil: (promise: Promise<unknown>) => executionContext ? executionContext.waitUntil(promise) : void promise.catch(() => undefined) };
    if (rest === "/signin/password" || rest === "/signin/reset" || rest === "/settings/password") {
      if (!passwords) return bare(404);
      try {
        const viewer = await resolveIdentity(request, env);
        if (rest === "/settings/password" ? !viewer : !!viewer) return viewer ? redirect("/settings") : toSignIn(request);
        const login = rest === "/signin/password";
        const form = post ? await readForm(request) : null;
        if (post && (!form || [...form.keys()].some(key => form.getAll(key).length !== 1))) return bare(400);
        const binding = viewer ? await hmacSign(env.AUTH_SECRET, "password-set", viewer.sessionId) : undefined;
        if (viewer && form && !await hmacVerify(env.AUTH_SECRET, "password-set", viewer.sessionId, form.get("binding") ?? "")) return bare(403);
        const back = backOf(form ? form.get("back") : url.searchParams.get("back"));
        const email = viewer?.email ?? normalizeEmail(form?.get("email")) ?? "";
        const render = (mode: "login" | "request" | "replace", errors: ConsoleError[] = []) =>
          page(context, errors.length ? 400 : 200, login ? labels.passwordSignIn : labels.passwordSetup,
            passwordView({ mode, viewer, email, errors, back, binding }, context), viewer, viewer ? "settings" : null);
        if (!form) return render(login ? "login" : "request");
        if (!email) return render(login ? "login" : "request", [{ field: "email", message: labels.emailInvalid }]);
        const password = form.get("password");
        if (login) {
          const cookie = await passwordLogin(env, passwords, email, password, network(request));
          return cookie ? withSecurity(seeOther(back ?? href("/?notice=signed-in"), [cookie]))
            : render("login", [{ field: "password", message: labels.passwordFailed }]);
        }
        const browser = resetBrowser(request, env);
        const proof = { email, viewer, token: browser.token, network: network(request) };
        if (form.get("action") === "request") {
          await issuePasswordCode(env, proof, delivery);
          const response = render("replace");
          response.headers.append("Set-Cookie", browser.cookie());
          return response;
        }
        if (form.get("action") !== "replace") return bare(400);
        if (!validPassword(password)) return render("replace", [{ field: "password", message: labels.passwordHint }]);
        if (!await replacePassword(env, passwords, proof, form.get("code"), password))
          return render("replace", [{ field: "code", message: labels.codeInvalid }]);
        return redirect("/signin?password=saved" + (back ? "&back=" + encodeURIComponent(back) : ""), [clearedSessionCookie(env), browser.cookie(true)]);
      } catch { return bare(503); }
    }
    if (rest === "/signin/link") {
      if (!googleEnabled(env)) return bare(404);
      if (await resolveIdentity(request, env)) return redirect("/settings");
      try {
        const link = await pendingLink(request, env);
        if (!link || link.provider !== "google") return redirect("/signin?google=expired");
        const render = (sent: boolean, invalid = false) =>
          page(context, invalid ? 400 : 200, labels.linkTitle, linkView(link, sent, invalid, context), null, null);
        if (get) return render(url.searchParams.get("sent") === "1");
        const form = await readForm(request);
        if (!form || form.getAll("attempt").length !== 1 || form.get("attempt") !== link.id || form.getAll("action").length !== 1) return bare(400);
        switch (form.get("action")) {
          case "cancel":
            return withSecurity(await cancelLink(env, link, href("/signin") + "?back=" + encodeURIComponent(link.back)));
          case "send":
            if (await admit(env, "send", link.email, network(request))) await sendLinkCode(env, link, delivery);
            return redirect("/signin/link?sent=1");
          case "confirm": {
            if (form.getAll("code").length !== 1 || !await admit(env, "verify", link.email, network(request))) return render(true, true);
            const result = await confirmLink(env, link, form.get("code"));
            return result ? withSecurity(result) : render(true, true);
          }
          default: return bare(400);
        }
      } catch {
        return redirect("/signin?google=failed");
      }
    }
    if (rest === "/signout") return post ? withSecurity(await signOut(request, env, href("/signin"))) : bare(405);
    if (rest === "/signin/code") {
      if (!post) return bare(405);
      const form = await readForm(request);
      const email = form?.get("email") ?? "";
      const back = backOf(form?.get("back"));
      if (!normalizeEmail(email)) return signInPage(context, 400, url, [{ message: labels.emailInvalid, field: "email" }], { email }, env, back);
      try {
        // Mail always leaves after the answer so its round trip cannot reveal membership. Without a ctx the handoff is
        // left running unawaited, which Node keeps alive; a Worker host must pass ctx so the runtime keeps it too.
        await issueLoginCode(env, email, teamsOptions, delivery);
      } catch {
        // Uniform public answer: a configuration fault must not tell a guest anything either; readiness reports it.
      }
      return redirect(`/signin?sent=1${back ? `&back=${encodeURIComponent(back)}` : ""}`);
    }
    if (rest === "/signin/verify") {
      if (!post) return bare(405);
      const form = await readForm(request);
      const back = backOf(form?.get("back"));
      const redeemed = form ? await redeemCode(env, form.get("code")) : null;
      if (!redeemed) return signInPage(context, 400, new URL(href("/signin"), url), [{ message: labels.codeInvalid, field: "code" }], {}, env, back);
      if (back) return withSecurity(seeOther(back, [redeemed.cookie]));
      const notice: NoticeKey = redeemed.kind === "invite" ? "joined" : redeemed.kind === "bootstrap" ? "project-created" : "signed-in";
      return redirect(`/?notice=${notice}`, [redeemed.cookie]);
    }
    if (rest === "/signin/google") {
      if (!post) return bare(405);
      const back = backOf((await readForm(request))?.get("back"));
      return withSecurity(await googleStart(request, env, { connect: false, back: back ?? href("/") }, googleOptions));
    }

    const viewer = await resolveIdentity(request, env);
    if (rest === "/signin") {
      if (!get) return bare(405);
      const back = backOf(url.searchParams.get("back"));
      if (viewer) return back ? withSecurity(seeOther(back)) : redirect("/");
      return signInPage(context, 200, url, [], {}, env, back);
    }
    if (rest === "/google-failed") {
      const back = backOf(url.searchParams.get("back"));
      return get ? redirect(viewer ? "/settings?google=failed" : `/signin?google=failed${back ? "&back=" + encodeURIComponent(back) : ""}`) : bare(405);
    }
    if (!viewer) return toSignIn(request, rest === "/");

    if (rest === "/") return get ? dashboardPage(context, 200, url, env, viewer) : bare(405);
    if (rest === "/projects") {
      if (!post) return bare(405);
      const form = await readForm(request);
      if (!form) return bare(400);
      const values = { id: form.get("id") ?? "", name: form.get("name") ?? "" };
      const created = await createProject(env, viewer.userId, values);
      if (created.ok) return redirect("/?notice=project-created");
      if (created.reason === "forbidden") return refusalPage(context, 403, viewer);
      const conflict = created.reason === "conflict";
      return dashboardPage(context, conflict ? 409 : 400, url, env, viewer, [{ message: conflict ? labels.projectConflict : labels.projectInvalid, field: conflict ? "project-id" : validProjectId(values.id) ? "project-name" : "project-id" }], values);
    }
    if (rest === "/settings") return get ? settingsPage(context, 200, url, env, viewer) : bare(405);
    const requireSignIn = () => page(context, 403, labels.settingsTitle, html`
<div class="zc-teams-head"><h1 class="zc-teams-title">${labels.settingsTitle}</h1></div>
${errorSummary([{ message: labels.settingsSignIn }], labels)}
<a class="zc-button" href="${href("/settings#signout")}">${labels.settingsTitle}</a>`, viewer, "settings");
    if (rest === "/settings/profile") {
      if (!post) return bare(405);
      const form = await readForm(request);
      if (!form) return bare(400);
      if (!await freshSession(env, viewer)) return requireSignIn();
      const name = normalizeName(form.get("name"));
      if (!name) return settingsPage(context, 400, url, env, viewer, [{ message: labels.profileInvalid, field: "display-name" }], { name: form.get("name") ?? "" });
      // The user-id-only host helper cannot guard against session rotation between parsing and commit.
      const [updated] = await env.DB.batch([env.DB.prepare(`UPDATE user SET name=?1, updatedAt=datetime('now')
 WHERE id=?2 AND email=?3 AND emailVerified=1 AND ${ACTIVE_USER_SQL("?2")}
 AND EXISTS(SELECT 1 FROM session s WHERE s.id=?4 AND s.userId=?2 AND ${FRESH_SESSION_SQL})`)
        .bind(name, viewer.userId, viewer.email, viewer.sessionId)]);
      return updated.meta?.changes ? redirect("/settings?notice=profile-saved") : requireSignIn();
    }
    if (rest === "/settings/apps/revoke") {
      if (!post) return bare(405);
      const form = await readForm(request);
      const grant = form?.get("grant");
      if (!form || form.size !== 1 || !grant) return bare(400);
      if (!await freshSession(env, viewer)) return requireSignIn();
      if (await revokeConnectedApp(env, viewer, grant)) return redirect("/settings?notice=app-revoked#apps");
      return settingsPage(context, 409, url, env, viewer, [{ message: labels.stale, field: "apps-title" }]);
    }
    if (rest === "/settings/google") {
      if (!googleEnabled(env)) return bare(404);
      if (await googleStatus(env, viewer.userId) !== "available") return redirect("/settings");
      const form = post ? await readForm(request) : null;
      if (post && (!form || [...form.keys()].some(key => form.getAll(key).length !== 1))) return bare(400);
      if (form?.get("action") === "connect")
        return withSecurity(await googleStart(request, env, { connect: true, confirmation: form.get("confirmation") ?? "" }, googleOptions));
      if (await googleConnectionProof(env, viewer)) return redirect("/settings#google");
      const binding = await hmacSign(env.AUTH_SECRET, "refresh-google", viewer.sessionId);
      const render = (sent = false, invalid = false) => page(context, invalid ? 400 : 200, labels.googleTitle,
        refreshView(viewer, binding, sent, invalid, context), viewer, "settings");
      if (!form) return render();
      if (!await hmacVerify(env.AUTH_SECRET, "refresh-google", viewer.sessionId, form.get("binding") ?? "")) return bare(403);
      if (form.get("action") === "send") {
        await sendSettingsCode(env, viewer, network(request), delivery);
        return render(true);
      }
      if (form.get("action") !== "verify") return bare(400);
      const cookie = await refreshSettings(env, viewer, network(request), form.get("code"));
      return cookie ? redirect("/settings#google", [cookie]) : render(true, true);
    }
    return await projectRoute(context, request, url, env, viewer, rest) ?? refusalPage(context, 404, viewer);
  }

  async function hostPage(request: Request, env: HostedTeamsEnv, own: ConsoleHostPage): Promise<Response> {
    if (!sameOrigin(request, env)) return bare(403);
    if (!await healthy(env)) return bare(503);
    const context = contextFor(request);
    const viewer = await resolveIdentity(request, env);
    if (!viewer) return toSignIn(request);
    const project = await admitted(context, env, viewer, own.projectId, own.minRole);
    if (project instanceof Response) return project;
    const body = html`${projectHeader(project, own.href, context)}\n${await own.body(context, viewer)}`;
    return page(context, own.status ?? 200, `${own.title} · ${project.name}`, body, viewer, "projects");
  }

  const oauthDocument = (context: ConsoleViewContext, title: string, body: (context: ConsoleViewContext) => SafeHtml) => views.document({ title, body: body(context), viewer: null, nav: null }, context).toString();
  const oauthPages: TeamsConsole["oauthPages"] = Object.freeze({
    signInPath: href("/signin"),
    connectionsPath: href("/settings/apps"),
    stylesheet: stylesheetHref,
    renderConsent: (view: OAuthConsentView, request: Request) => oauthDocument(contextFor(request), labels.consentTitle, context => views.consent({
      action: view.action, clientId: view.client.id, project: view.project, person: view.person, resource: view.resource, authoring: view.authoring,
      scopes: view.scopes, message: view.message ?? null,
    }, context)),
    renderError: (view: OAuthErrorView, request: Request) => oauthDocument(contextFor(request), view.title, context => views.oauthMessage({ title: view.title, message: view.message }, context)),
    renderConnections: (view: OAuthConnectionsView, request: Request) => oauthDocument(contextFor(request), labels.connectedAppsTitle, context => views.connections({
      person: view.person, revoked: view.revoked,
      connectedApps: view.connections.map(connection => ({
        id: connection.grantId, name: connection.clientId, projectId: connection.projectId, projectName: connection.projectName,
        scopes: connection.scopes, lastUsed: connection.lastUsed, expires: connection.expires, revokeAction: view.action,
      })),
    }, context)),
  });

  return {
    views, labels, basePath, stylesheetHref, handle, hostPage, oauthPages,
    withReview(request, env, projectId, minimum, action) {
      return withProjectMember(request, env, projectId, minimum, async ({ userId, sessionId, role }) => {
        const proof = (binding: string) => JSON.stringify([sessionId, projectId, binding]);
        return action({
          actor: { userId, role, projectId },
          sign: binding => hmacSign(env.AUTH_SECRET, "mcp-review", proof(binding)),
          async decision(binding) {
            if (request.method !== "POST" || request.headers.has("authorization")) return null;
            const raw = await readCapped(request, 2048);
            if (typeof raw !== "string") return null;
            const form = new URLSearchParams(raw);
            const decision = form.get("decision");
            if (form.size !== 2 || (decision !== "approve" && decision !== "reject") ||
              !await hmacVerify(env.AUTH_SECRET, "mcp-review", proof(binding), form.get("csrf") ?? "")) return null;
            return decision;
          },
        });
      });
    },
    reviewPage(request, env, view) {
      const ja = contextFor(request).locale === "ja";
      if (view.state === "denied") {
        const title = ja ? "確認の権限がありません" : "Review access denied";
        return hostPage(request, env, { title, status: 403, projectId: view.projectId, href: view.href, minRole: "member",
          body: () => html`<section class="zc-teams-section"><h1 class="zc-teams-title" tabindex="-1" autofocus>${title}</h1>
<p>${ja ? "この操作を確認するには、プロジェクトの管理者にお問い合わせください。" : "Contact the project administrator to request access."}</p></section>` });
      }
      const publish = view.kind === "publish";
      const title = publish ? (ja ? "公開内容の確認" : "Review publication") : (ja ? "下書きの変更を確認" : "Review draft changes");
      const states: Record<string, string> = { ready: "保存可能", empty: "変更なし", pending: "確認待ち", expired: "期限切れ", stale: "再確認が必要", rejected: "拒否済み", approved: "承認済み",
        applying: "適用中", succeeded: "完了", failed: "失敗",
        unknown: "結果が不明です。再試行する前に処理の受領記録を確認してください。",
        "reconciliation-needed": "CMSにはすでに反映されています。ワークスペースと監査の受領記録を確認してください。" };
      const counts: Record<string, string> = { added: "追加", changed: "変更", removed: "削除", skipped: "スキップ", blocked: "不可", unchanged: "変更なし" };
      const en: Record<string, string> = { pending: "Awaiting review", stale: "Changes are out of date. Request a new plan.", expired: "Review expired. Request a new plan.",
        applying: "Applying changes", unknown: "Outcome unknown. Check the receipt before retrying.",
        "reconciliation-needed": "CMS updated. Check the workspace and audit receipt.", succeeded: publish ? "Published to the CMS" : "Saved as drafts",
        rejected: "Changes rejected", approved: "Approved for one application", failed: "Apply failed", empty: "No changes" };
      const operations: Record<string, string> = { "create-entry": "新規作成", "set-fields": "項目の編集", "clear-field": "項目のクリア",
        reorder: "並べ替え", "link-reference": "参照の設定", "link-asset": "素材の設定", "restore-revision": "版の復元",
        trash: "ごみ箱へ移動", "restore-from-trash": "ごみ箱から復元", "unpublish-entry": "公開停止", "republish-entry": "再公開", supersede: "上書き" };
      function renderChange(value: unknown) {
        const row = value as { modelId?: string; recordId?: string; entry?: { modelId: string; recordId: string };
          before?: unknown; after?: unknown; change?: string; paths?: string[]; kind?: string };
        const ref = row.entry ?? row;
        if (!ref.recordId) return html`<details open><summary>${ja ? "公開の詳細" : "Publication details"}</summary><pre>${JSON.stringify(value, null, 2)}</pre></details>`;
        function side(data: unknown, label: string) {
          if (!data) return html`<div><strong>${label}</strong><p>—</p></div>`;
          const fields = data as Record<string, unknown>;
          const values = fields.values && typeof fields.values === "object" ? fields.values : fields;
          return html`<div><strong>${label}</strong>
${typeof fields.lifecycle === "string" && html`<p class="zc-teams-muted">${ja ? fields.lifecycle === "published" ? "公開中" : "下書き" : fields.lifecycle}</p>`}
${Object.entries(values).map(([key, v]) => html`<p class="zc-teams-mono">${key}</p><pre>${typeof v === "string" && v.length ? v : JSON.stringify(v)}</pre>`)}</div>`;
        }
        return html`<article>
<h2 class="zc-teams-section__title">${ref.modelId} / ${ref.recordId}</h2>
<p class="zc-teams-muted">${ja ? counts[row.change ?? ""] ?? row.change : row.change} · ${ja ? operations[row.kind ?? ""] ?? "公開" : row.kind?.replaceAll("-", " ") ?? "Publish"}</p>
<div class="zc-teams-review__sides">${side(row.before, ja ? "変更前" : "Before")}${side(row.after, ja ? "変更後" : "After")}</div>
${row.paths?.length ? html`<p>${ja ? "影響するページ" : "Affected pages"} · ${row.paths.join(", ")}</p>` : null}
</article>`;
      }
      return hostPage(request, env, { title, projectId: view.projectId, href: view.href, minRole: publish ? "admin" : "member",
        body: () => html`<section class="zc-teams-section zc-teams-review">
<h1 class="zc-teams-title" tabindex="-1" autofocus>${title}</h1>
<p role="status" class="zc-teams-strong">${ja ? states[view.state] ?? view.state : en[view.state] ?? view.state}</p>
<p>${view.client} · ${view.environment} → ${view.destination}</p>
${view.state === "pending" && html`<p>${publish ? (ja ? "他の下書きも含め、保留中のすべての変更をCMSに公開します。" : "This publishes all pending changes to the CMS, including other drafts.")
  : (ja ? "以下の変更を下書きに保存します。公開はしません。" : "These changes will be saved as drafts. The published site stays unchanged.")}</p>`}
<p>${Object.entries(view.counts).map(([name, count]) => (ja ? counts[name] ?? name : name) + " " + count).join(" · ")}</p>
<details><summary>${ja ? "確認用ダイジェスト" : "Review digest"}</summary><code class="zc-teams-mono">${view.digest}</code></details>
${view.total ? html`<p>${view.offset + 1}–${view.offset + view.rows.length} / ${view.total}</p>` : html`<p>${ja ? "変更なし" : "No changes"}</p>`}
${view.rows.map(renderChange)}
<nav class="zc-teams-actions">
${view.offset > 0 && html`<a class="zc-button" href="${view.href}?offset=${view.offset - 25}">${ja ? "前へ" : "Previous"}</a>`}
${view.offset + view.rows.length < view.total && html`<a class="zc-button" href="${view.href}?offset=${view.offset + 25}">${ja ? "次へ" : "Next"}</a>`}
</nav>
${view.state === "pending" && view.csrf && view.total > 0 && html`<form method="post" action="${view.href}" class="zc-teams-actions">
<input type="hidden" name="csrf" value="${view.csrf}">
<button class="zc-button zc-button--primary" name="decision" value="approve">${publish ? (ja ? "全変更の公開を承認" : "Approve publication of all changes") : (ja ? "下書きの保存を承認" : "Approve saving drafts")}</button>
<button class="zc-button" name="decision" value="reject">${ja ? "拒否" : "Reject"}</button></form>`}
</section>` });
    },
    async fetch(request, env, executionContext) {
      return await handle(request, env, executionContext) ?? refusalPage(contextFor(request), 404, null);
    },
  };
}
