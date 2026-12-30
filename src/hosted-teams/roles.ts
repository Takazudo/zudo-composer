// The one role table. Adding a role (for example a viewer) is a change here plus the CHECK constraint in the schema.
export const TEAM_ROLES = Object.freeze(["admin", "member", "revoked"] as const);
export type TeamRole = (typeof TEAM_ROLES)[number];
export type ActiveRole = Exclude<TeamRole, "revoked">;

export type TeamCapability =
  | "sign-in" | "read-content" | "prepare-changes" | "publish-changes" | "connect-apps"
  | "manage-team" | "manage-clients" | "project-settings" | "read-audit";
/** OAuth app scopes; `propose` is the remote MCP propose profile. */
export const LEGACY_SCOPES = Object.freeze(["read", "propose", "publish"] as const);
export const MCP_SCOPES = Object.freeze(["mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets", "mcp:publish", "mcp:audit"] as const);
export const APP_SCOPES = Object.freeze([...LEGACY_SCOPES, ...MCP_SCOPES] as const);
export type AppScope = (typeof APP_SCOPES)[number];

const MEMBER: readonly TeamCapability[] = ["sign-in", "read-content", "prepare-changes", "publish-changes", "connect-apps"];
/** What each role may do in its project, and the most an app connected by that role may be granted. */
export const ROLE_CAPABILITIES: Readonly<Record<TeamRole, { capabilities: readonly TeamCapability[]; scopes: readonly AppScope[] }>> = Object.freeze({
  admin: Object.freeze({ capabilities: Object.freeze([...MEMBER, "manage-team", "manage-clients", "project-settings", "read-audit"] as TeamCapability[]), scopes: APP_SCOPES }),
  member: Object.freeze({ capabilities: Object.freeze([...MEMBER]), scopes: Object.freeze(APP_SCOPES.filter(scope => scope !== "mcp:publish" && scope !== "mcp:audit")) }),
  revoked: Object.freeze({ capabilities: Object.freeze([] as TeamCapability[]), scopes: Object.freeze([] as AppScope[]) }),
});

export function isTeamRole(value: unknown): value is TeamRole {
  return typeof value === "string" && (TEAM_ROLES as readonly string[]).includes(value);
}
export function roleCan(role: TeamRole, capability: TeamCapability): boolean {
  return ROLE_CAPABILITIES[role].capabilities.includes(capability);
}
/** True when `role` has every capability of `minimum`. */
export function roleSatisfies(role: TeamRole, minimum: ActiveRole): boolean {
  return role !== "revoked" && ROLE_CAPABILITIES[minimum].capabilities.every(capability => roleCan(role, capability));
}
/** Scopes a member with `role` may grant to an app, in canonical order. */
export function grantableScopes(role: TeamRole, requested: readonly string[]): AppScope[] {
  return ROLE_CAPABILITIES[role].scopes.filter(scope => requested.includes(scope));
}
