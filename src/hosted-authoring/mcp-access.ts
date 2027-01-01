import type { AuthoringAssets, OperationAudit } from "./mcp-assets";
import type { ContentEntryRecord, ContentEntryRef, ContentModelRecord } from "../content/model";
import type { RecordTransactionSnapshot } from "../shared/node-fs/record-transaction";
import type { HostedProviderRequest } from "./providers";
import type { AuthoringPublisher } from "./mcp-publish";
import type { AuthoringLedger, ReviewPlan } from "./mcp-ledger";
import type { AuthoringCommit, HostedAuthoringStore } from "./store";
import { recordDigest } from "./store";
import { canonicalSerialize } from "../hosted-content/canonical";

export const AUTHORING_SCOPES = ["mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets", "mcp:publish", "mcp:audit"] as const;
export type AuthoringScope = typeof AUTHORING_SCOPES[number];
export interface AuthoringTarget {
  issuer: string;
  resource: string;
  projectId: string;
  environment: string;
  workspaceId: string;
}
export interface AuthoringGrant extends AuthoringTarget {
  kind: "app";
  userId: string;
  clientId: string;
  grantId: string;
  role: "member" | "admin";
  /** Effective token scopes after verifying the registration, grant and live membership. */
  scopes: readonly string[];
}
export interface AuthoringAsset { providerId: string; assetId: string; versionId: string }
export interface AuthoringPolicy {
  revision: string;
  scopes: readonly AuthoringScope[];
  model(id: string): boolean;
  entry(ref: ContentEntryRef): boolean;
  field(modelId: string, fieldId: string, action: "read" | "edit" | "propose", recordId?: string): boolean;
  path(path: string): boolean;
  folder?(folderId: string): boolean;
  asset?(ref: AuthoringAsset): boolean;
}
export interface AuthoringPublication {
  release: string;
  entries: readonly ContentEntryRecord[];
  models: readonly ContentModelRecord[];
  active: boolean;
  integration: "cms-only" | "pending" | "verified-build" | "deployed" | "failed" | "unknown" | "reconciliation-needed";
  lastVerifiedAt?: string;
}
export interface AuthoringWorkspace {
  workspaceId: string;
  /** Existing storage only. Never call the editor's initialization or structure alignment here. */
  snapshot(): Promise<RecordTransactionSnapshot>;
  current(): Promise<string>;
  commit?(change: AuthoringCommit, receipt: { id: string; digest: string }, recheck: () => Promise<void>): Promise<unknown>;
  receipt?(id: string): Promise<string | null>;
}
export interface AuthoringOptions extends Pick<HostedProviderRequest, "validateContentField" | "createLimits" | "sourceProject"> {
  target: AuthoringTarget;
  ledger?: AuthoringLedger;
  publish?: AuthoringPublisher;
  assets?: AuthoringAssets;
  audit?: OperationAudit;
  reviewOrigin?: string;
  /** Recheck the human reviewer against current project membership and any owner-only policy. */
  reviewerAllowed?(userId: string, plan: Readonly<ReviewPlan>): Promise<boolean>;
  maxOperations?: number;
  maxBytes?: number;
  /** Hosts affirm placement and parent ownership against the full, validated candidate. */
  validatePlacement?(models: readonly ContentModelRecord[], entries: readonly ContentEntryRecord[], affected: readonly ContentEntryRef[]): Promise<void>;
  /** Resolve the request's app bearer afresh. Return null for expired, locked or revoked access. */
  authorize(): Promise<AuthoringGrant | null>;
  policy(grant: AuthoringGrant): Promise<AuthoringPolicy>;
  workspace: AuthoringWorkspace;
  /** Host returns activated records in workspace provider naming. */
  published(): Promise<AuthoringPublication | null>;
  routes?(perspective: "saved" | "published", source: string): Promise<readonly string[]>;
  usage?(entry: ContentEntryRef, source: string): Promise<{ complete: boolean; paths: readonly string[] }>;
  /** Sanitized diagnostic codes only. No renderer markup crosses MCP. */
  preview?(path: string, source: string): Promise<{ source: string; expiresAt: number; issues: string[] }>;
}

export function existingAuthoringWorkspace(store: HostedAuthoringStore, workspaceId: string): AuthoringWorkspace {
  return { workspaceId, async snapshot() {
    requireMcp(store.verifyExisting, "configuration_required");
    await store.verifyExisting();
    return store.snapshot("content");
  }, current: async () => (await store.head("content")).mutationToken,
  commit: store.commitReviewed?.bind(store), receipt: store.reviewedDigest?.bind(store) };
}

export class McpRefusal extends Error {}
export function requireMcp(value: unknown, code = "access_denied"): asserts value {
  if (!value) throw new McpRefusal(code);
}
export function safePath(path: string) {
  return /^\/(?!\/)[^?#\\\s<>]*$/.test(path) && !/data:|bearer|%0[ad]/i.test(path);
}
export const fingerprint = (value: unknown) => recordDigest(canonicalSerialize(value));
export async function access(options: AuthoringOptions) {
  const grant = await options.authorize();
  const target = options.target;
  requireMcp(grant?.kind === "app" && grant.userId && grant.grantId && grant.clientId &&
    (grant.role === "member" || grant.role === "admin") && grant.issuer === target.issuer &&
    grant.resource === target.resource && grant.projectId === target.projectId && grant.environment === target.environment &&
    grant.workspaceId === target.workspaceId && options.workspace.workspaceId === target.workspaceId);
  const policy = await options.policy(grant);
  requireMcp(policy.revision);
  const scopes = AUTHORING_SCOPES.filter(scope => grant.scopes.includes(scope) && policy.scopes.includes(scope) &&
    (grant.role === "admin" || (scope !== "mcp:publish" && scope !== "mcp:audit")));
  const has = (...needed: AuthoringScope[]) => needed.every(scope => scopes.includes(scope));
  requireMcp(has("mcp:read"));
  const binding = await fingerprint({ target, actor: grant.userId, client: grant.clientId, grant: grant.grantId,
    role: grant.role, policy: policy.revision, scopes });
  return { grant, policy, scopes, binding, has };
}
export type Access = Awaited<ReturnType<typeof access>>;
