/** The subset of Cloudflare's `D1PreparedStatement` hosted teams uses. */
interface TeamsD1Statement {
    bind(...values: unknown[]): TeamsD1Statement;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{
        results?: T[];
    }>;
    run(): Promise<{
        meta?: {
            changes?: number;
        };
    }>;
}
/** The subset of Cloudflare's `D1Database` hosted teams uses. Every write goes through `batch`, which is atomic. */
interface TeamsD1Database {
    prepare(sql: string): TeamsD1Statement;
    batch(statements: TeamsD1Statement[]): Promise<{
        results?: unknown[];
        meta?: {
            changes?: number;
        };
    }[]>;
}
/** A private service binding (Cloudflare `Fetcher`). */
interface TeamsServiceBinding {
    fetch(request: Request): Promise<Response>;
}
/**
 * Worker bindings. The names are the operator contract: keep them exactly.
 * - `DB`: the installation's own D1 database (never shared with Hosted Content storage).
 * - `MAIL`: private service binding to the mail Worker (`POST https://mail.internal/code`).
 * - `AUTH_ORIGIN`: exact canonical origin, no trailing slash (`https://…`, or `http://127.0.0.1:<port>` locally).
 * - `AUTH_SECRET`: session signing secret, at least 32 characters. Rotating it signs everyone out.
 * - `BOOTSTRAP_EMAIL`: first administrator, present only until enrollment.
 * - `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`: optional; Google sign-in is disabled unless both are set.
 * - `APP_CLIENTS`: JSON registry of OAuth app clients (see `validClientRegistry`).
 */
interface HostedTeamsEnv {
    DB: TeamsD1Database;
    MAIL: TeamsServiceBinding;
    AUTH_ORIGIN: string;
    AUTH_SECRET: string;
    BOOTSTRAP_EMAIL?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    APP_CLIENTS?: string;
}
type ProjectCreationPolicy = "bootstrap-only" | "founders" | "any-verified-user";
/** Host configuration that is not a binding. */
interface HostedTeamsOptions {
    /** Recorded on the installation at bootstrap. Default `bootstrap-only`. */
    projectCreation?: ProjectCreationPolicy;
    /** The fixed project created with the founder as admin at bootstrap. Required for `bootstrap-only`. */
    bootstrapProject?: {
        id: string;
        name: string;
    };
    /** Outbound fetch for the Google token and key endpoints only. Defaults to the global `fetch`. */
    fetch?: (request: Request) => Promise<Response>;
}
/** A signed-in person, global to the installation. */
interface TeamsIdentity {
    userId: string;
    email: string;
    name: string;
    sessionId: string;
}

