declare const TEAM_ROLES: readonly ["admin", "member", "revoked"];
type TeamRole = (typeof TEAM_ROLES)[number];
type ActiveRole = Exclude<TeamRole, "revoked">;
declare const APP_SCOPES: readonly ["read", "propose", "publish", "mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets", "mcp:publish", "mcp:audit"];
type AppScope = (typeof APP_SCOPES)[number];

/** Shown next to each scope on the consent page and in Connected apps. */
declare const OAUTH_SCOPE_DESCRIPTIONS: Readonly<Record<AppScope, string>>;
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
declare function escapeHtml(value: string): string;
declare function renderConsentPage(view: OAuthConsentView): string;
declare function renderErrorPage(view: OAuthErrorView): string;
declare function renderConnectionsPage(view: OAuthConnectionsView): string;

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

/** Refusals map to HTTP: `invalid` 400, `forbidden` 403, the conflicts 409, the two delivery outcomes 503. */
type TeamsRefusal = "invalid" | "forbidden" | "conflict" | "too-soon" | "stale" | "last-admin" | "rejected" | "unconfirmed";
type TeamsResult<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    reason: TeamsRefusal;
};

declare const OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
declare const OAUTH_TOKEN_PATH = "/oauth/token";
declare const OAUTH_REVOKE_PATH = "/oauth/revoke";
declare const OAUTH_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";
declare const OAUTH_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
declare const OAUTH_CODE_LIFETIME_SECONDS = 60;
declare const OAUTH_ACCESS_LIFETIME_SECONDS = 900;
declare const OAUTH_CONNECTION_LIFETIME_SECONDS = 2592000;
declare const OAUTH_REPLAY_GRACE_SECONDS = 60;
/** Prefix of admin-issued read credentials; only routes that opt in with `readCredentials` accept them. */
declare const READ_CREDENTIAL_PREFIX = "zcb_";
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
interface OAuthServer {
    readonly resources: readonly OAuthResource[];
    /** The response for an authorization-server, discovery or Connected apps path, or null for any other path. */
    handle(request: Request, env: HostedTeamsEnv): Promise<Response | null>;
}
/** RFC 8414 metadata for this installation. */
declare function oauthAuthorizationServerMetadata(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, resources?: readonly OAuthResource[]): Record<string, unknown>;
/** RFC 9728 metadata for one protected resource. */
declare function oauthProtectedResourceMetadata(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, resource: OAuthResource): Record<string, unknown>;
/** `WWW-Authenticate` for a protected resource path (RFC 6750 + RFC 9728 `resource_metadata`). */
declare function bearerChallenge(env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">, resourcePath: string, error?: "invalid_token" | "invalid_request" | "insufficient_scope", scope?: readonly string[]): string;
declare function createOAuthServer(options: OAuthServerOptions): OAuthServer;
interface BearerRequirement {
    projectId: string;
    /** The scope the call needs; with a list, any one of them suffices and the principal reports which it holds. */
    scope: AppScope | readonly AppScope[];
    /** The resource path on AUTH_ORIGIN the token must have been issued for, e.g. `/mcp`. */
    resource: string;
    /** Also accept an admin-issued read credential (only meaningful where `read` suffices). */
    readCredentials?: boolean;
}
type BearerPrincipal = {
    kind: "app";
    userId: string;
    email: string;
    projectId: string;
    clientId: string;
    grantId: string;
    role: ActiveRole;
    scopes: AppScope[];
} | {
    kind: "read-credential";
    projectId: string;
    credentialId: string;
    scopes: ["read"];
};
type BearerResolution = {
    ok: true;
    principal: BearerPrincipal;
} | {
    ok: false;
    response: Response;
};
/**
 * Verify the request's bearer token for one call. Cookies are never read. Every call rechecks the token's expiry and
 * resource, its grant, the registered client, the granted scopes and the member's current role in the project, then
 * records `last_used` and the token's first use. 401 (with a `resource_metadata` challenge) for a missing or unusable token, 403
 * `insufficient_scope` for a valid token without the needed scope.
 */
declare function resolveBearer(request: Request, env: HostedTeamsEnv, requirement: BearerRequirement): Promise<BearerResolution>;
/** Run `handler` only for a bearer token that satisfies `requirement` right now; otherwise answer the refusal. */
declare function withBearer(request: Request, env: HostedTeamsEnv, requirement: BearerRequirement, handler: (principal: BearerPrincipal) => Response | Promise<Response>): Promise<Response>;
interface TeamsConnection {
    grantId: string;
    clientId: string;
    projectId: string;
    projectName: string;
    scopes: AppScope[];
    created: number;
    lastUsed: number | null;
    expires: number;
}
/** The person's live connections (a consent whose code was exchanged), optionally for one project. */
declare function listConnections(env: Pick<HostedTeamsEnv, "DB">, userId: string, projectId?: string): Promise<TeamsConnection[]>;
/** Revoke one of the person's own connections: the grant and every code and token of it, at once. Audited. */
declare function revokeConnection(env: Pick<HostedTeamsEnv, "DB">, userId: string, grantId: unknown): Promise<boolean>;
interface TeamsReadCredential {
    id: string;
    label: string;
    createdBy: string;
    created: number;
    lastUsed: number | null;
    expires: number | null;
}
/** Admin only. The token is returned once and stored only as a digest. `expiresInDays` 1–366; omit for no expiry. */
declare function issueReadCredential(env: Pick<HostedTeamsEnv, "DB">, actorId: string, projectId: string, input: {
    label: unknown;
    expiresInDays?: unknown;
}): Promise<TeamsResult<{
    id: string;
    token: string;
    label: string;
    expires: number | null;
}>>;
/** Admin only: the project's read credentials, without their tokens. */
declare function listReadCredentials(env: Pick<HostedTeamsEnv, "DB">, actorId: string, projectId: string): Promise<TeamsResult<TeamsReadCredential[]>>;
/** Admin only: revoke a read credential at once. Audited. */
declare function revokeReadCredential(env: Pick<HostedTeamsEnv, "DB">, actorId: string, projectId: string, credentialId: unknown): Promise<TeamsResult<null>>;
/** Remove expired codes, connections, access tokens, spent refresh tokens past their grace and read credentials. */
declare function pruneOAuth(db: TeamsD1Database): Promise<void>;

declare const CONTENT_PUBLISHED_EVENT = "content-published";
interface PublishResource {
    projectId: string;
    resource: string;
}
interface PublishPrincipal {
    actorId: string;
    email: string;
    clientId: string;
}
/**
 * Authorize one publish-endpoint request by its bearer token alone (cookies are never read): planning needs `read` or
 * `publish`, applying needs `publish`, and the token's member must still be an admin or member of the project, which
 * `resolveBearer` rechecks on every call. Answers the principal, or the 401/403 refusal to send as is. Read credentials
 * for build machines are never accepted here.
 */
declare function authorizePublish(request: Request, env: HostedTeamsEnv, { projectId, resource }: PublishResource, action: "plan" | "apply"): Promise<PublishPrincipal | Response>;
/**
 * Record a published digest once in `team_audit` (event `content-published`, actor = the member, subject = the plan
 * digest) and answer who is recorded as its publisher. A repeat for the same digest (a retry after an unknown outcome)
 * writes nothing and answers the original publisher. The row is written even if the member left after the apply
 * was authorized: the publish happened.
 */
declare function recordContentPublished(env: Pick<HostedTeamsEnv, "DB">, projectId: string, actorId: string, digest: string): Promise<{
    publishedBy: string;
}>;

export { CONTENT_PUBLISHED_EVENT, OAUTH_ACCESS_LIFETIME_SECONDS, OAUTH_AUTHORIZE_PATH, OAUTH_CODE_LIFETIME_SECONDS, OAUTH_CONNECTION_LIFETIME_SECONDS, OAUTH_REPLAY_GRACE_SECONDS, OAUTH_RESOURCE_METADATA_PATH, OAUTH_REVOKE_PATH, OAUTH_SCOPE_DESCRIPTIONS, OAUTH_SERVER_METADATA_PATH, OAUTH_TOKEN_PATH, READ_CREDENTIAL_PREFIX, authorizePublish, bearerChallenge, createOAuthServer, escapeHtml, issueReadCredential, listConnections, listReadCredentials, oauthAuthorizationServerMetadata, oauthProtectedResourceMetadata, pruneOAuth, recordContentPublished, renderConnectionsPage, renderConsentPage, renderErrorPage, resolveBearer, revokeConnection, revokeReadCredential, withBearer };
export type { BearerPrincipal, BearerRequirement, BearerResolution, OAuthConnectionsView, OAuthConsentView, OAuthErrorView, OAuthResource, OAuthServer, OAuthServerOptions, PublishPrincipal, PublishResource, TeamsConnection, TeamsReadCredential };
