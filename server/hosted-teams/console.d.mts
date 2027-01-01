declare const TEAM_ROLES: readonly ["admin", "member", "revoked"];
type TeamRole = (typeof TEAM_ROLES)[number];
declare const APP_SCOPES: readonly ["read", "propose", "publish", "mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets", "mcp:publish", "mcp:audit"];
type AppScope = (typeof APP_SCOPES)[number];

/**
 * The consent page. The form posts to `action` (same origin, same query) with `decision` = `allow` | `deny` and one
 * `scope` field per selected scope. No scope may be preselected.
 */
interface OAuthConsentView {
    action: string;
    authoring?: {
        environment: string;
        returnHost: string;
    };
    client: {
        id: string;
    };
    project: {
        id: string;
        name: string;
    };
    person: {
        name: string;
        email: string;
    };
    /** The protected resource the app asks for, as an absolute URL. */
    resource: string;
    /** Scopes this person may grant to this request, in canonical order. */
    scopes: {
        scope: AppScope;
        description: string;
    }[];
    /** Validation message after a refused submission. */
    message?: string;
    stylesheet?: string;
}
interface OAuthErrorView {
    status: number;
    title: string;
    message: string;
    stylesheet?: string;
}
/**
 * Connected apps. Revoking posts to `action` with one field, `grant` = the connection's `grantId`.
 */
interface OAuthConnectionsView {
    action: string;
    person: {
        name: string;
        email: string;
    };
    connections: {
        grantId: string;
        clientId: string;
        projectId: string;
        projectName: string;
        scopes: AppScope[];
        created: number;
        lastUsed: number | null;
        expires: number;
    }[];
    revoked: boolean;
    stylesheet?: string;
}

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
    /** Omit for code/Google-only hosts. Requires the optional credential schema. */
    passwords?: TeamsPasswordOptions;
    /** A host-authenticated network bucket. Absent a trusted source, share one installation bucket. */
    trustedNetwork?: (request: Request) => string;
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
/** Fixed, bounded host KDF. Salt and result are lower-case hex. Verify with a constant-time primitive. */
interface TeamsPasswordRecord {
    version: "scrypt-v1";
    N: 16384;
    r: 8;
    p: 5;
    salt: string;
    result: string;
}
interface TeamsPasswordOptions {
    /** The private sender accepts the password-set purpose and explains the original form. */
    mailPurpose: "password-set";
    hash(password: string, parameters: Omit<TeamsPasswordRecord, "result">): Promise<string>;
    verify(password: string, record: Readonly<TeamsPasswordRecord>): Promise<boolean>;
}

/** A protected resource of one project: an exact path on AUTH_ORIGIN and the scopes it understands. */
interface OAuthResource {
    authoringEnvironment?: string;
    path: string;
    projectId: string;
    scopes: readonly AppScope[];
}
interface OAuthServerOptions {
    resources: readonly OAuthResource[];
    /** Same-origin sign-in page; a signed-out person is sent to `<signInPath>?back=<authorization URL path>`. Default `/signin`. */
    signInPath?: string;
    /** Path of the built-in Connected apps page. Default `/account/connections`. */
    connectionsPath?: string;
    /** Same-origin stylesheet linked from the built-in pages. */
    stylesheet?: string;
    /** Pages of the host's own look. `request` is the one being answered. */
    renderConsent?: (view: OAuthConsentView, request: Request) => string;
    renderError?: (view: OAuthErrorView, request: Request) => string;
    renderConnections?: (view: OAuthConnectionsView, request: Request) => string;
}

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
    signInTitle: string;
    requestTitle: string;
    newCodeTitle: string;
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
    googleSetupHint: string;
    googleConnectFailed: string;
    linkTitle: string;
    linkIntro: string;
    linkSent: string;
    linkConfirm: string;
    linkCancel: string;
    linkInvalid: string;
    linkExpired: string;
    password: string;
    passwordSignIn: string;
    passwordFailed: string;
    passwordSetup: string;
    passwordHint: string;
    passwordIntro: string;
    passwordSent: string;
    newPassword: string;
    passwordSaved: string;
    sendProof: string;
    cancel: string;
    refreshIntro: string;
    refreshCode: string;
    refreshVerify: string;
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
    settingsSignIn: string;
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
    appRevoked: string;
    scopeNames: Readonly<Record<string, string>>;
    scopeDescriptions: Readonly<Record<string, string>>;
    consentDestination?: string;
    consentTitle: string;
    consentIntro: string;
    consentResource: string;
    consentChoose: string;
    consentNothingSelected: string;
    consentAllow: string;
    consentDeny: string;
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

