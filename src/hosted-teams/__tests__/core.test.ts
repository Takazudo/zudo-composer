// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hmacSign, hmacVerify, pkceChallenge } from "../crypto";
import { deliverCode } from "../mail";
import { PRIVATE_HEADERS, normalizeEmail, safeReturnPath, sameOrigin, validAuthOrigin, validProjectId } from "../http";
import { TEAMS_MIGRATIONS, teamsMigrationChecksum, teamsMigrationStatements } from "../migrations";
import { clientFor, parseClientRegistry, validClientRegistry, type TeamsAppClient } from "../registry";
import { APP_SCOPES, ROLE_CAPABILITIES, grantableScopes, roleCan, roleSatisfies } from "../roles";
import { sessionCookieName } from "../session";
import { verifyGoogleIdToken, GOOGLE_AUTHORIZATION_ENDPOINT } from "../google";
import { createMemoryMailSink, createRecordingOutbound, createSimulatedGoogle } from "../testing";
import { bootstrapSettings, normalizeCode, TeamsConfigurationError } from "../codes";
import { refusalStatus } from "../projects";

const origin = "https://cms.example.test";
const env = { AUTH_ORIGIN: origin };

describe("roles", () => {
  it("keeps one capability table where admin extends member and revoked has nothing", () => {
    expect(ROLE_CAPABILITIES.member.capabilities.every(capability => roleCan("admin", capability))).toBe(true);
    expect(roleCan("member", "manage-team")).toBe(false);
    expect(roleCan("admin", "read-audit")).toBe(true);
    expect(ROLE_CAPABILITIES.revoked.capabilities).toEqual([]);
    expect(roleSatisfies("admin", "member")).toBe(true);
    expect(roleSatisfies("member", "admin")).toBe(false);
    expect(roleSatisfies("revoked", "member")).toBe(false);
    expect(grantableScopes("member", ["publish", "read", "bogus"])).toEqual(["read", "publish"]);
    expect(grantableScopes("revoked", [...APP_SCOPES])).toEqual([]);
  });
});

describe("request helpers", () => {
  it("accepts only exact https origins or loopback http", () => {
    expect(validAuthOrigin(origin)).toBe(true);
    expect(validAuthOrigin(`${origin}/`)).toBe(false);
    expect(validAuthOrigin("http://cms.example.test")).toBe(false);
    expect(validAuthOrigin("http://127.0.0.1:8787")).toBe(true);
  });
  it("requires a matching Origin header on writes", () => {
    expect(sameOrigin(new Request(`${origin}/x`), env)).toBe(true);
    expect(sameOrigin(new Request(`${origin}/x`, { method: "POST" }), env)).toBe(false);
    expect(sameOrigin(new Request(`${origin}/x`, { method: "POST", headers: { Origin: "https://evil.test" } }), env)).toBe(false);
    expect(sameOrigin(new Request(`${origin}/x`, { method: "POST", headers: { Origin: origin } }), env)).toBe(true);
    expect(sameOrigin(new Request("https://other.test/x"), env)).toBe(false);
  });
  it("never produces an open redirect", () => {
    for (const hostile of ["//evil.test", "/\\evil.test", "https://evil.test", "javascript:alert(1)", "/ok\\@evil", " /x", "", "/%0d%0aSet-Cookie:x"]) {
      expect(new URL(safeReturnPath(hostile, origin), origin).origin).toBe(origin);
    }
    expect(safeReturnPath("//evil.test", origin)).toBe("/");
    for (const dotted of ["/.//evil.test", "/a/..//evil.test", "/%2e//evil.test", "/./\\evil.test"]) expect(safeReturnPath(dotted, origin)).toBe("/");
    expect(safeReturnPath("/projects/pinsel?tab=members#x", origin)).toBe("/projects/pinsel?tab=members#x");
  });
  it("compares addresses case-insensitively without dot or plus stripping", () => {
    expect(normalizeEmail(" Ada.Lovelace+cms@Example.TEST ")).toBe("ada.lovelace+cms@example.test");
    expect(normalizeEmail("ada.lovelace+cms@example.test")).not.toBe(normalizeEmail("adalovelace@example.test"));
    expect(normalizeEmail("not-an-address")).toBeNull();
    expect(normalizeCode("ABCDEF0123456789abcdef0123456789")).toBe("abcdef0123456789abcdef0123456789");
    expect(normalizeCode("abc")).toBeNull();
  });
  it("validates project ids", () => {
    expect(validProjectId("pinsel")).toBe(true);
    expect(validProjectId("-x")).toBe(false);
    expect(validProjectId("Pinsel")).toBe(false);
    expect(validProjectId("a".repeat(64))).toBe(false);
  });
  it("names the session cookie host-only on https", () => {
    expect(sessionCookieName(env)).toBe("__Host-zc-session");
    expect(sessionCookieName({ AUTH_ORIGIN: "http://127.0.0.1:8787" })).toBe("zc-session");
  });
  it("maps refusals to the documented statuses", () => {
    expect([refusalStatus("invalid"), refusalStatus("forbidden"), refusalStatus("last-admin"), refusalStatus("unconfirmed")]).toEqual([400, 403, 409, 503]);
  });
  it("requires a bootstrap project for the bootstrap-only policy", () => {
    expect(() => bootstrapSettings({})).toThrow(TeamsConfigurationError);
    expect(bootstrapSettings({ projectCreation: "founders" })).toEqual({ policy: "founders", project: null });
    expect(() => bootstrapSettings({ bootstrapProject: { id: "Bad Id", name: "x" } })).toThrow(TeamsConfigurationError);
  });
});