type TeamsConsoleLocale = "en" | "ja";
interface TeamsConsoleLabels {
    productName: string;
    skipToContent: string;
    mainNavigation: string;
    projectNavigation: string;
    projects: string;
    settings: string;
    signOut: string;
    members: string;
    audit: string;
    back: string;
    openEditor: string;
    errorSummaryTitle: string;
    noticeTitle: string;
    signInTitle: string;
    signInIntro: string;
    email: string;
    emailHint: string;
    sendCode: string;
    codeTitle: string;
    codeIntro: string;
    code: string;
    codeHint: string;
    verifyCode: string;
    codeSent: string;
    codeInvalid: string;
    emailInvalid: string;
    or: string;
    signInWithGoogle: string;
    googleFailed: string;
    dashboardTitle: string;
    dashboardIntro: string;
    noProjects: string;
    projectName: string;
    projectId: string;
    projectIdHint: string;
    role: string;
    actions: string;
    createProjectTitle: string;
    createProject: string;
    projectInvalid: string;
    projectConflict: string;
    projectCreated: string;
    joined: string;
    signedIn: string;
    roleAdmin: string;
    roleMember: string;
    roleRevoked: string;
    settingsTitle: string;
    profileTitle: string;
    displayName: string;
    displayNameHint: string;
    saveProfile: string;
    profileInvalid: string;
    profileSaved: string;
    googleTitle: string;
    googleConnected: string;
    googleAvailable: string;
    connectGoogle: string;
    googleConnectedNotice: string;
    connectedAppsTitle: string;
    connectedAppsEmpty: string;
    appName: string;
    appProject: string;
    appScopes: string;
    appLastUsed: string;
    appExpires: string;
    revokeApp: string;
    never: string;
    signOutTitle: string;
    signOutIntro: string;
    membersTitle: string;
    membersIntro: string;
    name: string;
    google: string;
    yes: string;
    no: string;
    you: string;
    changeRole: string;
    roleFor: string;
    revoke: string;
    inviteTitle: string;
    inviteIntro: string;
    invite: string;
    invitationsTitle: string;
    noInvitations: string;
    status: string;
    issuedBy: string;
    expires: string;
    delivery: string;
    statusPending: string;
    statusAccepted: string;
    statusCancelled: string;
    statusExpired: string;
    handoffAccepted: string;
    handoffRejected: string;
    handoffUnconfirmed: string;
    resend: string;
    cancelInvitation: string;
    invitationFor: string;
    invited: string;
    resent: string;
    cancelled: string;
    roleChanged: string;
    revoked: string;
    inviteInvalid: string;
    inviteConflict: string;
    tooSoon: string;
    stale: string;
    lastAdmin: string;
    deliveryRejected: string;
    deliveryUnconfirmed: string;
    revokeTitle: string;
    revokeIntro: string;
    confirmRevoke: string;
    keepAccess: string;
    auditTitle: string;
    auditIntro: string;
    noAudit: string;
    when: string;
    actor: string;
    subject: string;
    event: string;
    older: string;
    newest: string;
    events: Readonly<Record<string, string>>;
    forbiddenTitle: string;
    forbiddenIntro: string;
    notFoundTitle: string;
    notFoundIntro: string;
}
declare const teamsConsoleLabels: TeamsConsoleLabels;
declare const teamsConsoleLabelsJa: TeamsConsoleLabels;
declare function consoleLabels(locale?: TeamsConsoleLocale, overrides?: Partial<TeamsConsoleLabels>): TeamsConsoleLabels;

declare const TEAM_ROLES: readonly ["admin", "member", "revoked"];
type TeamRole = (typeof TEAM_ROLES)[number];

/** Escape text for an HTML text node or a double- or single-quoted attribute value. */
declare function escapeHtml(value: unknown): string;
declare const TRUSTED: unique symbol;
/** Markup built by `html`. Only `html` can create one, so a SafeHtml never holds unescaped input. */
declare class SafeHtml {
    #private;
    readonly [TRUSTED] = true;
    private constructor();
    toString(): string;
    /** @internal */
    static fromTemplate(value: string): SafeHtml;
}
/** A value an `html` template accepts: text (escaped), markup, nothing, or a list of those. */
type HtmlValue = SafeHtml | string | number | boolean | null | undefined | readonly HtmlValue[];
/**
 * Tagged template: `html\`<p class="x">${name}</p>\``. Interpolations are escaped; `null`, `undefined` and booleans
 * render nothing, so `${condition && html\`…\`}` is safe. Never interpolate into a tag or attribute name, an unquoted
 * attribute, a URL attribute without checking the scheme, or a `<script>`/`<style>` body.
 */
declare function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml;

