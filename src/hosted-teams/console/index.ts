// Teams console entry: server-rendered account and team pages over `zudo-composer/hosted-teams`. Portable (Worker or
// Node), DOM-free and dependency-free; the stylesheet ships separately as `zudo-composer/hosted-teams/console.css`.
export {
  CONSOLE_CSP, CONSOLE_CSP_GOOGLE, TeamsConsoleConfigurationError, consoleStylesheetResponse, createTeamsConsole,
  type ConsoleHostPage, type TeamsConsole, type TeamsConsoleContext, type TeamsConsoleOptions,
} from "./console";
export {
  connectedAppsTable, errorSummary, field, formatTime, notice, roleLabel, teamViews,
  type AuditViewProps, type ConfirmRevokeViewProps, type ConnectionsViewProps, type ConsentViewProps, type OAuthMessageViewProps, type ConsoleAuditEntry, type ConsoleError, type ConsoleInvitationRow, type ConsoleMemberRow,
  type ConsoleLink, type ConsoleNav, type ConsoleProjectRef, type ConsoleProjectRow, type ConsoleViewContext, type DashboardViewProps, type DocumentViewProps,
  type MembersViewProps, type RefusalViewProps, type SettingsViewProps, type SignInViewProps, type TeamViews, type TeamsConnectedApp,
} from "./views";
export { consoleLabels, teamsConsoleLabels, teamsConsoleLabelsJa, type TeamsConsoleLabels, type TeamsConsoleLocale } from "./labels";
export { SafeHtml, escapeHtml, html, type HtmlValue } from "./html";
export { consoleIcon, type ConsoleIconName } from "./icons";
