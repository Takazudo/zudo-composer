import { z } from "zod";

const name = z.string().min(1).max(256);
const identity = z.object({ workspaceId: name, revision: z.string().regex(/^[a-f0-9]{64}$/), pathname: name, packId: name, packVersion: name, rendererId: name, rendererVersion: name, rendererDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const request = z.object({ workspaceId: name, authority: z.string().regex(/^[a-f0-9]{64}$/).optional(), revision: z.string().regex(/^[a-f0-9]{64}$/), pathname: name, operationId: z.uuid(), target: z.object({ renderedNodeId: name, providerId: name, recordId: name, nodeId: name }).strict(), change: z.discriminatedUnion("kind", [z.object({ kind: z.literal("field"), prop: name, value: z.json() }).strict(), z.object({ kind: z.literal("reorder"), direction: z.enum(["up", "down"]) }).strict(), z.object({ kind: z.literal("reorder-placement"), direction: z.enum(["up", "down"]) }).strict(), z.object({ kind: z.literal("remove") }).strict(), z.object({ kind: z.literal("insert"), slotId: name, componentId: name, nodeId: z.uuid() }).strict()]) }).strict();
const envelope = z.object({ version: z.literal(1), origin: z.string().url(), actorId: z.uuid(), sessionId: z.uuid(), identity, request }).strict();
const prefix = "zudo-host-document-recovery-v1:";

/** True while this browser holds a page edit that an earlier editor did not finish saving. Such an edit cannot be
 * replayed here, so it is only looked for: the journal is neither changed nor sent to the server. */
export function sourceRecoveryBlocked(getStorage: () => Storage, origin: string, workspaceId?: string): boolean {
  try {
    const storage = getStorage();
    for (let index = 0; index < storage.length; index++) {
      const name = storage.key(index);
      if (!name?.startsWith(prefix) || name.endsWith(":receipt")) continue;
      const value = envelope.parse(JSON.parse(storage.getItem(name) ?? "null"));
      if (value.origin !== origin || name !== `${prefix}${value.actorId}:${value.request.operationId}` ||
          value.identity.workspaceId !== value.request.workspaceId ||
          value.identity.pathname !== value.request.pathname || value.identity.revision !== value.request.revision ||
          !workspaceId || value.identity.workspaceId === workspaceId) return true;
    }
    return false;
  } catch {
    return true;
  }
}