interface ConsoleViewContext {
    labels: TeamsConsoleLabels;
    locale: TeamsConsoleLocale;
    /** Turns a console path (`/settings`) into an href under the console's base path. */
    href(path: string): string;
    stylesheetHref: string;
}
/** A validation or refusal message. `field` is the id of the control it concerns; the summary links to it. */
interface ConsoleError {
    message: string;
    field?: string;
}
type ConsoleNav = "projects" | "settings" | null;
interface ConsoleProjectRef {
    id: string;
    name: string;
}
interface ConsoleProjectRow extends ConsoleProjectRef {
    role: "admin" | "member";
    editorHref: string | null;
}
interface ConsoleMemberRow {
    userId: string;
    name: string;
    email: string;
    role: TeamRole;
    google: boolean;
}
interface ConsoleInvitationRow {
    id: string;
    email: string;
    generation: number;
    issuerName: string | null;
    expires: number;
    status: "pending" | "accepted" | "cancelled" | "expired";
    handoff: "unconfirmed" | "rejected" | "accepted";
}
interface ConsoleAuditEntry {
    id: number;
    recorded: number;
    event: string;
    actor: string;
    subject: string;
}
/** One connected OAuth app of the viewer. `revokeAction` is a same-origin path the disconnect form posts to. */
interface TeamsConnectedApp {
    id: string;
    name: string;
    projectId: string;
    scopes: readonly string[];
    lastUsed: number | null;
    expires: number | null;
    revokeAction?: string;
}
interface Feedback {
    errors: readonly ConsoleError[];
    notice: string | null;
}
interface SignInViewProps extends Feedback {
    sent: boolean;
    google: boolean;
    values: {
        email?: string;
    };
}
interface DashboardViewProps extends Feedback {
    viewer: TeamsIdentity;
    projects: readonly ConsoleProjectRow[];
    canCreateProject: boolean;
    values: {
        id?: string;
        name?: string;
    };
}
interface SettingsViewProps extends Feedback {
    viewer: TeamsIdentity;
    google: "connected" | "available" | "disabled";
    connectedApps: readonly TeamsConnectedApp[];
    values: {
        name?: string;
    };
}
interface MembersViewProps extends Feedback {
    viewer: TeamsIdentity;
    project: ConsoleProjectRef;
    members: readonly ConsoleMemberRow[];
    invitations: readonly ConsoleInvitationRow[];
    values: {
        email?: string;
    };
}
interface ConfirmRevokeViewProps {
    viewer: TeamsIdentity;
    project: ConsoleProjectRef;
    member: ConsoleMemberRow;
}
interface AuditViewProps {
    viewer: TeamsIdentity;
    project: ConsoleProjectRef;
    entries: readonly ConsoleAuditEntry[];
    olderHref: string | null;
    newestHref: string | null;
}
interface RefusalViewProps {
    viewer: TeamsIdentity | null;
    status: 403 | 404;
}
interface DocumentViewProps {
    title: string;
    body: SafeHtml;
    viewer: TeamsIdentity | null;
    nav: ConsoleNav;
}
/**
 * Renderers the console composes. A host replaces any subset through `createTeamsConsole({ views })`; the console keeps
 * authentication, form handling, status codes and headers. `document` wraps every page view.
 */
interface TeamViews {
    document(props: DocumentViewProps, context: ConsoleViewContext): SafeHtml;
    signIn(props: SignInViewProps, context: ConsoleViewContext): SafeHtml;
    dashboard(props: DashboardViewProps, context: ConsoleViewContext): SafeHtml;
    settings(props: SettingsViewProps, context: ConsoleViewContext): SafeHtml;
    members(props: MembersViewProps, context: ConsoleViewContext): SafeHtml;
    confirmRevoke(props: ConfirmRevokeViewProps, context: ConsoleViewContext): SafeHtml;
    audit(props: AuditViewProps, context: ConsoleViewContext): SafeHtml;
    refusal(props: RefusalViewProps, context: ConsoleViewContext): SafeHtml;
}
declare function formatTime(seconds: number | null | undefined): SafeHtml | null;
declare function roleLabel(role: TeamRole, labels: TeamsConsoleLabels): string;
/** The focused error summary: the heading takes focus on load (autofocus, no script) and each item links to its field. */
declare function errorSummary(errors: readonly ConsoleError[], labels: TeamsConsoleLabels): SafeHtml | null;
declare function notice(text: string | null, labels: TeamsConsoleLabels): SafeHtml | null;
interface FieldOptions {
    id: string;
    name: string;
    label: string;
    hint?: string;
    type?: string;
    value?: string;
    autocomplete?: string;
    required?: boolean;
    inputmode?: string;
    pattern?: string;
    maxlength?: number;
    spellcheck?: boolean;
}
declare function field(options: FieldOptions, errors: readonly ConsoleError[]): SafeHtml;
/** The built-in views. Pass a subset of replacements as `views` to `createTeamsConsole`. */
declare const teamViews: Readonly<TeamViews>;