describe("signatures", () => {
  it("verifies HMAC signatures and refuses tampering or another secret", async () => {
    const secret = "s".repeat(32);
    const signature = await hmacSign(secret, "purpose", "token");
    expect(await hmacVerify(secret, "purpose", "token", signature)).toBe(true);
    expect(await hmacVerify(secret, "purpose", "token2", signature)).toBe(false);
    expect(await hmacVerify(secret, "other", "token", signature)).toBe(false);
    expect(await hmacVerify("t".repeat(32), "purpose", "token", signature)).toBe(false);
    expect(await hmacVerify(secret, "purpose", "token", "short")).toBe(false);
  });
});

describe("client registry", () => {
  const client: TeamsAppClient = { id: "claude", project: "pinsel", redirect: "https://claude.ai/api/mcp/auth_callback", scopes: ["read", "propose"] };
  const cli: TeamsAppClient = { id: "composer-cli", project: "pinsel", redirect: "http://127.0.0.1/callback", scopes: ["read", "publish"] };
  it("accepts exact callbacks bound to one project", () => {
    expect(validClientRegistry([client, cli])).toBe(true);
    expect(parseClientRegistry(undefined)).toEqual([]);
    expect(parseClientRegistry("not json")).toBeNull();
  });
  it.each([
    [{ ...client, scopes: [] }], [{ ...client, scopes: ["admin"] }], [{ ...client, scopes: ["read", "read"] }],
    [{ ...client, redirect: "https://claude.ai/cb?x=1" }], [{ ...client, redirect: "https://claude.ai/cb#x" }],
    [{ ...client, redirect: "http://claude.ai/cb" }], [{ ...client, redirect: "http://127.0.0.1:8080/callback" }],
    [{ ...client, project: "Bad" }], [{ ...client, extra: true }], [{ ...client, id: "a b" }],
  ])("refuses an invalid registration %#", (bad) => {
    expect(validClientRegistry([bad])).toBe(false);
  });
  it("refuses duplicate ids", () => expect(validClientRegistry([client, { ...client }])).toBe(false));
  it("matches callbacks exactly, with any loopback port", () => {
    const clients = [client, cli];
    expect(clientFor(clients, "claude", client.redirect)?.id).toBe("claude");
    expect(clientFor(clients, "claude", client.redirect + "/")).toBeUndefined();
    expect(clientFor(clients, "composer-cli", "http://127.0.0.1:53111/callback")?.id).toBe("composer-cli");
    expect(clientFor(clients, "composer-cli", "http://127.0.0.1:53111/other")).toBeUndefined();
    expect(clientFor(clients, "composer-cli", "http://localhost:53111/callback")).toBeUndefined();
    expect(clientFor(clients, "composer-cli", "http://127.0.0.1:53111/callback?x=1")).toBeUndefined();
    expect(clientFor(clients, "unknown", client.redirect)).toBeUndefined();
  });
});

