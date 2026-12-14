import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { readSession } from "../read.mjs";

// In-process Web API simulation. No listener, DNS, application credentials or production route.
const issuer = "https://issuer.example.test";
const resource = "https://studio.example.test/api/mcp";
const metadata = "https://studio.example.test/.well-known/oauth-protected-resource/api/mcp";
const client = "test-editor";
const redirect = "http://127.0.0.1:4000/callback";
const nonce = () => randomBytes(32).toString("base64url");
const challenge = verifier => createHash("sha256").update(verifier).digest("base64url");
const json = (value, status = 200, headers = {}) => globalThis.Response.json(value, { status, headers });
const request = (url, body, bearer) => new globalThis.Request(url, {
  method: body ? "POST" : "GET", headers: bearer ? { Authorization: "Bearer " + bearer } : {},
  body: body ? JSON.stringify(body) : undefined,
});

function simulation() {
  const codes = new Map();
  const tokens = new Map();
  const membership = { active: true, principal: "editor", grantId: "grant1", permissionRevision: "p1",
    workspaceId: "studio", environment: "dev", client, issuer, resource };
  let now = 10000;
  async function exchange(req) {
    const args = await req.json();
    if (args.client !== client || args.redirect !== redirect || args.resource !== resource) return json({}, 400);
    if (req.url === issuer + "/authorize") {
      if (args.method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(args.challenge) ||
          !["composer:read", "composer:read composer:draft"].includes(args.scope)) return json({}, 400);
      const code = nonce();
      codes.set(code, { ...membership, scope: args.scope, challenge: args.challenge, expires: now + 60000 });
      return json({ code, issuer, redirect });
    }
    if (req.url !== issuer + "/token") return json({}, 404);
    const record = codes.get(args.code);
    codes.delete(args.code);
    if (!record || record.expires <= now || record.challenge !== challenge(args.verifier)) return json({}, 400);
    const token = nonce();
    tokens.set(token, { ...record, expires: now + 300000 });
    return json({ token });
  }
  async function serve(req) {
    if (req.url === metadata) return json({ resource, authorization_servers: [issuer], scopes_supported: ["composer:read", "composer:draft"] });
    if (req.url !== resource || req.method !== "POST") return json({}, 404);
    const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.get("Authorization") ?? "")?.[1];
    const grant = tokens.get(token);
    const valid = () => grant && grant.expires > now && membership.active && grant.resource === resource &&
      grant.issuer === issuer && grant.client === client && Object.keys(membership).every(key => grant[key] === membership[key]);
    if (!valid()) return json({}, 401, { "WWW-Authenticate": 'Bearer resource_metadata="' + metadata + '"' });
    const { name, args } = await req.json();
    if (name.startsWith("composer_draft_") || name === "composer_receipt_get")
      return json({}, grant.scope.includes("composer:draft") ? 501 : 403);
    const session = await readSession({
      authorize: () => valid() ? { ...grant, profile: "read", expiresAt: null } : null,
      read: () => ({ ...membership, site: "Studio", revision: "r1", pages: [], entries: [], assets: [], models: [] }),
    });
    return json(await session.call(name, args));
  }
  return { membership, exchange, serve, advance: ms => { now += ms; } };
}

const binding = { client, redirect, resource };
const verifier = nonce();
const auth = { ...binding, scope: "composer:read", method: "S256", challenge: challenge(verifier) };
const guide = { name: "composer_guide", args: {} };
it("discovers the simulated resource and exchanges only a single bound code", async () => {
  const { exchange, serve } = simulation();
  const response = await serve(request(resource, guide));
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain(metadata);
  expect(await (await serve(request(metadata))).json()).toMatchObject({ resource, authorization_servers: [issuer] });
  for (const bad of [{ method: "plain" }, { redirect: redirect + "/" }, { resource: issuer }, { scope: "composer:draft" }])
    expect((await exchange(request(issuer + "/authorize", { ...auth, ...bad }))).status).toBe(400);
  const { code } = await (await exchange(request(issuer + "/authorize", auth))).json();
  expect((await exchange(request(issuer + "/token", { ...binding, code, verifier: nonce() }))).status).toBe(400);
  expect((await exchange(request(issuer + "/token", { ...binding, code, verifier }))).status).toBe(400);
});

it.each(["principal", "client", "workspaceId", "issuer", "resource", "grantId", "environment", "permissionRevision", "active", "expiry"])(
  "refuses use and replay after a change to %s", async key => {
    const { exchange, serve, membership, advance } = simulation();
    const { code } = await (await exchange(request(issuer + "/authorize", auth))).json();
    const body = { ...binding, code, verifier };
    const { token } = await (await exchange(request(issuer + "/token", body))).json();
    expect((await exchange(request(issuer + "/token", body))).status).toBe(400);
    expect(await (await serve(request(resource, guide, token))).json()).toMatchObject({ ok: true, data: { workspaceId: "studio" } });
    expect((await serve(request(resource, { name: "composer_draft_open", args: {} }, token))).status).toBe(403);
    if (key === "expiry") advance(300000);
    else membership[key] = key === "active" ? false : "other";
    expect((await serve(request(resource, guide, token))).status).toBe(401);
  });
