// APP_CLIENTS: the host's registry of OAuth app clients, each bound to one project with one exact callback and the
// most scopes it may ever receive. An invalid registry fails readiness.
import { validProjectId } from "./http";
import { APP_SCOPES, type AppScope } from "./roles";

export interface TeamsAppClient { id: string; project: string; redirect: string; scopes: AppScope[]; resource?: string }

/**
 * A callback is an exact https URL without credentials, query or fragment, or a native-app loopback URL registered
 * without a port (`http://127.0.0.1/callback`), which matches any port per RFC 8252 §7.3.
 */
function validRedirect(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.href !== value) return false;
  return url.protocol === "https:" || url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port === "";
}
export function validClientRegistry(input: unknown): input is TeamsAppClient[] {
  if (!Array.isArray(input)) return false;
  const ids = new Set<string>();
  for (const client of input as unknown[]) {
    if (!client || typeof client !== "object") return false;
    const { id, project, redirect, scopes, resource } = client as Record<string, unknown>;
    if (typeof id !== "string" || !/^[\w.-]{1,100}$/.test(id) || ids.has(id)) return false;
    if (!validProjectId(project) || typeof redirect !== "string" || !validRedirect(redirect)) return false;
    if (!Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length || !scopes.every(scope => (APP_SCOPES as readonly unknown[]).includes(scope))) return false;
    if (resource !== undefined && (typeof resource !== "string" || resource.length > 200 || resource === "/mcp" ||
      !/^\/[\w~-][\w.~-]*(?:\/[\w~-][\w.~-]*)*$/.test(resource))) return false;
    if (!scopes.every(scope => scope.startsWith("mcp:") === (resource !== undefined))) return false;
    if (Object.keys(client).some(key => !["id", "project", "redirect", "scopes", "resource"].includes(key))) return false;
    ids.add(id);
  }
  return true;
}
/** Parse APP_CLIENTS; absent means no clients. Returns null for malformed JSON or an invalid registry. */
export function parseClientRegistry(value: string | undefined): TeamsAppClient[] | null {
  if (value === undefined || value.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return validClientRegistry(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
/** The registered client whose id and callback both match exactly (loopback port aside), or undefined. */
export function clientFor(clients: readonly TeamsAppClient[], id: unknown, redirect: unknown): TeamsAppClient | undefined {
  if (typeof id !== "string" || typeof redirect !== "string" || !URL.canParse(redirect)) return undefined;
  const client = clients.find(candidate => candidate.id === id);
  if (!client) return undefined;
  if (client.redirect === redirect) return client;
  const registered = new URL(client.redirect), requested = new URL(redirect);
  if (registered.protocol !== "http:" || requested.protocol !== "http:" || requested.hostname !== "127.0.0.1" || !/^\d{1,5}$/.test(requested.port)) return undefined;
  if (requested.username || requested.password || requested.search || requested.hash) return undefined;
  return (!client.resource || redirect === requested.href) && requested.pathname === registered.pathname && requested.href === `http://127.0.0.1:${requested.port}${registered.pathname}` ? client : undefined;
}