interface ConsoleViewContext {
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
interface ConsoleError {
    message: string;
    field?: string;
}
type ConsoleNav = "projects" | "settings" | null;
interface ConsoleProjectRef {
    id: string;
    name: string;
    editorHref?: string | null;
    /** Host pages for this project, shown after the console's own tabs. */
    links?: readonly ConsoleLink[];
}
interface ConsoleLink {
    label: string;
    href: string;
}
interface ConsoleProjectRow extends ConsoleProjectRef {
    role: "admin" | "member";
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
/**
 * One connected OAuth app of the viewer. When `revokeAction` (a same-origin path) is given, the row has a disconnect
 * form that posts one field, `grant` = `id`, to it.
 */
interface TeamsConnectedApp {
    id: string;
    name: string;
    projectId: string;
    projectName?: string;
    scopes: readonly string[];
    lastUsed: number | null;
    expires: number | null;
    revokeAction?: string;
}
interface Feedback {
    errors: readonly ConsoleError[];
    notice: string | null;
}
/** `back`: the same-origin path to return to after signing in (an OAuth authorization request, for example). */
interface SignInViewProps extends Feedback {
    passwords?: boolean;
    sent: boolean;
    google: boolean;
    values: {
        email?: string;
    };
    back?: string | null;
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
    readOnly?: boolean;
    passwords?: boolean;
    confirmation?: string | null;
    viewer: TeamsIdentity;
    google: "connected" | "available" | "disabled";
    connectedApps: readonly TeamsConnectedApp[];
    values: {
        name?: string;
    };
}
interface MembersViewProps extends Feedback {
    viewer: TeamsIdentity;
    project: ConsoleProjectRow;
    members: readonly ConsoleMemberRow[];
    invitations: readonly ConsoleInvitationRow[];
    values: {
        email?: string;
    };
}
interface ConfirmRevokeViewProps {
    viewer: TeamsIdentity;
    project: ConsoleProjectRow;
    member: ConsoleMemberRow;
}
interface AuditViewProps {
    viewer: TeamsIdentity;
    project: ConsoleProjectRow;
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
 * The OAuth consent page (`createOAuthServer({ renderConsent })`). The form posts to `action` with `decision` =
 * `allow` | `deny` and one `scope` field per selected scope; nothing is preselected.
 */
interface ConsentViewProps {
    authoring?: {
        environment: string;
        returnHost: string;
    };
    action: string;
    clientId: string;
    project: ConsoleProjectRef;
    person: {
        name: string;
        email: string;
    };
    resource: string;
    scopes: readonly {
        scope: string;
        description: string;
    }[];
    message: string | null;
}
/** An authorization-server error page or the standalone Connected apps page. */
interface OAuthMessageViewProps {
    title: string;
    message: string;
}
interface ConnectionsViewProps {
    person: {
        name: string;
        email: string;
    };
    connectedApps: readonly TeamsConnectedApp[];
    revoked: boolean;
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
    consent(props: ConsentViewProps, context: ConsoleViewContext): SafeHtml;
    oauthMessage(props: OAuthMessageViewProps, context: ConsoleViewContext): SafeHtml;
    connections(props: ConnectionsViewProps, context: ConsoleViewContext): SafeHtml;
}
/** `2026-12-26 05:38 JST`: the reader's own time where the context knows their zone, UTC elsewhere. */
declare function formatTime(seconds: number | null | undefined, context?: Pick<ConsoleViewContext, "locale" | "timeZone">): SafeHtml | null;
declare function roleLabel(role: TeamRole, labels: TeamsConsoleLabels): string;
/** The focused error summary: the heading takes focus on load (autofocus, no script) and each item links to its field. */
declare function errorSummary(errors: readonly ConsoleError[], labels: TeamsConsoleLabels): SafeHtml | null;
/** What just happened, in one line. */
declare function notice(text: string | null, id?: string): SafeHtml | null;
interface FieldOptions {
    id: string;
    name: string;
    label: string;
    hint?: string;
    type?: string;
    value?: string;
    autocomplete?: string;
    required?: boolean;
    maxlength?: number;
    /** An address, an id or a code: a phone's keyboard neither capitalizes nor corrects it. */
    verbatim?: boolean;
    /** Takes the focus when the page opens: the one thing the reader came for. */
    autofocus?: boolean;
    /** The id of a further text that explains the field. */
    describedBy?: string;
}
declare function field(options: FieldOptions, errors: readonly ConsoleError[]): SafeHtml;
declare function connectedAppsTable(apps: readonly TeamsConnectedApp[], context: ConsoleViewContext): SafeHtml;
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
interface ConsoleHostPage {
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
interface TeamsConsoleContext {
    waitUntil(promise: Promise<unknown>): void;
}
interface TeamsReviewPage {
    projectId: string;
    href: string;
    kind: "content" | "publish";
    state: string;
    digest: string;
    client: string;
    environment: string;
    destination: string;
    counts: Record<string, number>;
    offset: number;
    total: number;
    rows: unknown[];
    csrf: string | null;
}
interface TeamsConsole {
    /** The controller gets a project actor and form proof, without session details or account data. */
    withReview?(request: Request, env: HostedTeamsEnv, projectId: string, minimum: "member" | "admin", action: (session: {
        actor: {
            userId: string;
            projectId: string;
            role: "member" | "admin";
        };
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
declare class TeamsConsoleConfigurationError extends Error {
    constructor(message: string);
}
/** A stylesheet response for hosts that route `console.css` themselves. */
declare function consoleStylesheetResponse(css: string): Response;
declare function createTeamsConsole(options?: TeamsConsoleOptions): TeamsConsole & Required<Pick<TeamsConsole, "reviewPage" | "withReview">>;

declare const SHAPES: {
    readonly "arrow-left": "m12 19-7-7 7-7M19 12H5";
    readonly check: "M20 6 9 17l-5-5";
    readonly "circle-alert": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 8v4M12 16h.01";
    readonly "circle-check": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM16 9l-5.5 5.5L8 12";
    readonly folders: "M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6zM3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1";
    readonly "log-out": "m16 17 5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4";
    readonly mail: "m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z";
    readonly pencil: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4";
    readonly plus: "M5 12h14M12 5v14";
    readonly settings: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z";
};
type ConsoleIconName = keyof typeof SHAPES;
/** A decorative icon. A control that shows nothing else names itself. */
declare function consoleIcon(name: ConsoleIconName, size?: number): SafeHtml;

export { CONSOLE_CSP, CONSOLE_CSP_GOOGLE, SafeHtml, TeamsConsoleConfigurationError, connectedAppsTable, consoleIcon, consoleLabels, consoleStylesheetResponse, createTeamsConsole, errorSummary, escapeHtml, field, formatTime, html, notice, roleLabel, teamViews, teamsConsoleLabels, teamsConsoleLabelsJa };
export type { AuditViewProps, ConfirmRevokeViewProps, ConnectionsViewProps, ConsentViewProps, ConsoleAuditEntry, ConsoleError, ConsoleHostPage, ConsoleIconName, ConsoleInvitationRow, ConsoleLink, ConsoleMemberRow, ConsoleNav, ConsoleProjectRef, ConsoleProjectRow, ConsoleViewContext, DashboardViewProps, DocumentViewProps, HtmlValue, MembersViewProps, OAuthMessageViewProps, RefusalViewProps, SettingsViewProps, SignInViewProps, TeamViews, TeamsConnectedApp, TeamsConsole, TeamsConsoleContext, TeamsConsoleLabels, TeamsConsoleLocale, TeamsConsoleOptions };
