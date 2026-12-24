// Request guard: resolve the signed-in person and their role in the addressed project before any private read.
import { emptyResponse, sameOrigin, validProjectId } from "./http";
import { projectRole } from "./projects";
import { roleSatisfies, type ActiveRole } from "./roles";
import { resolveIdentity } from "./session";
import type { HostedTeamsEnv, ProjectActor } from "./types";

/**
 * Run `handler` only for an active member of `projectId` holding at least `minRole`, rechecked on every request.
 * - wrong origin, or an unsafe method without a matching Origin header: 403
 * - no valid session: 401
 * - not a member, revoked, or an unknown project: 404 (no hint that the project exists)
 * - a member below `minRole`: 403
 * All refusals are bodyless, private and no-store.
 */
export async function withProjectMember(request: Request, env: HostedTeamsEnv, projectId: string, minRole: ActiveRole, handler: (actor: ProjectActor) => Response | Promise<Response>): Promise<Response> {
  if (!sameOrigin(request, env)) return emptyResponse(403);
  const identity = await resolveIdentity(request, env);
  if (!identity) return emptyResponse(401);
  const role = validProjectId(projectId) ? await projectRole(env.DB, identity.userId, projectId) : null;
  if (role === null || role === "revoked") return emptyResponse(404);
  if (!roleSatisfies(role, minRole)) return emptyResponse(403);
  return handler({ ...identity, projectId, role });
}

/**
 * An `authorize` callback for `createHostedContentService` bound to one project: every service call rechecks that the
 * actor id is still an active member with at least `minRole`. `refuse` builds the error the host's service expects,
 * typically `message => new HostedContentError("forbidden", message)` from `zudo-composer/hosted-content`.
 */
export function projectMemberAuthorizer(env: Pick<HostedTeamsEnv, "DB">, projectId: string, options: { minRole?: ActiveRole; refuse?: (message: string) => Error } = {}): (actor: { id: string }) => Promise<void> {
  const minRole = options.minRole ?? "member";
  const refuse = options.refuse ?? ((message: string) => Object.assign(new Error(message), { code: "forbidden" }));
  return async (actor) => {
    const role = typeof actor?.id === "string" ? await projectRole(env.DB, actor.id, projectId) : null;
    if (role === null || !roleSatisfies(role, minRole)) throw refuse("The actor is not an active member of this project.");
  };
}
