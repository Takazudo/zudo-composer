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
declare const PROJECT_CREATION_POLICIES: readonly ProjectCreationPolicy[];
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
/** A signed-in person resolved against one project. */
interface ProjectActor extends TeamsIdentity {
    projectId: string;
    role: "admin" | "member";
}
/** Outcome of handing a code to the MAIL binding. Never retried automatically. */
type CodeDelivery = "accepted" | "rejected" | "unconfirmed";
/** `suppressed`: nothing was issued (unknown address, resend interval, or policy). Public callers must not reveal it. */
type CodeIssuance = CodeDelivery | "suppressed" | "queued";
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

declare const TEAM_ROLES: readonly ["admin", "member", "revoked"];
type TeamRole = (typeof TEAM_ROLES)[number];
type ActiveRole = Exclude<TeamRole, "revoked">;
type TeamCapability = "sign-in" | "read-content" | "prepare-changes" | "publish-changes" | "connect-apps" | "manage-team" | "manage-clients" | "project-settings" | "read-audit";
declare const APP_SCOPES: readonly ["read", "propose", "publish", "mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets", "mcp:publish", "mcp:audit"];
type AppScope = (typeof APP_SCOPES)[number];
/** What each role may do in its project, and the most an app connected by that role may be granted. */
declare const ROLE_CAPABILITIES: Readonly<Record<TeamRole, {
    capabilities: readonly TeamCapability[];
    scopes: readonly AppScope[];
}>>;
declare function isTeamRole(value: unknown): value is TeamRole;
declare function roleCan(role: TeamRole, capability: TeamCapability): boolean;
/** True when `role` has every capability of `minimum`. */
declare function roleSatisfies(role: TeamRole, minimum: ActiveRole): boolean;
/** Scopes a member with `role` may grant to an app, in canonical order. */
declare function grantableScopes(role: TeamRole, requested: readonly string[]): AppScope[];

interface TeamsMigration {
    id: string;
    up: string;
    down: string;
}
declare const TEAMS_MIGRATIONS: readonly TeamsMigration[];
/** Every table the schema owns, in creation order (the ledger `team_migrations` is created on first apply). */
declare const TEAMS_TABLES: readonly ["user", "session", "account", "verification", "team_installation", "team_projects", "team_project_members", "team_audit", "team_invitations", "team_codes", "team_oauth_grants", "team_oauth_codes", "team_oauth_tokens", "team_read_credentials", "team_oauth_token_uses"];
declare const TEAMS_TRIGGERS: readonly ["team_project_created", "team_member_role", "team_code_issue", "team_code_redeem", "team_invitation_cancel", "team_member_apps"];
declare const TEAMS_LEDGER_TABLE = "team_migrations";
declare function teamsMigrationStatements(sql: string): string[];
declare function teamsMigrationChecksum(migration: TeamsMigration): Promise<string>;
declare class TeamsMigrationError extends Error {
    constructor(message: string);
}
/** Ledger rows compared with the shipped migrations: `pending` ids, and ids whose recorded checksum differs. */
declare function readTeamsMigrationStatus(db: TeamsD1Database): Promise<{
    applied: string[];
    pending: string[];
    mismatched: string[];
    unknown: string[];
}>;
/**
 * Apply every pending migration (or, with `down`, roll back applied ones newest first down to but excluding `target`)
 * in one D1 batch together with the ledger rows. Refuses a ledger whose checksums differ from the shipped text.
 * Never reseeds or deletes data outside a down migration.
 */
declare function applyTeamsMigrations(db: TeamsD1Database, options?: {
    down?: boolean;
    target?: string;
}): Promise<{
    applied: string[];
}>;
declare const TEAMS_CREDENTIAL_MIGRATIONS: readonly TeamsMigration[];
declare function readTeamsCredentialMigrationStatus(db: TeamsD1Database): Promise<{
    applied: string[];
    pending: string[];
    mismatched: string[];
    unknown: string[];
}>;
declare function applyTeamsCredentialMigrations(db: TeamsD1Database, options?: {
    down?: boolean;
}): Promise<{
    applied: string[];
}>;

