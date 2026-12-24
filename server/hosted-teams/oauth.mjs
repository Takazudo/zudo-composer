import { C as revokeReadCredential, D as renderConnectionsPage, E as escapeHtml, O as renderConsentPage, S as revokeConnection, T as OAUTH_SCOPE_DESCRIPTIONS, _ as oauthAuthorizationServerMetadata, a as OAUTH_REPLAY_GRACE_SECONDS, c as OAUTH_SERVER_METADATA_PATH, f as bearerChallenge, g as listReadCredentials, h as listConnections, i as OAUTH_CONNECTION_LIFETIME_SECONDS, k as renderErrorPage, l as OAUTH_TOKEN_PATH, m as issueReadCredential, n as OAUTH_AUTHORIZE_PATH, o as OAUTH_RESOURCE_METADATA_PATH, p as createOAuthServer, r as OAUTH_CODE_LIFETIME_SECONDS, s as OAUTH_REVOKE_PATH, t as OAUTH_ACCESS_LIFETIME_SECONDS, u as READ_CREDENTIAL_PREFIX, v as oauthProtectedResourceMetadata, w as withBearer, x as resolveBearer, y as pruneOAuth } from "./chunks/oauth-BZXETywZ.mjs";
import { E as validProjectId } from "./chunks/codes-B4SNil7B.mjs";
// src/hosted-teams/publish.ts
var CONTENT_PUBLISHED_EVENT = "content-published";
/**
* Authorize one publish-endpoint request by its bearer token alone (cookies are never read): planning needs `read` or
* `publish`, applying needs `publish`, and the token's member must still be an admin or member of the project, which
* `resolveBearer` rechecks on every call. Answers the principal, or the 401/403 refusal to send as is. Read credentials
* for build machines are never accepted here.
*/
async function authorizePublish(request, env, { projectId, resource }, action) {
	const resolved = await resolveBearer(request, env, {
		projectId,
		resource,
		scope: action === "apply" ? "publish" : ["read", "publish"]
	});
	if (!resolved.ok) return resolved.response;
	if (resolved.principal.kind !== "app") return new Response(JSON.stringify({ error: "invalid_token" }), {
		status: 401,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store"
		}
	});
	return {
		actorId: resolved.principal.userId,
		email: resolved.principal.email,
		clientId: resolved.principal.clientId
	};
}
/**
* Record a published digest once in `team_audit` (event `content-published`, actor = the member, subject = the plan
* digest) and answer who is recorded as its publisher. A repeat for the same digest (a retry after an unknown outcome)
* writes nothing and answers the original publisher. The row is written even if the member left after the apply
* was authorized: the publish happened.
*/
async function recordContentPublished(env, projectId, actorId, digest) {
	if (!validProjectId(projectId) || typeof actorId !== "string" || !/^[\w-]{1,100}$/.test(actorId) || typeof digest !== "string" || !/^[A-Za-z0-9_-]{16,200}$/.test(digest)) throw new Error("recordContentPublished needs a project, a member id and a plan digest.");
	const db = env.DB;
	const existing = `SELECT actor FROM team_audit WHERE project_id=?1 AND event='${CONTENT_PUBLISHED_EVENT}' AND subject=?3 ORDER BY id LIMIT 1`;
	await db.batch([db.prepare(`INSERT INTO team_audit(actor,subject,project_id,event) SELECT ?2,?3,?1,'${CONTENT_PUBLISHED_EVENT}'
 WHERE NOT EXISTS(SELECT 1 FROM team_audit WHERE project_id=?1 AND event='${CONTENT_PUBLISHED_EVENT}' AND subject=?3)`).bind(projectId, actorId, digest)]);
	const row = await db.prepare(existing).bind(projectId, actorId, digest).first();
	if (!row) throw new Error("The publish audit row was not recorded.");
	return { publishedBy: row.actor };
}
export { CONTENT_PUBLISHED_EVENT, OAUTH_ACCESS_LIFETIME_SECONDS, OAUTH_AUTHORIZE_PATH, OAUTH_CODE_LIFETIME_SECONDS, OAUTH_CONNECTION_LIFETIME_SECONDS, OAUTH_REPLAY_GRACE_SECONDS, OAUTH_RESOURCE_METADATA_PATH, OAUTH_REVOKE_PATH, OAUTH_SCOPE_DESCRIPTIONS, OAUTH_SERVER_METADATA_PATH, OAUTH_TOKEN_PATH, READ_CREDENTIAL_PREFIX, authorizePublish, bearerChallenge, createOAuthServer, escapeHtml, issueReadCredential, listConnections, listReadCredentials, oauthAuthorizationServerMetadata, oauthProtectedResourceMetadata, pruneOAuth, recordContentPublished, renderConnectionsPage, renderConsentPage, renderErrorPage, resolveBearer, revokeConnection, revokeReadCredential, withBearer };
