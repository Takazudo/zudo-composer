import { access, fingerprint, type AuthoringGrant, type AuthoringOptions } from "./mcp-access";
import { capture } from "./mcp-workspace";
import type { ReviewPlan } from "./mcp-ledger";
import { publicationCurrent } from "./mcp-publish";
import { contentOutcome, planDigest } from "./mcp-changes";

// Structural port keeps the authoring graph independent of the sign-in implementation.
// The Teams console resolves the human and owns session-bound form authentication.
interface Reviewer { userId: string; projectId: string; role: "member" | "admin" }
interface ReviewSession {
  actor: Reviewer;
  sign(binding: string): Promise<string>;
  decision(binding: string): Promise<"approve" | "reject" | null>;
}
interface ReviewEnvironment { AUTH_ORIGIN: string }
export interface AuthoringReviewOptions<Env extends ReviewEnvironment = ReviewEnvironment> extends Omit<AuthoringOptions, "authorize"> {
  console: {
    withReview(request: Request, env: Env, projectId: string, minimum: "member" | "admin",
      action: (session: ReviewSession) => Promise<Response>): Promise<Response>;
    reviewPage(request: Request, env: Env, view: {
      projectId: string; href: string; kind: "content" | "publish"; state: string; digest: string;
      client: string; environment: string; destination: string; counts: Record<string, number>;
      offset: number; total: number; rows: unknown[]; csrf: string | null;
    }): Promise<Response>;
  };
  /** Resolve the originating registration, grant, policy and active actor, independently of the reviewer session. */
  current(plan: Readonly<ReviewPlan>): Promise<AuthoringGrant | null>;
  /** Check that this human may inspect every proposed change and approve this destination. */
  permits(actor: Reviewer, plan: Readonly<ReviewPlan>): Promise<boolean>;
}
const headers = { "cache-control": "private, no-store, no-transform", "referrer-policy": "same-origin", "x-content-type-options": "nosniff" };
const emptyResponse = (status: number) => new Response(null, { status, headers });
export function createHostedAuthoringReviewHandler<Env extends ReviewEnvironment>(options: AuthoringReviewOptions<Env>) {
  const prefix = "/projects/" + encodeURIComponent(options.target.projectId) + "/mcp/reviews/";
  return async (request: Request, env: Env): Promise<Response | null> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix)) return null;
    const id = url.pathname.slice(prefix.length);
    if (!/^[0-9a-f-]{36}$/.test(id) || env.AUTH_ORIGIN !== options.target.issuer) return emptyResponse(404);
    if (request.method !== "GET" && request.method !== "POST") return emptyResponse(405);
    if (request.headers.has("authorization")) return emptyResponse(403);
    try {
      return await options.console.withReview(request, env, options.target.projectId, "member", async ({ actor, sign }) => {
        const ledger = options.ledger;
        if (!ledger) return emptyResponse(503);
        const row = await ledger.read(id);
        const plan = row?.value as ReviewPlan | undefined;
        if (!row || plan?.id !== id || await fingerprint(plan.target) !== await fingerprint(options.target) || plan.digest !== await planDigest(plan)) return emptyResponse(404);
        const denied = () => request.method === "GET" ? options.console.reviewPage(request, env, {
          projectId: options.target.projectId, href: url.pathname, state: "denied", kind: "content", digest: "", client: "", environment: "",
          destination: "", counts: {}, offset: 0, total: 0, rows: [], csrf: null,
        }) : emptyResponse(403);
        if ((plan.kind === "publish" && actor.role !== "admin") || !await options.permits(actor, structuredClone(plan))) return denied();
        const host = { ...options, authorize: () => options.current(structuredClone(plan)) };
        const auth = await access(host).catch(() => null);
        if (!auth || auth.binding !== plan.binding) return denied();
        const freshPlan = async () => {
          const snapshot = await capture(host, auth);
          if (snapshot.source !== plan.source) return false;
          return plan.kind !== "publish" || publicationCurrent({ auth, options: host, read: async () => snapshot,
            recheck: async () => { await access(host); } }, plan).catch(() => false);
        };
        let state: string = plan.state;
        if (state === "pending" || state === "approved") {
          if (plan.expires <= Date.now()) state = "expired";
          else if (!await freshPlan()) state = "stale";
        }
        const binding = JSON.stringify([plan.id, plan.digest, row.version]);
        if (request.method === "POST") {
          if (state !== "pending") return emptyResponse(409);
          if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") return emptyResponse(415);
          return options.console.withReview(request, env, plan.target.projectId, plan.kind === "publish" ? "admin" : "member", async session => {
            const fresh = session.actor;
            const decision = await session.decision(binding);
            if ((decision !== "approve" && decision !== "reject") || fresh.userId !== actor.userId || !await options.permits(fresh, structuredClone(plan)) ||
              (await access(host)).binding !== plan.binding) return emptyResponse(403);
            if (!await freshPlan() || plan.expires <= Date.now() || !await ledger.write(id, row.version, { ...plan, reviewer: fresh.userId,
              state: decision === "approve" ? "approved" : "rejected" }, plan.expires)) return emptyResponse(409);
            return new Response(null, { status: 303, headers: { ...headers, location: url.pathname } });
          });
        }
        const offset = Number(url.searchParams.get("offset") ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0 || offset % 25 || (offset && offset >= plan.diff.length)) return emptyResponse(400);
        const outcome = await contentOutcome({ auth, options: host }, plan);
        state = outcome?.state ?? state;
        return options.console.reviewPage(request, env, { projectId: plan.target.projectId, href: url.pathname, kind: plan.kind,
          environment: plan.target.environment, destination: plan.destination, client: plan.clientId, state, digest: plan.digest,
          counts: plan.counts, offset, total: plan.diff.length, rows: plan.diff.slice(offset, offset + 25),
          csrf: state === "pending" ? await sign(binding) : null });
      });
    } catch { return emptyResponse(503); }
  };
}
