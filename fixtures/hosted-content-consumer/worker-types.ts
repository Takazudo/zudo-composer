import type { HostedServiceOptions, HostedTransport, HostedState, HostedSnapshot } from "zudo-composer/hosted-content";
import type { HostedConformanceFactory } from "zudo-composer/hosted-content/testing";
export type WorkerContract = { service: HostedServiceOptions; transport: HostedTransport; state: HostedState; snapshot: HostedSnapshot; tests: HostedConformanceFactory };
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
