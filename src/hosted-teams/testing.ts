// Test doubles for hosted teams: an in-memory MAIL binding, a simulated Google provider (real RS256 ID tokens from a
// generated key, PKCE checked) and an outbound recorder that blocks everything else. Never use these in production.
import { base64url, pkceChallenge, randomHex, randomToken } from "./crypto";
import { GOOGLE_AUTHORIZATION_ENDPOINT, GOOGLE_JWKS_ENDPOINT, GOOGLE_TOKEN_ENDPOINT } from "./google";
import { MAIL_CODE_URL, MAIL_HANDOFF_HEADER } from "./mail";
import type { TeamsServiceBinding } from "./types";

export interface MemoryMailMessage { email: string; code: string; origin: string; purpose?: "google-link" }
export type MemoryMailMode = "accept" | "reject" | "unconfirmed" | "throw";
export interface MemoryMailSink {
  /** Pass as the MAIL binding (or wrap `binding.fetch` as a Miniflare service binding). */
  binding: TeamsServiceBinding;
  /** Every request the binding received, in order. Holds codes: test evidence only. */
  readonly messages: MemoryMailMessage[];
  /** How the next deliveries answer: 2xx, a confirmed rejection, a 5xx without the header, or a thrown error. */
  respondWith(mode: MemoryMailMode): void;
  latestCode(email: string): string | undefined;
}
export function createMemoryMailSink(): MemoryMailSink {
  const messages: MemoryMailMessage[] = [];
  let mode: MemoryMailMode = "accept";
  return {
    messages,
    respondWith(next) { mode = next; },
    latestCode(email) { return messages.filter(message => message.email === email).at(-1)?.code; },
    binding: {
      async fetch(request) {
        if (request.method !== "POST" || request.url !== MAIL_CODE_URL || request.headers.get("Content-Type") !== "application/json") return new Response(null, { status: 400 });
        const body = await request.json() as Partial<MemoryMailMessage>;
        const { email, code, origin, purpose } = body;
        if (typeof email !== "string" || typeof code !== "string" || typeof origin !== "string"
          || (purpose !== undefined && purpose !== "google-link") || Object.keys(body).length !== (purpose ? 4 : 3)) return new Response(null, { status: 400 });
        messages.push(purpose ? { email, code, origin, purpose } : { email, code, origin });
        if (mode === "throw") throw new Error("simulated transport failure");
        if (mode === "reject") return new Response(null, { status: 502, headers: { [MAIL_HANDOFF_HEADER]: "rejected" } });
        if (mode === "unconfirmed") return new Response(null, { status: 504 });
        return new Response(null, { status: 202, headers: { [MAIL_HANDOFF_HEADER]: "accepted" } });
      },
    },
  };
}