/** Headers for every protected or redirect response. */
declare const PRIVATE_HEADERS: Readonly<Record<string, string>>;
declare function emptyResponse(status: number, extra?: Record<string, string>): Response;
/** 303 See Other with any number of Set-Cookie values. `location` must already be validated. */
declare function seeOther(location: string, cookies?: readonly string[]): Response;
/** AUTH_ORIGIN is an exact origin: https, or plain http only on a loopback host for local runs. */
declare function validAuthOrigin(value: unknown): value is string;
/**
 * The request is addressed to AUTH_ORIGIN, and an unsafe method carries an Origin header equal to it.
 * Same-origin form posts send Origin; a cross-site form or a request without Origin is refused.
 */
declare function sameOrigin(request: Request, env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">): boolean;
/** A same-origin absolute path for a post-write redirect; anything else becomes `fallback`. Never an open redirect. */
declare function safeReturnPath(value: unknown, origin: string, fallback?: string): string;
/** Case-insensitive address, compared exactly otherwise: no dot or plus stripping. */
declare function normalizeEmail(value: unknown): string | null;
declare function validProjectId(value: unknown): value is string;
/** Display names: 1–80 characters after trimming, no control characters. */
declare function normalizeName(value: unknown): string | null;

declare const MAIL_CODE_URL = "https://mail.internal/code";
/** A non-2xx response carrying `X-Composer-Mail-Handoff: rejected` confirms the provider refused the message. */
declare const MAIL_HANDOFF_HEADER = "X-Composer-Mail-Handoff";
/**
 * Hand one code to the MAIL binding. 2xx (without a contrary header) is `accepted`; a non-2xx with the rejection
 * header is `rejected`; anything else, including a thrown transport error, is `unconfirmed`. Never retried and never
 * logged: an unconfirmed handoff may still deliver.
 */
declare function deliverCode(env: Pick<HostedTeamsEnv, "MAIL" | "AUTH_ORIGIN">, email: string, code: string, purpose?: "google-link" | "password-set"): Promise<CodeDelivery>;

declare const SESSION_LIFETIME_SECONDS = 28800;
/** `__Host-` (Secure, Path=/, no Domain) on https; a plain name on a loopback http origin, where `__Host-` is refused. */
declare function sessionCookieName(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">): string;
declare function clearedSessionCookie(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">): string;
/** The global identity behind the request's session cookie, or null. Does not check any project. */
declare function resolveIdentity(request: Request, env: HostedTeamsEnv): Promise<TeamsIdentity | null>;
/** Delete the session (when the cookie verifies) and clear the cookie. Same-origin POST only; 303 to `location`. */
declare function signOut(request: Request, env: HostedTeamsEnv, location?: string): Promise<Response>;
/** Remove expired sessions and verification rows; safe to call from a scheduled handler. */
declare function pruneExpired(db: TeamsD1Database): Promise<void>;

declare const CODE_LIFETIME_SECONDS = 900;
declare const CODE_RESEND_INTERVAL_SECONDS = 60;
declare class TeamsConfigurationError extends Error {
    constructor(message: string);
}
declare function normalizeCode(value: unknown): string | null;
/**
 * Issue a sign-in code. Only an active member (or the founder) gets one, plus the BOOTSTRAP_EMAIL before enrollment;
 * at most one per address per minute. A public caller must answer every outcome identically (no membership hints).
 */
interface CodeDeliveryOptions {
    /** The Worker's `ctx.waitUntil`. When given, mail is handed off after the response, so timing reveals no membership. */
    waitUntil?: (promise: Promise<unknown>) => void;
}
declare function issueLoginCode(env: HostedTeamsEnv, emailInput: unknown, options?: HostedTeamsOptions, delivery?: CodeDeliveryOptions): Promise<CodeIssuance>;
interface Redemption {
    cookie: string;
    sessionId: string;
    email: string;
    kind: "bootstrap" | "invite" | "login";
    projectId: string | null;
}
/**
 * Redeem a code and start a session in the same D1 batch: a login code signs an active member in; the bootstrap code
 * enrolls the founder (installation, fixed project, admin membership); an invitation code joins its project as a
 * member, creating the user when needed. Every invalid, expired, consumed or cancelled code answers null alike.
 */
declare function redeemCode(env: HostedTeamsEnv, codeInput: unknown): Promise<Redemption | null>;

/** Refusals map to HTTP: `invalid` 400, `forbidden` 403, the conflicts 409, the two delivery outcomes 503. */
type TeamsRefusal = "invalid" | "forbidden" | "conflict" | "too-soon" | "stale" | "last-admin" | "rejected" | "unconfirmed";
type TeamsResult<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    reason: TeamsRefusal;
};
declare function refusalStatus(reason: TeamsRefusal): 400 | 403 | 409 | 503;
interface TeamsInstallation {
    founder: string;
    projectCreation: ProjectCreationPolicy;
    enrolled: number;
}
declare function readInstallation(db: TeamsD1Database): Promise<TeamsInstallation | null>;
/** The role `userId` holds in `projectId`, or null when there is no membership row. */
declare function projectRole(db: TeamsD1Database, userId: string, projectId: string): Promise<TeamRole | null>;
interface TeamsProjectSummary {
    id: string;
    name: string;
    role: ActiveRole;
}
/** Projects where `userId` is an active member, by name. */
declare function listProjects(db: TeamsD1Database, userId: string): Promise<TeamsProjectSummary[]>;
/** Whether the installation policy lets `userId` create a project now. */
declare function canCreateProject(db: TeamsD1Database, userId: string): Promise<boolean>;
/** Create a project and, in the same statement's trigger, its team with the creator as admin plus the audit row. */
declare function createProject(env: HostedTeamsEnv, actorId: string, input: {
    id: unknown;
    name: unknown;
}): Promise<TeamsResult<{
    id: string;
    name: string;
}>>;
interface TeamsInvitationIssued {
    invitationId: string;
    generation: number;
    delivery: "accepted";
}
/** Invite an address to the project as a member. Refused for an active member and within a minute of the last issue. */
declare function invite(env: HostedTeamsEnv, actorId: string, projectId: string, emailInput: unknown): Promise<TeamsResult<TeamsInvitationIssued>>;
/** Issue a fresh code for the exact invitation generation the admin saw (pending, expired or cancelled; not accepted). */
declare function resendInvitation(env: HostedTeamsEnv, actorId: string, projectId: string, invitationId: unknown, generation: unknown): Promise<TeamsResult<TeamsInvitationIssued>>;
/** Cancel a pending, unexpired invitation generation; its code stops working immediately. */
declare function cancelInvitation(env: HostedTeamsEnv, actorId: string, projectId: string, invitationId: unknown, generation: unknown): Promise<TeamsResult<null>>;
/**
 * Set a member's role. `revoked` ends their access to this project at once and deletes their app grants, codes and
 * tokens for it; their global session survives while they remain active elsewhere. The database refuses to leave a
 * project without an admin. A revoked member returns only through a new invitation.
 */
declare function changeRole(env: HostedTeamsEnv, actorId: string, projectId: string, userId: unknown, role: unknown): Promise<TeamsResult<null>>;
declare function revokeMember(env: HostedTeamsEnv, actorId: string, projectId: string, userId: unknown): Promise<TeamsResult<null>>;
interface TeamsMember {
    userId: string;
    name: string;
    email: string;
    role: TeamRole;
    changed: number;
    google: number;
}
/** Admin only: every membership of the project, including email addresses. */
declare function listMembers(env: HostedTeamsEnv, actorId: string, projectId: string): Promise<TeamsResult<TeamsMember[]>>;
interface TeamsInvitation {
    id: string;
    email: string;
    generation: number;
    issuerName: string | null;
    issued: number;
    expires: number;
    changed: number;
    status: "pending" | "accepted" | "cancelled" | "expired";
    handoff: "unconfirmed" | "rejected" | "accepted";
}
/** Admin only: invitations issued in the past 30 days, newest first. */
declare function listInvitations(env: HostedTeamsEnv, actorId: string, projectId: string): Promise<TeamsResult<TeamsInvitation[]>>;
interface TeamsAuditRow {
    id: number;
    actor: string;
    subject: string;
    projectId: string | null;
    event: string;
    recorded: number;
}
/** Admin only: the project's audit rows, newest first, below `before` when given. */
declare function readAudit(env: HostedTeamsEnv, actorId: string, projectId: string, page?: {
    before?: number;
    limit?: number;
}): Promise<TeamsResult<TeamsAuditRow[]>>;
/** Change the signed-in person's display name. */
declare function updateProfile(env: HostedTeamsEnv, userId: string, input: {
    name: unknown;
}): Promise<TeamsResult<{
    name: string;
}>>;

/**
 * Run `handler` only for an active member of `projectId` holding at least `minRole`, rechecked on every request.
 * - wrong origin, or an unsafe method without a matching Origin header: 403
 * - no valid session: 401
 * - not a member, revoked, or an unknown project: 404 (no hint that the project exists)
 * - a member below `minRole`: 403
 * All refusals are bodyless, private and no-store.
 */
declare function withProjectMember(request: Request, env: HostedTeamsEnv, projectId: string, minRole: ActiveRole, handler: (actor: ProjectActor) => Response | Promise<Response>): Promise<Response>;
/**
 * An `authorize` callback for `createHostedContentService` bound to one project: every service call rechecks that the
 * actor id is still an active member with at least `minRole`. `refuse` builds the error the host's service expects,
 * typically `message => new HostedContentError("forbidden", message)` from `zudo-composer/hosted-content`.
 */
declare function projectMemberAuthorizer(env: Pick<HostedTeamsEnv, "DB">, projectId: string, options?: {
    minRole?: ActiveRole;
    refuse?: (message: string) => Error;
}): (actor: {
    id: string;
}) => Promise<void>;

interface TeamsAppClient {
    id: string;
    project: string;
    redirect: string;
    scopes: AppScope[];
    resource?: string;
}
declare function validClientRegistry(input: unknown): input is TeamsAppClient[];
/** Parse APP_CLIENTS; absent means no clients. Returns null for malformed JSON or an invalid registry. */
declare function parseClientRegistry(value: string | undefined): TeamsAppClient[] | null;
/** The registered client whose id and callback both match exactly (loopback port aside), or undefined. */
declare function clientFor(clients: readonly TeamsAppClient[], id: unknown, redirect: unknown): TeamsAppClient | undefined;

/**
 * Whether the installation can serve sign-in: valid AUTH_ORIGIN, a signing secret of at least 32 characters, a MAIL
 * binding, a valid APP_CLIENTS registry, every migration applied with its shipped checksum and every table and trigger
 * present, and either a valid BOOTSTRAP_EMAIL before enrollment or an active admin afterwards (an installation without
 * projects yet, under a non-bootstrap-only policy, is administered by its founder).
 */
declare function teamsReady(env: HostedTeamsEnv, options?: Pick<HostedTeamsOptions, "passwords">): Promise<boolean>;
/** Bodyless readiness response: 204 when ready, 503 otherwise. GET or HEAD only. */
declare function readinessResponse(request: Request, env: HostedTeamsEnv, options?: Pick<HostedTeamsOptions, "passwords">): Promise<Response>;

declare const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
declare const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
declare const GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";
declare const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
interface GoogleFlowOptions extends Pick<HostedTeamsOptions, "fetch"> {
    /** Where a failed or cancelled flow lands. Default `/account?google=failed`. */
    failurePath?: string;
    /** Where a completed connection lands. Default `/account`. */
    connectedPath?: string;
}
type Configured = HostedTeamsEnv & {
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
};
declare function googleEnabled(env: HostedTeamsEnv): env is Configured;
declare function googleStatus(env: HostedTeamsEnv, userId: string): Promise<"connected" | "available" | "disabled">;
/** Include this value only in the signed-in user's explicit Connect form. */
declare function googleConnectionProof(env: HostedTeamsEnv, viewer: TeamsIdentity): Promise<string | null>;
/**
 * Begin a Google flow from a same-origin form POST. `connect` requires a signed-in active person without a connected
 * Google account; sign-in requires that nobody is signed in. Answers 303 to Google, or to the failure path.
 */
declare function googleStart(request: Request, env: HostedTeamsEnv, start: {
    connect: boolean;
    confirmation?: string;
    back?: string;
}, options?: GoogleFlowOptions): Promise<Response>;
/** Verify a Google ID token's RS256 signature against Google's published keys and every claim this flow relies on. */
declare function verifyGoogleIdToken(token: string, expected: {
    clientId: string;
    nonce: string;
    fetch: (request: Request) => Promise<Response>;
    now?: number;
}): Promise<{
    sub: string;
    email: string;
} | null>;
/**
 * Google's redirect back to `<AUTH_ORIGIN>/api/auth/callback/google`. The state is single use and bound to the session
 * that started a connection (or to no session for a sign-in). A cancelled prompt, any mismatch or any error lands on
 * the failure path without a session.
 */
declare function googleCallback(request: Request, env: HostedTeamsEnv, options?: GoogleFlowOptions): Promise<Response>;

export { APP_SCOPES, CODE_LIFETIME_SECONDS, CODE_RESEND_INTERVAL_SECONDS, GOOGLE_AUTHORIZATION_ENDPOINT, GOOGLE_CALLBACK_PATH, GOOGLE_JWKS_ENDPOINT, GOOGLE_TOKEN_ENDPOINT, MAIL_CODE_URL, MAIL_HANDOFF_HEADER, PRIVATE_HEADERS, PROJECT_CREATION_POLICIES, ROLE_CAPABILITIES, SESSION_LIFETIME_SECONDS, TEAMS_CREDENTIAL_MIGRATIONS, TEAMS_LEDGER_TABLE, TEAMS_MIGRATIONS, TEAMS_TABLES, TEAMS_TRIGGERS, TEAM_ROLES, TeamsConfigurationError, TeamsMigrationError, applyTeamsCredentialMigrations, applyTeamsMigrations, canCreateProject, cancelInvitation, changeRole, clearedSessionCookie, clientFor, createProject, deliverCode, emptyResponse, googleCallback, googleConnectionProof, googleEnabled, googleStart, googleStatus, grantableScopes, invite, isTeamRole, issueLoginCode, listInvitations, listMembers, listProjects, normalizeCode, normalizeEmail, normalizeName, parseClientRegistry, projectMemberAuthorizer, projectRole, pruneExpired, readAudit, readInstallation, readTeamsCredentialMigrationStatus, readTeamsMigrationStatus, readinessResponse, redeemCode, refusalStatus, resendInvitation, resolveIdentity, revokeMember, roleCan, roleSatisfies, safeReturnPath, sameOrigin, seeOther, sessionCookieName, signOut, teamsMigrationChecksum, teamsMigrationStatements, teamsReady, updateProfile, validAuthOrigin, validClientRegistry, validProjectId, verifyGoogleIdToken, withProjectMember };
export type { ActiveRole, AppScope, CodeDelivery, CodeDeliveryOptions, CodeIssuance, GoogleFlowOptions, HostedTeamsEnv, HostedTeamsOptions, ProjectActor, ProjectCreationPolicy, Redemption, TeamCapability, TeamRole, TeamsAppClient, TeamsAuditRow, TeamsD1Database, TeamsD1Statement, TeamsIdentity, TeamsInstallation, TeamsInvitation, TeamsInvitationIssued, TeamsMember, TeamsMigration, TeamsPasswordOptions, TeamsPasswordRecord, TeamsProjectSummary, TeamsRefusal, TeamsResult, TeamsServiceBinding };
