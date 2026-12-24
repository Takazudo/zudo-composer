/* global URLSearchParams */
// Proof-only Node helpers for the headless host: a cookie jar for a team member's browser session, email-code sign-in
// through the in-memory MAIL sink, and a scripted OAuth client (discovery, PKCE S256 consent, token exchange).
import { createHash, randomBytes } from "node:crypto";

const COOKIE = "zc-session"; // loopback http origin: the plain name, since `__Host-` needs https

/** A browser for one person: carries the session cookie and the Origin header on writes. */
export function teamBrowser(url) {
  let cookie = "";
  return {
    get cookie() { return cookie; },
    async request(path, { method = "GET", form, origin = url } = {}) {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (method !== "GET" && origin) headers.origin = origin;
      let body;
      if (form) {
        headers["content-type"] = "application/x-www-form-urlencoded";
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(form)) for (const item of [value].flat()) params.append(key, item);
        body = params.toString();
      }
      const response = await fetch(path.startsWith("http") ? path : url + path, { method, headers, body, redirect: "manual" });
      for (const value of response.headers.getSetCookie()) {
        const pair = value.split(";")[0];
        if (pair.startsWith(`${COOKIE}=`)) cookie = /Max-Age=0/.test(value) ? "" : pair;
      }
      return response;
    },
  };
}

/** Sign `email` in with an email code; for an invitation, the code the admin's invite sent. */
export async function signIn(browser, mail, email, { request = true } = {}) {
  if (request) await browser.request("/auth/code", { method: "POST", form: { email } });
  const code = mail.latestCode(email);
  const response = await browser.request("/auth/verify", { method: "POST", form: { code } });
  if (response.status !== 303 || !browser.cookie) throw new Error(`Sign-in for ${email} failed (${response.status})`);
  return browser;
}

/** An admin invites `email`; the new member accepts by the mailed code in a fresh browser. */
export async function enrollMember(url, mail, admin, email) {
  const invited = await admin.request("/team/invite", { method: "POST", form: { email } });
  if (invited.status !== 303) throw new Error(`Invitation for ${email} failed (${invited.status})`);
  return signIn(teamBrowser(url), mail, email, { request: false });
}

/**
 * Connect a registered client as the signed-in member: read the protected resource's metadata, open the authorization
 * endpoint with PKCE S256 and `state`, allow `scopes` on the consent page and exchange the code at the token endpoint.
 */
export async function connectApp(url, browser, client, { scopes, resource = "/mcp", request = client.scopes } = {}) {
  const resourceMetadata = await (await fetch(`${url}/.well-known/oauth-protected-resource${resource}`)).json();
  const server = await (await fetch(`${resourceMetadata.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json();
  const verifier = randomBytes(48).toString("base64url"), state = randomBytes(16).toString("base64url");
  const authorize = new URL(server.authorization_endpoint);
  for (const [key, value] of Object.entries({ response_type: "code", client_id: client.id, redirect_uri: client.redirect, scope: request.join(" "), resource: resourceMetadata.resource,
    state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })) authorize.searchParams.set(key, value);
  const page = await browser.request(authorize.pathname + authorize.search);
  const html = await page.text();
  if (page.status !== 200) throw new Error(`Consent page answered ${page.status}`);
  const consented = await browser.request(authorize.pathname + authorize.search, { method: "POST", form: { decision: "allow", scope: scopes } });
  const callback = new URL(consented.headers.get("location") ?? "about:blank");
  if (callback.searchParams.get("state") !== state || !callback.searchParams.get("code")) throw new Error(`Consent did not return a code (${consented.status})`);
  const answer = await fetch(server.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: client.id, redirect_uri: client.redirect, code: callback.searchParams.get("code"), code_verifier: verifier, resource: resourceMetadata.resource }) });
  const tokens = await answer.json();
  if (answer.status !== 200) throw new Error(`Token exchange answered ${answer.status} ${tokens.error}`);
  return { ...tokens, consentHtml: html, server, resourceMetadata };
}

/** POST a refresh grant; answers the status and JSON body. */
export async function refreshApp(url, client, refreshToken) {
  const answer = await fetch(`${url}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: client.id, refresh_token: refreshToken }) });
  return { status: answer.status, body: await answer.json() };
}