export interface SimulatedGoogleAccount { sub: string; email: string; emailVerified?: boolean }
export interface SimulatedGoogle {
  /** True for Google's token and key endpoints. */
  handles(request: Request): boolean;
  /** Serves the token endpoint (PKCE, client secret, redirect and single use checked) and the published keys. */
  fetch(request: Request): Promise<Response>;
  /** The person chooses `account` on Google's consent screen: the callback URL Google would redirect to. */
  consent(authorizationUrl: string, account: SimulatedGoogleAccount): string;
  /** The person cancels the prompt. */
  cancel(authorizationUrl: string): string;
  /** Every request seen by `fetch`, without bodies. */
  readonly requests: { method: string; url: string }[];
}
interface PendingCode { challenge: string; nonce: string; redirect: string; account: SimulatedGoogleAccount; used: boolean }
export async function createSimulatedGoogle(options: { clientId: string; clientSecret: string }): Promise<SimulatedGoogle> {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const kid = randomHex(8);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey) as JsonWebKey;
  const codes = new Map<string, PendingCode>();
  const requests: { method: string; url: string }[] = [];
  const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  async function sign(claims: Record<string, unknown>): Promise<string> {
    const input = `${encode({ alg: "RS256", kid, typ: "JWT" })}.${encode(claims)}`;
    return `${input}.${base64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input))))}`;
  }
  function parse(authorizationUrl: string): URLSearchParams {
    const url = new URL(authorizationUrl);
    if (url.origin + url.pathname !== GOOGLE_AUTHORIZATION_ENDPOINT) throw new Error("Not a Google authorization URL");
    const params = url.searchParams;
    if (params.get("client_id") !== options.clientId || params.get("response_type") !== "code" || params.get("scope") !== "openid email"
      || params.get("code_challenge_method") !== "S256" || !params.get("code_challenge") || !params.get("state") || !params.get("nonce") || !params.get("redirect_uri")) throw new Error("Malformed authorization request");
    return params;
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  return {
    requests,
    handles(request) { return request.url.startsWith(GOOGLE_TOKEN_ENDPOINT) || request.url.startsWith(GOOGLE_JWKS_ENDPOINT); },
    consent(authorizationUrl, account) {
      const params = parse(authorizationUrl);
      const code = randomToken(24);
      codes.set(code, { challenge: params.get("code_challenge")!, nonce: params.get("nonce")!, redirect: params.get("redirect_uri")!, account, used: false });
      const callback = new URL(params.get("redirect_uri")!);
      callback.searchParams.set("state", params.get("state")!);
      callback.searchParams.set("code", code);
      return callback.href;
    },
    cancel(authorizationUrl) {
      const params = parse(authorizationUrl);
      const callback = new URL(params.get("redirect_uri")!);
      callback.searchParams.set("error", "access_denied");
      callback.searchParams.set("state", params.get("state")!);
      return callback.href;
    },
    async fetch(request) {
      requests.push({ method: request.method, url: request.url });
      if (request.url === GOOGLE_JWKS_ENDPOINT && request.method === "GET") return json(200, { keys: [{ ...jwk, kid, alg: "RS256", use: "sig" }] });
      if (request.url !== GOOGLE_TOKEN_ENDPOINT || request.method !== "POST") return json(404, { error: "not_found" });
      const form = new URLSearchParams(await request.text());
      const pending = codes.get(form.get("code") ?? "");
      if (form.get("grant_type") !== "authorization_code" || form.get("client_id") !== options.clientId || form.get("client_secret") !== options.clientSecret
        || !pending || pending.used || form.get("redirect_uri") !== pending.redirect || await pkceChallenge(form.get("code_verifier") ?? "") !== pending.challenge) return json(400, { error: "invalid_grant" });
      pending.used = true;
      const now = Math.floor(Date.now() / 1000);
      const idToken = await sign({ iss: "https://accounts.google.com", aud: options.clientId, azp: options.clientId, sub: pending.account.sub, email: pending.account.email, email_verified: pending.account.emailVerified ?? true, nonce: pending.nonce, iat: now, exp: now + 3600 });
      return json(200, { access_token: randomToken(24), token_type: "Bearer", expires_in: 3599, scope: "openid email", id_token: idToken });
    },
  };
}

export interface OutboundRoute { handles(request: Request): boolean; fetch(request: Request): Promise<Response> }
export interface RecordingOutbound {
  /** Use as the Worker's outbound fetch (for example Miniflare's `outboundService`) or as `options.fetch`. */
  fetch(request: Request): Promise<Response>;
  /** Requests no route handled; each was answered 403 without leaving the process. */
  readonly blocked: { method: string; url: string }[];
}
export function createRecordingOutbound(routes: readonly OutboundRoute[]): RecordingOutbound {
  const blocked: { method: string; url: string }[] = [];
  return {
    blocked,
    async fetch(request) {
      const route = routes.find(candidate => candidate.handles(request));
      if (route) return route.fetch(request);
      blocked.push({ method: request.method, url: request.url });
      return new Response(null, { status: 403, headers: { "X-Outbound": "blocked" } });
    },
  };
}
