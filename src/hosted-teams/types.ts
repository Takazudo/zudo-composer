// Portable types for hosted teams. Only Web-standard Request/Response and the structural D1 subset below; no
// Cloudflare SDK, Node or DOM-only APIs, so the same declarations compile for workerd and Node.

/** The subset of Cloudflare's `D1PreparedStatement` hosted teams uses. */
export interface TeamsD1Statement {
  bind(...values: unknown[]): TeamsD1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}
/** The subset of Cloudflare's `D1Database` hosted teams uses. Every write goes through `batch`, which is atomic. */
export interface TeamsD1Database {
  prepare(sql: string): TeamsD1Statement;
  batch(statements: TeamsD1Statement[]): Promise<{ results?: unknown[]; meta?: { changes?: number } }[]>;
}
/** A private service binding (Cloudflare `Fetcher`). */
export interface TeamsServiceBinding { fetch(request: Request): Promise<Response> }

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
export interface HostedTeamsEnv {
  DB: TeamsD1Database;
  MAIL: TeamsServiceBinding;
  AUTH_ORIGIN: string;
  AUTH_SECRET: string;
  BOOTSTRAP_EMAIL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APP_CLIENTS?: string;
}

export type ProjectCreationPolicy = "bootstrap-only" | "founders" | "any-verified-user";
export const PROJECT_CREATION_POLICIES: readonly ProjectCreationPolicy[] = Object.freeze(["bootstrap-only", "founders", "any-verified-user"]);

/** Host configuration that is not a binding. */
export interface HostedTeamsOptions {
  /** Omit for code/Google-only hosts. Requires the optional credential schema. */
  passwords?: TeamsPasswordOptions;
  /** A host-authenticated network bucket. Absent a trusted source, share one installation bucket. */
  trustedNetwork?: (request: Request) => string;
  /** Recorded on the installation at bootstrap. Default `bootstrap-only`. */
  projectCreation?: ProjectCreationPolicy;
  /** The fixed project created with the founder as admin at bootstrap. Required for `bootstrap-only`. */
  bootstrapProject?: { id: string; name: string };
  /** Outbound fetch for the Google token and key endpoints only. Defaults to the global `fetch`. */
  fetch?: (request: Request) => Promise<Response>;
}

/** A signed-in person, global to the installation. */
export interface TeamsIdentity { userId: string; email: string; name: string; sessionId: string }
/** A signed-in person resolved against one project. */
export interface ProjectActor extends TeamsIdentity { projectId: string; role: "admin" | "member" }

/** Outcome of handing a code to the MAIL binding. Never retried automatically. */
export type CodeDelivery = "accepted" | "rejected" | "unconfirmed";
/** `suppressed`: nothing was issued (unknown address, resend interval, or policy). Public callers must not reveal it. */
export type CodeIssuance = CodeDelivery | "suppressed" | "queued";

/** Fixed, bounded host KDF. Salt and result are lower-case hex. Verify with a constant-time primitive. */
export interface TeamsPasswordRecord {
  version: "scrypt-v1";
  N: 16384;
  r: 8;
  p: 5;
  salt: string;
  result: string;
}
export interface TeamsPasswordOptions {
  /** The private sender accepts the password-set purpose and explains the original form. */
  mailPurpose: "password-set";
  hash(password: string, parameters: Omit<TeamsPasswordRecord, "result">): Promise<string>;
  verify(password: string, record: Readonly<TeamsPasswordRecord>): Promise<boolean>;
}
