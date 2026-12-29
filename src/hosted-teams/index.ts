// Portable hosted-teams entry: project = team, email-code and Google sign-in, signed sessions, D1 schema and guards.
// Runs in a Worker or in Node; no DOM, UI runtime, Node built-ins or third-party dependencies.
export type {
  CodeDelivery, CodeIssuance, HostedTeamsEnv, HostedTeamsOptions, ProjectActor, ProjectCreationPolicy,
  TeamsD1Database, TeamsD1Statement, TeamsIdentity, TeamsServiceBinding, TeamsPasswordOptions, TeamsPasswordRecord,
} from "./types";
export { PROJECT_CREATION_POLICIES } from "./types";
export {
  APP_SCOPES, ROLE_CAPABILITIES, TEAM_ROLES, grantableScopes, isTeamRole, roleCan, roleSatisfies,
  type ActiveRole, type AppScope, type TeamCapability, type TeamRole,
} from "./roles";
export {
  TEAMS_CREDENTIAL_MIGRATIONS, applyTeamsCredentialMigrations, readTeamsCredentialMigrationStatus,
  TEAMS_LEDGER_TABLE, TEAMS_MIGRATIONS, TEAMS_TABLES, TEAMS_TRIGGERS, TeamsMigrationError,
  applyTeamsMigrations, readTeamsMigrationStatus, teamsMigrationChecksum, teamsMigrationStatements, type TeamsMigration,
} from "./migrations";
export { PRIVATE_HEADERS, emptyResponse, normalizeEmail, normalizeName, safeReturnPath, sameOrigin, seeOther, validAuthOrigin, validProjectId } from "./http";
export { MAIL_CODE_URL, MAIL_HANDOFF_HEADER, deliverCode } from "./mail";
export { SESSION_LIFETIME_SECONDS, clearedSessionCookie, pruneExpired, resolveIdentity, sessionCookieName, signOut } from "./session";
export { CODE_LIFETIME_SECONDS, CODE_RESEND_INTERVAL_SECONDS, TeamsConfigurationError, issueLoginCode, normalizeCode, type CodeDeliveryOptions, redeemCode, type Redemption } from "./codes";
export {
  cancelInvitation, canCreateProject, changeRole, createProject, invite, listInvitations, listMembers, listProjects,
  projectRole, readAudit, readInstallation, refusalStatus, resendInvitation, revokeMember, updateProfile,
  type TeamsAuditRow, type TeamsInstallation, type TeamsInvitation, type TeamsInvitationIssued, type TeamsMember,
  type TeamsProjectSummary, type TeamsRefusal, type TeamsResult,
} from "./projects";
export { projectMemberAuthorizer, withProjectMember } from "./guard";
export { clientFor, parseClientRegistry, validClientRegistry, type TeamsAppClient } from "./registry";
export { readinessResponse, teamsReady } from "./readiness";
export {
  GOOGLE_AUTHORIZATION_ENDPOINT, GOOGLE_CALLBACK_PATH, GOOGLE_JWKS_ENDPOINT, GOOGLE_TOKEN_ENDPOINT,
  googleCallback, googleConnectionProof, googleEnabled, googleStart, googleStatus, verifyGoogleIdToken, type GoogleFlowOptions,
} from "./google";
