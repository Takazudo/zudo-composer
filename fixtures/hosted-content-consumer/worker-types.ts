import type { HostedServiceOptions, HostedTransport, HostedState, HostedSnapshot } from "zudo-composer/hosted-content";
import type { HostedConformanceFactory } from "zudo-composer/hosted-content/testing";
export type WorkerContract = { service: HostedServiceOptions; transport: HostedTransport; state: HostedState; snapshot: HostedSnapshot; tests: HostedConformanceFactory };
import type { D1DatabaseLike } from "zudo-composer/hosted-content/d1";
// The public D1 adapter accepts Cloudflare's real binding type without a cast.
export const acceptsCloudflareD1 = (db: D1Database): D1DatabaseLike => db;