describe("MAIL contract", () => {
  it("classifies handoffs without retrying", async () => {
    const sink = createMemoryMailSink();
    const target = { MAIL: sink.binding, AUTH_ORIGIN: origin };
    expect(await deliverCode(target, "a@example.test", "c1")).toBe("accepted");
    sink.respondWith("reject");
    expect(await deliverCode(target, "a@example.test", "c2")).toBe("rejected");
    sink.respondWith("unconfirmed");
    expect(await deliverCode(target, "a@example.test", "c3")).toBe("unconfirmed");
    sink.respondWith("throw");
    expect(await deliverCode(target, "a@example.test", "c4")).toBe("unconfirmed");
    expect(sink.messages).toEqual(["c1", "c2", "c3", "c4"].map(code => ({ email: "a@example.test", code, origin })));
    const odd = { MAIL: { fetch: async () => new Response(null, { status: 200, headers: { "X-Composer-Mail-Handoff": "rejected" } }) }, AUTH_ORIGIN: origin };
    expect(await deliverCode(odd, "a@example.test", "c5")).toBe("unconfirmed");
  });
});

describe("Google ID tokens", () => {
  it("verifies signature, audience, nonce and verified email", async () => {
    const google = await createSimulatedGoogle({ clientId: "client-1", clientSecret: "secret-1" });
    const outbound = createRecordingOutbound([google]);
    const authorize = (nonce: string) => `${GOOGLE_AUTHORIZATION_ENDPOINT}?client_id=client-1&response_type=code&scope=openid+email&code_challenge_method=S256&code_challenge=${"x".repeat(43)}&state=s&nonce=${nonce}&redirect_uri=${encodeURIComponent(origin + "/api/auth/callback/google")}`;
    const verifier = "v".repeat(43);
    const challenge = await pkceChallenge(verifier);
    const url = authorize("nonce-1").replace(`code_challenge=${"x".repeat(43)}`, `code_challenge=${challenge}`);
    const code = new URL(google.consent(url, { sub: "sub-1", email: "Ada@Example.test" })).searchParams.get("code")!;
    const exchange = (value: string, extra: Record<string, string> = {}) => outbound.fetch(new Request("https://oauth2.googleapis.com/token", { method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code: value, client_id: "client-1", client_secret: "secret-1", redirect_uri: origin + "/api/auth/callback/google", code_verifier: verifier, ...extra }) }));
    const response = await exchange(code);
    expect(response.status).toBe(200);
    const idToken = (await response.json() as { id_token: string }).id_token;
    expect(await verifyGoogleIdToken(idToken, { clientId: "client-1", nonce: "nonce-1", fetch: outbound.fetch })).toEqual({ sub: "sub-1", email: "ada@example.test" });
    expect(await verifyGoogleIdToken(idToken, { clientId: "client-1", nonce: "other", fetch: outbound.fetch })).toBeNull();
    expect(await verifyGoogleIdToken(idToken, { clientId: "client-2", nonce: "nonce-1", fetch: outbound.fetch })).toBeNull();
    expect(await verifyGoogleIdToken(idToken.slice(0, -4) + "AAAA", { clientId: "client-1", nonce: "nonce-1", fetch: outbound.fetch })).toBeNull();
    expect((await exchange(code)).status).toBe(400);
    const wrongVerifier = new URL(google.consent(url, { sub: "sub-1", email: "ada@example.test" })).searchParams.get("code")!;
    expect((await exchange(wrongVerifier, { code_verifier: "w".repeat(43) })).status).toBe(400);
    const unverified = new URL(google.consent(url, { sub: "sub-2", email: "b@example.test", emailVerified: false })).searchParams.get("code")!;
    const unverifiedToken = (await (await exchange(unverified)).json() as { id_token: string }).id_token;
    expect(await verifyGoogleIdToken(unverifiedToken, { clientId: "client-1", nonce: "nonce-1", fetch: outbound.fetch })).toBeNull();
    await outbound.fetch(new Request("https://elsewhere.example.test/"));
    expect(outbound.blocked).toEqual([{ method: "GET", url: "https://elsewhere.example.test/" }]);
  });
});

describe("migrations", () => {
  it("are numbered, split into statements and checksummed deterministically", async () => {
    expect(TEAMS_MIGRATIONS.map(migration => migration.id)).toEqual(["0001", "0002", "0003", "0004"]);
    for (const migration of TEAMS_MIGRATIONS) {
      expect(teamsMigrationStatements(migration.up).every(statement => statement.trim().length > 0)).toBe(true);
      expect(teamsMigrationStatements(migration.down).every(statement => /^DROP (TABLE|INDEX|TRIGGER) /.test(statement))).toBe(true);
      expect(await teamsMigrationChecksum(migration)).toMatch(/^[a-f0-9]{64}$/);
    }
  });
  it("keeps a referrer policy under which browsers send a real Origin on same-origin form posts", () => {
    expect(PRIVATE_HEADERS["Referrer-Policy"]).toBe("same-origin");
  });
});