/** The console's Content-Security-Policy: nothing but same-origin styles, images and form posts. */
declare const CONSOLE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
/**
 * The policy of a page that shows a Google button. Browsers enforce form-action on the redirects a form submission
 * follows, so the same-origin POST that answers 303 to Google's authorization endpoint needs that one origin too.
 */
declare const CONSOLE_CSP_GOOGLE: string;
interface TeamsConsoleOptions extends HostedTeamsOptions {
    /** `en` (default) or `ja`. */
    locale?: TeamsConsoleLocale;
    /** Replacements for individual labels of the chosen locale. */
    labels?: Partial<TeamsConsoleLabels>;
    /** Replacements for any default view. */
    views?: Partial<TeamViews>;
    /** Mount point such as `/account`; default the origin root. The Google callback stays at `/api/auth/callback/google`. */
    basePath?: string;
    /**
     * The text of `zudo-composer/hosted-teams/console.css`. When given, the console serves it at `<basePath>/console.css`;
     * otherwise the host serves that file itself (for example from static assets) at `stylesheetHref`.
     */
    stylesheet?: string;
    /** Same-origin path of the stylesheet. Default `<basePath>/console.css`. */
    stylesheetHref?: string;
    /** The viewer's connected OAuth apps for the Settings page (the authorization server supplies them). */
    connectedApps?: (env: HostedTeamsEnv, viewer: TeamsIdentity) => Promise<readonly TeamsConnectedApp[]>;
    /** A link from the dashboard to a project's editor, or null for none. */
    editorHref?: (projectId: string) => string | null;
}
/** The Worker's execution context; only `waitUntil` is used. */
interface TeamsConsoleContext {
    waitUntil(promise: Promise<unknown>): void;
}
interface TeamsConsole {
    /** Handle a console request; any other path answers the console's 404 page. */
    fetch(request: Request, env: HostedTeamsEnv, context?: TeamsConsoleContext): Promise<Response>;
    /** Handle a console request, or answer null for a path the console does not own so the host can route it. */
    handle(request: Request, env: HostedTeamsEnv, context?: TeamsConsoleContext): Promise<Response | null>;
    readonly views: Readonly<TeamViews>;
    readonly labels: Readonly<TeamsConsoleLabels>;
    readonly basePath: string;
    readonly stylesheetHref: string;
}
declare class TeamsConsoleConfigurationError extends Error {
    constructor(message: string);
}
/** A stylesheet response for hosts that route `console.css` themselves. */
declare function consoleStylesheetResponse(css: string): Response;
declare function createTeamsConsole(options?: TeamsConsoleOptions): TeamsConsole;

export { CONSOLE_CSP, CONSOLE_CSP_GOOGLE, SafeHtml, TeamsConsoleConfigurationError, consoleLabels, consoleStylesheetResponse, createTeamsConsole, errorSummary, escapeHtml, field, formatTime, html, notice, roleLabel, teamViews, teamsConsoleLabels, teamsConsoleLabelsJa };
export type { AuditViewProps, ConfirmRevokeViewProps, ConsoleAuditEntry, ConsoleError, ConsoleInvitationRow, ConsoleMemberRow, ConsoleNav, ConsoleProjectRef, ConsoleProjectRow, ConsoleViewContext, DashboardViewProps, DocumentViewProps, HtmlValue, MembersViewProps, RefusalViewProps, SettingsViewProps, SignInViewProps, TeamViews, TeamsConnectedApp, TeamsConsole, TeamsConsoleContext, TeamsConsoleLabels, TeamsConsoleLocale, TeamsConsoleOptions };
