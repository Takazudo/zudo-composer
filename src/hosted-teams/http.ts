import type { HostedTeamsEnv } from "./types";

/** Headers for every protected or redirect response. */
export const PRIVATE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  // "no-transform": Cloudflare adds its analytics script to the pages of a zone, and a page's own policy blocks it.
  "Cache-Control": "private, no-store, no-transform",
  // Not "no-referrer": under it the Fetch spec serializes the Origin of every form POST as "null", so sameOrigin would
  // refuse genuine same-origin forms. "same-origin" still sends nothing to other sites.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
});

export function emptyResponse(status: number, extra?: Record<string, string>): Response {
  return new Response(null, { status, headers: { ...PRIVATE_HEADERS, ...extra } });
}
/** 303 See Other with any number of Set-Cookie values. `location` must already be validated. */
export function seeOther(location: string, cookies: readonly string[] = []): Response {
  const response = new Response(null, { status: 303, headers: { ...PRIVATE_HEADERS, Location: location } });
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** AUTH_ORIGIN is an exact origin: https, or plain http only on a loopback host for local runs. */
export function validAuthOrigin(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === value && (url.protocol === "https:" || url.protocol === "http:" && LOOPBACK.has(url.hostname));
}
/**
 * The request is addressed to AUTH_ORIGIN, and an unsafe method carries an Origin header equal to it.
 * Same-origin form posts send Origin; a cross-site form or a request without Origin is refused.
 */
export function sameOrigin(request: Request, env: Pick<HostedTeamsEnv, "AUTH_ORIGIN">): boolean {
  if (!validAuthOrigin(env.AUTH_ORIGIN)) return false;
  const url = new URL(request.url);
  if (url.origin !== env.AUTH_ORIGIN) return false;
  return request.method === "GET" || request.method === "HEAD" || request.headers.get("Origin") === env.AUTH_ORIGIN;
}
/** A same-origin absolute path for a post-write redirect; anything else becomes `fallback`. Never an open redirect. */
export function safeReturnPath(value: unknown, origin: string, fallback = "/"): string {
  if (typeof value !== "string" || value.length > 512 || !/^\/(?![/\\])[^\s\\]*$/.test(value)) return fallback;
  try {
    const target = new URL(value, origin);
    // Dot segments are resolved by URL, so "/.//evil.com" would otherwise come back as the network path "//evil.com".
    if (target.origin !== origin || /^\/[/\\]/.test(target.pathname)) return fallback;
    return target.pathname + target.search + target.hash;
  } catch {
    return fallback;
  }
}

/** Case-insensitive address, compared exactly otherwise: no dot or plus stripping. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
export function validProjectId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(value);
}
/** Display names: 1–80 characters after trimming, no control characters. */
export function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  // eslint-disable-next-line no-control-regex
  return name.length >= 1 && name.length <= 80 && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}
export function validSecret(value: unknown): value is string {
  return typeof value === "string" && value.trim().length >= 32;
}
