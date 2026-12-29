import { C as isTeamRole, S as grantableScopes, T as roleSatisfies, _ as revokeMember, a as cancelInvitation, b as ROLE_CAPABILITIES, c as invite, d as listProjects, f as projectRole, g as resendInvitation, h as refusalStatus, i as canCreateProject, l as listInvitations, m as readInstallation, n as parseClientRegistry, o as changeRole, p as readAudit, r as validClientRegistry, s as createProject, t as clientFor, u as listMembers, v as updateProfile, w as roleCan, x as TEAM_ROLES, y as APP_SCOPES } from "./chunks/registry-DaBvviP1.mjs";
import { a as TEAMS_MIGRATIONS, c as TeamsMigrationError, d as readTeamsCredentialMigrationStatus, f as readTeamsMigrationStatus, i as TEAMS_LEDGER_TABLE, l as applyTeamsCredentialMigrations, m as teamsMigrationStatements, n as teamsReady, o as TEAMS_TABLES, p as teamsMigrationChecksum, r as TEAMS_CREDENTIAL_MIGRATIONS, s as TEAMS_TRIGGERS, t as readinessResponse, u as applyTeamsMigrations } from "./chunks/readiness-SXUB02yo.mjs";
import { A as validAuthOrigin, C as PRIVATE_HEADERS, D as safeReturnPath, E as normalizeName, O as sameOrigin, S as deliverCode, T as normalizeEmail, _ as resolveIdentity, a as issueLoginCode, b as MAIL_CODE_URL, c as redeemCode, d as SESSION_LIFETIME_SECONDS, f as clearedSessionCookie, h as pruneExpired, j as validProjectId, k as seeOther, n as CODE_RESEND_INTERVAL_SECONDS, r as TeamsConfigurationError, s as normalizeCode, t as CODE_LIFETIME_SECONDS, v as sessionCookieName, w as emptyResponse, x as MAIL_HANDOFF_HEADER, y as signOut } from "./chunks/codes-Boee-MQe.mjs";
import { a as googleCallback, c as googleStart, d as verifyGoogleIdToken, i as GOOGLE_TOKEN_ENDPOINT, l as googleStatus, n as GOOGLE_CALLBACK_PATH, o as googleConnectionProof, r as GOOGLE_JWKS_ENDPOINT, s as googleEnabled, t as GOOGLE_AUTHORIZATION_ENDPOINT } from "./chunks/google-Bj2B3z8A.mjs";
// src/hosted-teams/types.ts
var PROJECT_CREATION_POLICIES = Object.freeze([
	"bootstrap-only",
	"founders",
	"any-verified-user"
]);
// src/hosted-teams/guard.ts
/**
* Run `handler` only for an active member of `projectId` holding at least `minRole`, rechecked on every request.
* - wrong origin, or an unsafe method without a matching Origin header: 403
* - no valid session: 401
* - not a member, revoked, or an unknown project: 404 (no hint that the project exists)
* - a member below `minRole`: 403
* All refusals are bodyless, private and no-store.
*/
async function withProjectMember(request, env, projectId, minRole, handler) {
	if (!sameOrigin(request, env)) return emptyResponse(403);
	const identity = await resolveIdentity(request, env);
	if (!identity) return emptyResponse(401);
	const role = validProjectId(projectId) ? await projectRole(env.DB, identity.userId, projectId) : null;
	if (role === null || role === "revoked") return emptyResponse(404);
	if (!roleSatisfies(role, minRole)) return emptyResponse(403);
	return handler({
		...identity,
		projectId,
		role
	});
}
/**
* An `authorize` callback for `createHostedContentService` bound to one project: every service call rechecks that the
* actor id is still an active member with at least `minRole`. `refuse` builds the error the host's service expects,
* typically `message => new HostedContentError("forbidden", message)` from `zudo-composer/hosted-content`.
*/
function projectMemberAuthorizer(env, projectId, options = {}) {
	const minRole = options.minRole ?? "member";
	const refuse = options.refuse ?? ((message) => Object.assign(new Error(message), { code: "forbidden" }));
	return async (actor) => {
		const role = typeof actor?.id === "string" ? await projectRole(env.DB, actor.id, projectId) : null;
		if (role === null || !roleSatisfies(role, minRole)) throw refuse("The actor is not an active member of this project.");
	};
}
export { APP_SCOPES, CODE_LIFETIME_SECONDS, CODE_RESEND_INTERVAL_SECONDS, GOOGLE_AUTHORIZATION_ENDPOINT, GOOGLE_CALLBACK_PATH, GOOGLE_JWKS_ENDPOINT, GOOGLE_TOKEN_ENDPOINT, MAIL_CODE_URL, MAIL_HANDOFF_HEADER, PRIVATE_HEADERS, PROJECT_CREATION_POLICIES, ROLE_CAPABILITIES, SESSION_LIFETIME_SECONDS, TEAMS_CREDENTIAL_MIGRATIONS, TEAMS_LEDGER_TABLE, TEAMS_MIGRATIONS, TEAMS_TABLES, TEAMS_TRIGGERS, TEAM_ROLES, TeamsConfigurationError, TeamsMigrationError, applyTeamsCredentialMigrations, applyTeamsMigrations, canCreateProject, cancelInvitation, changeRole, clearedSessionCookie, clientFor, createProject, deliverCode, emptyResponse, googleCallback, googleConnectionProof, googleEnabled, googleStart, googleStatus, grantableScopes, invite, isTeamRole, issueLoginCode, listInvitations, listMembers, listProjects, normalizeCode, normalizeEmail, normalizeName, parseClientRegistry, projectMemberAuthorizer, projectRole, pruneExpired, readAudit, readInstallation, readTeamsCredentialMigrationStatus, readTeamsMigrationStatus, readinessResponse, redeemCode, refusalStatus, resendInvitation, resolveIdentity, revokeMember, roleCan, roleSatisfies, safeReturnPath, sameOrigin, seeOther, sessionCookieName, signOut, teamsMigrationChecksum, teamsMigrationStatements, teamsReady, updateProfile, validAuthOrigin, validClientRegistry, validProjectId, verifyGoogleIdToken, withProjectMember };
