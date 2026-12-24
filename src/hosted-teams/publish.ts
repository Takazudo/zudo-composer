// The hosted-teams half of the remote reviewed publish: the bearer guard for the publish endpoint and its audit row.
// The endpoint itself (`createComposerPublishEndpoint`) lives in Hosted Content; the host joins the two, so neither
// entry imports the other.
import { resolveBearer } from "./oauth";
import { validProjectId } from "./http";
import type { HostedTeamsEnv } from "./types";

export const CONTENT_PUBLISHED_EVENT = "content-published";
export interface PublishResource { projectId: string; resource: string }
export interface PublishPrincipal { actorId: string; email: string; clientId: string }

/**
 * Authorize one publish-endpoint request by its bearer token alone (cookies are never read): planning needs `read` or
 * `publish`, applying needs `publish`, and the token's member must still be an admin or member of the project, which
 * `resolveBearer` rechecks on every call. Answers the principal, or the 401/403 refusal to send as is. Read credentials
 * for build machines are never accepted here.
 */
export async function authorizePublish(request: Request, env: HostedTeamsEnv, { projectId, resource }: PublishResource, action: "plan" | "apply"): Promise<PublishPrincipal | Response> {
  const resolved = await resolveBearer(request, env, { projectId, resource, scope: action === "apply" ? "publish" : ["read", "publish"] });
  if (!resolved.ok) return resolved.response;
  if (resolved.principal.kind !== "app") return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  return { actorId: resolved.principal.userId, email: resolved.principal.email, clientId: resolved.principal.clientId };
}

/**
 * Record a published digest once in `team_audit` (event `content-published`, actor = the member, subject = the plan
 * digest) and answer who is recorded as its publisher. A repeat for the same digest (a retry after an unknown outcome)
 * writes nothing and answers the original publisher. The row is written even if the member left after the apply
 * was authorized: the publish happened.
 */
export async function recordContentPublished(env: Pick<HostedTeamsEnv, "DB">, projectId: string, actorId: string, digest: string): Promise<{ publishedBy: string }> {
  if (!validProjectId(projectId) || typeof actorId !== "string" || !/^[\w-]{1,100}$/.test(actorId) || typeof digest !== "string" || !/^[A-Za-z0-9_-]{16,200}$/.test(digest)) {
    throw new Error("recordContentPublished needs a project, a member id and a plan digest.");
  }
  const db = env.DB;
  const existing = `SELECT actor FROM team_audit WHERE project_id=?1 AND event='${CONTENT_PUBLISHED_EVENT}' AND subject=?3 ORDER BY id LIMIT 1`;
  await db.batch([db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,?3,?1,'${CONTENT_PUBLISHED_EVENT}'
 WHERE NOT EXISTS(SELECT 1 FROM team_audit WHERE project_id=?1 AND event='${CONTENT_PUBLISHED_EVENT}' AND subject=?3)`).bind(projectId, actorId, digest)]);
  const row = await db.prepare(existing).bind(projectId, actorId, digest).first<{ actor: string }>();
  if (!row) throw new Error("The publish audit row was not recorded.");
  return { publishedBy: row.actor };
}
