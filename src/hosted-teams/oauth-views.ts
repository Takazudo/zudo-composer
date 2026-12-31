// Minimal server-rendered pages for the authorization server: consent, errors and Connected apps. No script, no inline
// style and no external resource except an optional same-origin stylesheet. Hosts replace any of them with their own
// renderer (the full console look) and keep the form contract documented on each view type.
import type { AppScope } from "./roles";

/** Shown next to each scope on the consent page and in Connected apps. */
export const OAUTH_SCOPE_DESCRIPTIONS: Readonly<Record<AppScope, string>> = Object.freeze({
  "mcp:read": "Read permitted saved and published values and history",
    "mcp:propose": "Prepare changes for a person to review",
    "mcp:edit": "Create and edit permitted drafts directly without publishing",
    "mcp:bulk": "Stage multiple edits and save them after approval",
    "mcp:lifecycle": "Trash, restore or change publication status after approval",
    "mcp:assets": "Inspect permitted versions and stage private uploads with draft access",
    "mcp:publish": "Publish all pending changes to the CMS after administrator approval",
    "mcp:audit": "Read recent content operation summaries",
  read: "Read published Content and the drafts members can see",
  propose: "Propose field changes for a person to review; nothing is saved until a member applies it",
  publish: "Publish changes a member has reviewed",
});

/**
 * The consent page. The form posts to `action` (same origin, same query) with `decision` = `allow` | `deny` and one
 * `scope` field per selected scope. No scope may be preselected.
 */
export interface OAuthConsentView {
  action: string;
  authoring?: { environment: string; returnHost: string };
  client: { id: string };
  project: { id: string; name: string };
  person: { name: string; email: string };
  /** The protected resource the app asks for, as an absolute URL. */
  resource: string;
  /** Scopes this person may grant to this request, in canonical order. */
  scopes: { scope: AppScope; description: string }[];
  /** Validation message after a refused submission. */
  message?: string;
  stylesheet?: string;
}
export interface OAuthErrorView { status: number; title: string; message: string; stylesheet?: string }
/**
 * Connected apps. Revoking posts to `action` with one field, `grant` = the connection's `grantId`.
 */
export interface OAuthConnectionsView {
  action: string;
  person: { name: string; email: string };
  connections: { grantId: string; clientId: string; projectId: string; projectName: string; scopes: AppScope[]; created: number; lastUsed: number | null; expires: number }[];
  revoked: boolean;
  stylesheet?: string;
}

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function documentOf(title: string, body: string, stylesheet?: string): string {
  const link = stylesheet ? `<link rel="stylesheet" href="${escapeHtml(stylesheet)}">` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${link}</head><body><main class="zc-oauth"><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}
const date = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

export function renderConsentPage(view: OAuthConsentView): string {
  const feedback = view.message ? `<p role="alert" id="consent-feedback">${escapeHtml(view.message)}</p>` : "";
  const boxes = view.scopes.map(({ scope, description }) => `<p><label><input type="checkbox" name="scope" value="${escapeHtml(scope)}"> <strong>${escapeHtml(scope)}</strong>: ${escapeHtml(description)}</label></p>`).join("");
  return documentOf("Connect an app", `<p>${escapeHtml(view.client.id)} asks to act as ${escapeHtml(view.person.name)} (${escapeHtml(view.person.email)}) in the project ${escapeHtml(view.project.name)} for up to 30 days. It renews its access on its own until then. You can revoke it at any time under Connected apps.</p>
<p>Resource: <code>${escapeHtml(view.resource)}</code></p>
${view.authoring ? `<p>Environment ${escapeHtml(view.authoring.environment)} · Return to ${escapeHtml(view.authoring.returnHost)}</p>` : ""}
<form method="post" action="${escapeHtml(view.action)}">${feedback}<fieldset${view.message ? ' aria-describedby="consent-feedback"' : ""}><legend>Choose what to allow</legend>${boxes}</fieldset>
<p><button type="submit" name="decision" value="allow">Allow selected</button> <button type="submit" name="decision" value="deny">Deny</button></p></form>`, view.stylesheet);
}
export function renderErrorPage(view: OAuthErrorView): string {
  return documentOf(view.title, `<p>${escapeHtml(view.message)}</p>`, view.stylesheet);
}
export function renderConnectionsPage(view: OAuthConnectionsView): string {
  const notice = view.revoked ? '<p role="status">The connection was revoked. Its tokens no longer work.</p>' : "";
  const rows = view.connections.map(connection => `<li><p><strong>${escapeHtml(connection.clientId)}</strong> in ${escapeHtml(connection.projectName)}: ${connection.scopes.map(escapeHtml).join(", ")}</p>
<p>Connected ${date(connection.created)}. Last used ${connection.lastUsed === null ? "never" : date(connection.lastUsed)}. Expires ${date(connection.expires)}.</p>
<form method="post" action="${escapeHtml(view.action)}"><input type="hidden" name="grant" value="${escapeHtml(connection.grantId)}"><button type="submit">Revoke</button></form></li>`).join("");
  return documentOf("Connected apps", `${notice}<p>Apps you connected as ${escapeHtml(view.person.email)}.</p>${rows ? `<ul>${rows}</ul>` : "<p>No connected apps.</p>"}`, view.stylesheet);
}
