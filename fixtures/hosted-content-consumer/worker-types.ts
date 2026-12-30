import type { HostedServiceOptions, HostedState, HostedSnapshot } from "zudo-composer/hosted-content";
import type { HostedConformanceFactory } from "zudo-composer/hosted-content/testing";
export type WorkerContract = { service: HostedServiceOptions; state: HostedState; snapshot: HostedSnapshot; tests: HostedConformanceFactory };
import type { D1DatabaseLike } from "zudo-composer/hosted-content/d1";
// The public D1 adapter accepts Cloudflare's real binding type without a cast.
export const acceptsCloudflareD1 = (db: D1Database): D1DatabaseLike => db;
import type { HostedTeamsEnv } from "zudo-composer/hosted-teams";
// The hosted-teams bindings accept Cloudflare's real D1 and service-binding types without a cast.
export const acceptsCloudflareTeamsEnv = (env: { DB: D1Database; MAIL: Fetcher; AUTH_ORIGIN: string; AUTH_SECRET: string; BOOTSTRAP_EMAIL?: string; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; APP_CLIENTS?: string }): HostedTeamsEnv => env;
import type { BearerPrincipal, OAuthServer } from "zudo-composer/hosted-teams/oauth";
import { createOAuthServer, withBearer } from "zudo-composer/hosted-teams/oauth";
// The authorization server and bearer guard run on the same Cloudflare-typed bindings.
export const oauthOnCloudflare = (env: { DB: D1Database; MAIL: Fetcher; AUTH_ORIGIN: string; AUTH_SECRET: string; APP_CLIENTS?: string }, request: Request): { server: OAuthServer; guarded: Promise<Response> } => ({
  server: createOAuthServer({ resources: [{ path: "/mcp", projectId: "pinsel", scopes: ["read", "propose"] }] }),
  guarded: withBearer(request, env, { projectId: "pinsel", scope: "read", resource: "/mcp" }, (principal: BearerPrincipal) => new Response(principal.kind)),
});

import { resolveBearer } from "zudo-composer/hosted-teams/oauth";
import { createTeamsConsole } from "zudo-composer/hosted-teams/console";
import {
  createD1AuthoringLedger, createD1HostedAuthoringStore, createHostedAuthoringMcpHandler, createHostedAuthoringMcpSession,
  createHostedAuthoringReviewHandler, existingAuthoringWorkspace, type AuthoringGrant, type AuthoringOptions, type AuthoringReviewOptions,
} from "zudo-composer/hosted-authoring/server";

// A separate audience, the actual editor store, and a private ledger on a distinct D1 binding.
// Consumers inject the active project policy and the two independent reviewer checks.
export function authoringOnCloudflare(
  env: HostedTeamsEnv & { WORKSPACE: D1Database; LEDGER: D1Database },
  ports: Pick<AuthoringOptions, "policy" | "published" | "reviewerAllowed"> & Pick<AuthoringReviewOptions, "current" | "permits">,
) {
  const path = "/mcp/authoring";
  const target = { issuer: env.AUTH_ORIGIN, projectId: "sample", environment: "test", workspaceId: "workspace", resource: env.AUTH_ORIGIN + path };
  const store = createD1HostedAuthoringStore(env.WORKSPACE, { domains: ["content"] });
  const ledger = createD1AuthoringLedger(env.LEDGER);
  const common = { ...ports, target, ledger, audit: ledger, workspace: existingAuthoringWorkspace(store, target.workspaceId), reviewOrigin: env.AUTH_ORIGIN };
  async function resolve(request: Request): Promise<AuthoringGrant | Response | null> {
    const result = await resolveBearer(request, env, { resource: path, projectId: target.projectId, scope: "mcp:read" });
    if (!result.ok) return result.response;
    if (result.principal.kind !== "app") return null;
    const { kind, userId, grantId, clientId, role, scopes } = result.principal;
    return { ...target, kind, userId, grantId, clientId, role, scopes };
  }
  return {
    server: createOAuthServer({ resources: [{ path, projectId: target.projectId, authoringEnvironment: target.environment, scopes: ["mcp:read", "mcp:edit"] }] }),
    handle: createHostedAuthoringMcpHandler({ ...common, resolve, allowedOrigins: [] }),
    review: createHostedAuthoringReviewHandler({ ...common, console: createTeamsConsole() }),
    session: (authorize: AuthoringOptions["authorize"]) => createHostedAuthoringMcpSession({ ...common, authorize }),
  };
}
