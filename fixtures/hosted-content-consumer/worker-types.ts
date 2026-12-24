import type { HostedServiceOptions, HostedTransport, HostedState, HostedSnapshot } from "zudo-composer/hosted-content";
import type { HostedConformanceFactory } from "zudo-composer/hosted-content/testing";
export type WorkerContract = { service: HostedServiceOptions; transport: HostedTransport; state: HostedState; snapshot: HostedSnapshot; tests: HostedConformanceFactory };
import type { D1DatabaseLike } from "zudo-composer/hosted-content/d1";
// The public D1 adapter accepts Cloudflare's real binding type without a cast.
export const acceptsCloudflareD1 = (db: D1Database): D1DatabaseLike => db;
import type { HostedTeamsEnv } from "zudo-composer/hosted-teams";
// The hosted-teams bindings accept Cloudflare's real D1 and service-binding types without a cast.
export const acceptsCloudflareTeamsEnv = (env: { DB: D1Database; MAIL: Fetcher; AUTH_ORIGIN: string; AUTH_SECRET: string; BOOTSTRAP_EMAIL?: string; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; APP_CLIENTS?: string }): HostedTeamsEnv => env;
