import { hmacSign, hmacVerify } from "../hosted-teams/crypto";
import { emptyResponse, seeOther } from "../hosted-teams/http";
import { withProjectMember } from "../hosted-teams/guard";
import { readCapped } from "../hosted-teams/oauth";
import type { HostedTeamsEnv, ProjectActor } from "../hosted-teams/types";
import type { TeamsConsole } from "../hosted-teams/console/console";
import { access, fingerprint, type AuthoringGrant, type AuthoringOptions } from "./mcp-access";
import { capture } from "./mcp-workspace";
import type { ReviewPlan } from "./mcp-ledger";
import { publicationCurrent } from "./mcp-publish";
import { planDigest } from "./mcp-changes";

export interface AuthoringReviewOptions extends Omit<AuthoringOptions, "authorize"> {
  console: Required<Pick<TeamsConsole, "reviewPage">>;
  /** Resolve the originating registration, grant, policy and active actor, independently of the reviewer session. */
  current(plan: Readonly<ReviewPlan>): Promise<AuthoringGrant | null>;
  /** Check that this human may inspect every proposed change and approve this destination. */
  permits(actor: ProjectActor, plan: Readonly<ReviewPlan>): Promise<boolean>;
}
export function createHostedAuthoringReviewHandler(options: AuthoringReviewOptions) {
  const prefix = "/projects/" + encodeURIComponent(options.target.projectId) + "/mcp/reviews/";
  return async (request: Request, env: HostedTeamsEnv): Promise<Response | null> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix)) return null;
    const id = url.pathname.slice(prefix.length);
    if (!/^[0-9a-f-]{36}$/.test(id) || env.AUTH_ORIGIN !== options.target.issuer) return emptyResponse(404);
    if (request.method !== "GET" && request.method !== "POST") return emptyResponse(405);
    if (request.headers.has("authorization")) return emptyResponse(403);
    try {
      return await withProjectMember(request, env, options.target.projectId, "member", async actor => {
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
        const binding = JSON.stringify([actor.sessionId, plan.id, plan.digest, row.version]);
        if (request.method === "POST") {
          if (state !== "pending") return emptyResponse(409);
          if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") return emptyResponse(415);
          const raw = await readCapped(request, 2048);
          if (typeof raw !== "string") return emptyResponse(400);
          const form = new URLSearchParams(raw);
          const decision = form.get("decision");
          if (form.size !== 2 || (decision !== "approve" && decision !== "reject") ||
            !await hmacVerify(env.AUTH_SECRET, "mcp-review", binding, form.get("csrf") ?? "")) return emptyResponse(403);
          return withProjectMember(request, env, plan.target.projectId, plan.kind === "publish" ? "admin" : "member", async fresh => {
            if (fresh.sessionId !== actor.sessionId || !await options.permits(fresh, structuredClone(plan)) ||
              (await access(host)).binding !== plan.binding) return emptyResponse(403);
            if (!await freshPlan() || plan.expires <= Date.now() || !await ledger.write(id, row.version, { ...plan, reviewer: fresh.userId,
              state: decision === "approve" ? "approved" : "rejected" }, plan.expires)) return emptyResponse(409);
            return seeOther(url.pathname);
          });
        }
        const offset = Number(url.searchParams.get("offset") ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0 || offset % 25 || (offset && offset >= plan.diff.length)) return emptyResponse(400);
        return options.console.reviewPage(request, env, { projectId: plan.target.projectId, href: url.pathname, kind: plan.kind,
          environment: plan.target.environment, destination: plan.destination, client: plan.clientId, state, digest: plan.digest,
          counts: plan.counts, offset, total: plan.diff.length, rows: plan.diff.slice(offset, offset + 25),
          csrf: state === "pending" ? await hmacSign(env.AUTH_SECRET, "mcp-review", binding) : null });
      });
    } catch { return emptyResponse(503); }
  };
}
