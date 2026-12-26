const prefix = "zudo-host-document-recovery-v1:";

interface Place { readonly workspaceId?: unknown; readonly pathname?: unknown; readonly revision?: unknown }
/** What the earlier editor kept of an edit until the server had answered, as far as it says whose edit it is. */
interface KeptEdit {
  readonly origin?: unknown;
  readonly actorId?: unknown;
  readonly identity?: Place;
  readonly request?: Place & { readonly operationId?: unknown };
}

/** The workspace a kept edit belongs to, or undefined when what is kept does not say so without contradiction. */
function workspaceOf(name: string, kept: KeptEdit | null, origin: string): string | undefined {
  const { identity, request } = kept ?? {};
  if (kept?.origin !== origin || name !== `${prefix}${kept.actorId}:${request?.operationId}`) return undefined;
  if (typeof identity?.workspaceId !== "string" || identity.workspaceId === "") return undefined;
  const agrees = (["workspaceId", "pathname", "revision"] as const).every((key) => identity[key] === request?.[key]);
  return agrees ? identity.workspaceId : undefined;
}

/** True while this browser holds a page edit that an earlier editor did not finish saving. Such an edit cannot be
 * replayed here, so it is only looked for: the journal is neither changed nor sent to the server. */
export function sourceRecoveryBlocked(getStorage: () => Storage, origin: string, workspaceId?: string): boolean {
  try {
    const storage = getStorage();
    for (let index = 0; index < storage.length; index++) {
      const name = storage.key(index);
      if (!name?.startsWith(prefix) || name.endsWith(":receipt")) continue;
      const owner = workspaceOf(name, JSON.parse(storage.getItem(name) ?? "null") as KeptEdit | null, origin);
      if (owner === undefined || !workspaceId || owner === workspaceId) return true;
    }
    return false;
  } catch {
    return true;
  }
}
