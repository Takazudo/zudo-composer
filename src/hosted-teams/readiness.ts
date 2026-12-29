import { emptyResponse, normalizeEmail, validAuthOrigin, validSecret } from "./http";
import { readTeamsCredentialMigrationStatus, readTeamsMigrationStatus, TEAMS_TABLES, TEAMS_TRIGGERS } from "./migrations";
import { parseClientRegistry } from "./registry";
import type { HostedTeamsEnv, HostedTeamsOptions } from "./types";

/**
 * Whether the installation can serve sign-in: valid AUTH_ORIGIN, a signing secret of at least 32 characters, a MAIL
 * binding, a valid APP_CLIENTS registry, every migration applied with its shipped checksum and every table and trigger
 * present, and either a valid BOOTSTRAP_EMAIL before enrollment or an active admin afterwards (an installation without
 * projects yet, under a non-bootstrap-only policy, is administered by its founder).
 */
export async function teamsReady(env: HostedTeamsEnv, options: Pick<HostedTeamsOptions, "passwords"> = {}): Promise<boolean> {
  try {
    if (!validAuthOrigin(env.AUTH_ORIGIN) || !validSecret(env.AUTH_SECRET) || typeof env.MAIL?.fetch !== "function") return false;
    if (parseClientRegistry(env.APP_CLIENTS) === null) return false;
    const status = await readTeamsMigrationStatus(env.DB);
    if (status.pending.length || status.mismatched.length || status.unknown.length) return false;
    if (options.passwords !== undefined) {
      const adapter = options.passwords;
      if (adapter?.mailPurpose !== "password-set" || typeof adapter.hash !== "function" || typeof adapter.verify !== "function") return false;
      const extension = await readTeamsCredentialMigrationStatus(env.DB);
      if (extension.pending.length || extension.mismatched.length || extension.unknown.length) return false;
    }
    const names = [...TEAMS_TABLES, ...TEAMS_TRIGGERS];
    const present = await env.DB.prepare(`SELECT count(*) AS n FROM sqlite_schema WHERE name IN (${names.map(() => "?").join(",")})`).bind(...names).first<{ n: number }>();
    if (present?.n !== names.length) return false;
    const row = await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM team_installation WHERE singleton=1) AS enrolled,
 (EXISTS(SELECT 1 FROM team_project_members m JOIN user u ON u.id=m.user_id WHERE m.role='admin' AND u.emailVerified=1)
  OR NOT EXISTS(SELECT 1 FROM team_projects)) AS admin`).first<{ enrolled: number; admin: number }>();
    if (!row) return false;
    return row.enrolled ? !!row.admin : normalizeEmail(env.BOOTSTRAP_EMAIL) !== null;
  } catch {
    return false;
  }
}
/** Bodyless readiness response: 204 when ready, 503 otherwise. GET or HEAD only. */
export async function readinessResponse(request: Request, env: HostedTeamsEnv, options: Pick<HostedTeamsOptions, "passwords"> = {}): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return emptyResponse(405, { Allow: "GET, HEAD" });
  return emptyResponse(await teamsReady(env, options) ? 204 : 503);
}
