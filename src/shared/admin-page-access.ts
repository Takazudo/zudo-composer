import type { AdminPageConfig } from "./admin-pages";

export interface AdminPageIdentity {
  readonly projectId: string;
  readonly actorId: string;
  readonly grants: readonly string[];
  readonly locale: string;
}

/** The host resolves a fresh session and an allowed operation for each request. */
export interface AdminPageService {
  authorize(request: Request, pageId: string, operation: string | null): Promise<(AdminPageIdentity & {
    /** Only the operation approved above, bound to this actor and project. */
    execute?(input: unknown): Promise<unknown>;
  }) | null>;
}

export interface AdminPageRequest {
  pageId: string;
  operation: string | null;
  input?: unknown;
  projectId?: string;
  actorId?: string;
}

/** The local transport and hosted membership guard run before this common authorization step. */
export async function adminPageResponse(
  pages: readonly AdminPageConfig[], service: AdminPageService | undefined, request: Request, data: unknown,
  memberId?: string,
): Promise<{ status: number; body: unknown }> {
  const denied = { status: 403, body: { error: "Access denied" } };
  if (!service || !data || typeof data !== "object") return denied;
  const { pageId, operation, input, actorId, projectId } = data as AdminPageRequest;
  const page = pages.find(item => item.id === pageId);
  if (!page || (operation !== null && (typeof operation !== "string" || !/^[a-z][a-z0-9.-]{0,63}$/.test(operation)))) return denied;
  try {
    const access = await service.authorize(request, pageId, operation);
    if (!access || !access.actorId || !access.projectId || !Array.isArray(access.grants) ||
      (memberId !== undefined && memberId !== access.actorId) || !page.permissions.every(grant => access.grants.includes(grant))) return denied;
    if (operation === null) {
      const { actorId, projectId, grants, locale } = access;
      return { status: 200, body: { actorId, projectId, grants, locale } };
    }
    // A tab left open across a sign-in or project change cannot write into the new session.
    if (access.actorId !== actorId || access.projectId !== projectId || !access.execute) return denied;
    return { status: 200, body: { value: await access.execute(input) } };
  } catch {
    return { status: 503, body: { error: "Page operation failed" } };
  }
}
