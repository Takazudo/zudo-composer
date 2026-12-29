/* global Response, Request, URL, fetch, console, process, setTimeout, document, innerWidth, getComputedStyle */
// Only this Node entry imports test doubles. No inbox endpoint, persistent secrets or external transport.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { Miniflare } from "miniflare";
import { applyTeamsMigrations, applyTeamsCredentialMigrations, readTeamsMigrationStatus, readTeamsCredentialMigrationStatus } from "zudo-composer/hosted-teams";
import { createSimulatedGoogle, createRecordingOutbound } from "zudo-composer/hosted-teams/testing";

const command = process.argv[2];
assert.ok(["status", "migrate", "proof"].includes(command));
const proof = command === "proof";
const host = "127.0.0.1", port = 4177, origin = "http://" + host + ":" + port;
const admin = "admin@studio.test", member = "member@studio.test";
const random = () => randomBytes(32).toString("hex");
const clientId = random(), clientSecret = random();
const google = await createSimulatedGoogle({ clientId, clientSecret });
const outbound = createRecordingOutbound([google]);
const inbox = new Map();
const sender = (await import("../dist/auth/mail.mjs")).default;
const mail = { type: "fetcher", handler: request => sender.fetch(request, {
  AUTH_ORIGIN: origin, FROM: "sender@studio.test",
  OUTBOUND: { async fetch(url, init) {
    const { to, text } = JSON.parse(init.body);
    if (url !== "https://sender.internal/send" || !to.endsWith(".test")) return new Response(null, { status: 403 });
    inbox.set(to, text.split("\n")[2]);
    return new Response(null, { status: 202 });
  } },
}) };
const script = await readFile("dist/auth/worker.mjs", "utf8");
assert.doesNotMatch(script, /studio\.test|createSimulatedGoogle|createMemoryMailSink|playwright|fixture-secret/);
const directory = proof ? await mkdtemp(join(tmpdir(), "studio-proof-")) : ".local-auth";
const runtime = new Miniflare({
  host, port, resourcePersistencePath: directory,
  workers: [{
    config: {
      name: "studio", compatibilityDate: "2026-10-01",
      manifest: { mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm", contents: script } } },
      env: {
        DB: { type: "d1", id: "local-teams" }, CONTENT: { type: "d1", id: "local-content" }, MAIL: mail,
        PUBLIC: { type: "fetcher", handler: async request => {
          const path = new URL(request.url).pathname;
          const file = path === "/" ? "/index.html" : path;
          const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png" }[extname(file)];
          if (!mime) return new Response(null, { status: 404 });
          try { return new Response(await readFile("dist-site" + file), { headers: { "Content-Type": mime } }); }
          catch { return new Response(null, { status: 404 }); }
        } },
        ...Object.fromEntries(Object.entries({
          AUTH_ORIGIN: origin, AUTH_SECRET: random(), BOOTSTRAP_EMAIL: admin, PASSWORDS: "enabled",
          LOCALE: process.env.PROOF_LOCALE === "ja" ? "ja" : "en",
          GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret,
        }).map(([key, value]) => [key, { type: "text", value }])),
      },
    },
    dev: { outboundService: { type: "fetcher", handler: request => outbound.fetch(request) } },
  }],
});

let step = "start";
try {
  assert.equal((await runtime.ready).origin, origin);
  const db = await runtime.getD1Database("DB"), content = await runtime.getD1Database("CONTENT");
  const provision = () => content.prepare("INSERT OR IGNORE INTO review (project,title) VALUES (?,?)").bind("studio", "First draft").run();
  if (command !== "status") {
    step = "migrations";
    await applyTeamsMigrations(db);
    await applyTeamsCredentialMigrations(db);
    if (proof) assert.equal((await fetch(origin + "/ready")).status, 503);
    await content.exec(await readFile("hosted/content.sql", "utf8"));
    if (!proof) await provision();
  }
  step = "readiness";
  for (const read of [readTeamsMigrationStatus, readTeamsCredentialMigrationStatus]) {
    const status = await read(db);
    assert.equal(status.pending.length + status.unknown.length + status.mismatched.length, 0);
  }
  assert.equal((await fetch(origin + "/ready")).status, proof ? 503 : 204);
  if (!proof) console.log("Local Teams, credentials and content ready");
  if (proof) {
    step = "binding failures";
    const app = (await import("../dist/auth/worker.mjs")).default;
    const bindings = { AUTH_ORIGIN: origin, DB: db, CONTENT: content, AUTH_SECRET: random(), BOOTSTRAP_EMAIL: admin };
    const request = new Request(origin + "/signin");
    for (const partial of [{}, { MAIL: mail, GOOGLE_CLIENT_ID: clientId }, { MAIL: mail, GOOGLE_CLIENT_SECRET: clientSecret }]) {
      assert.equal((await app.fetch(request, { ...bindings, ...partial })).status, 503);
    }
    const legacy = await app.fetch(request, { ...bindings, MAIL: { fetch: mail.handler } });
    assert.equal(legacy.status, 200);
    assert.ok(!(await legacy.text()).includes("/signin/password"));
    const deliver = (purpose, extra = {}) => sender.fetch(new Request("https://mail.internal/code", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ origin, email: member, code: randomBytes(16).toString("hex"), purpose, ...extra }),
    }), { AUTH_ORIGIN: origin, FROM: admin, OUTBOUND: { fetch: async () => new Response(null, { status: 503 }) } });
    for (const purpose of [undefined, "google-link", "password-set"]) {
      const uncertain = await deliver(purpose);
      assert.equal(uncertain.status, 502);
      assert.ok(!uncertain.headers.has("X-Composer-Mail-Handoff"));
    }
    assert.equal((await deliver("other")).status, 400);
    assert.equal((await deliver(undefined, { origin: "https://other.test" })).status, 400);
    const { chromium } = await import("@playwright/test");
    step = "Chromium";
    const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
    try {
      const open = async () => {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        page.setDefaultTimeout(5000);
        await page.route("**/*", async route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          if (/^\/(settings|signin)\/google$/.test(url.pathname)) {
            const response = await route.fetch({ maxRedirects: 0 });
            const location = response.headers().location ?? "";
            if (!location.startsWith("https://accounts.google.com/")) return route.fulfill({ response });
            const callback = google.consent(location, { sub: "studio-member", email: member });
            return route.fulfill({ status: 303, headers: { ...response.headers(), location: callback }, body: "" });
          }
          return route.continue();
        });
        return page;
      };
      const submit = async (page, selector) => {
        await Promise.all([page.waitForEvent("domcontentloaded"), page.locator(selector).press("Enter")]);
      };
      const redeem = async (page, address) => {
        for (let count = 0; !inbox.has(address) && count < 50; count++) await new Promise(resolve => setTimeout(resolve, 50));
        const code = inbox.get(address);
        inbox.delete(address);
        assert.ok(code);
        await page.fill("#code", code);
        await submit(page, "#code");
      };
      const inspect = async page => {
        for (const colorScheme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme });
          for (const [width, height] of [[390, 844], [1440, 900]]) {
            await page.setViewportSize({ width, height });
            assert.ok(await page.evaluate(() => {
              const heading = document.querySelector("h1, h2");
              if (!heading || document.documentElement.scrollWidth > innerWidth) return false;
              const style = getComputedStyle(heading);
              return parseFloat(style.fontSize) >= 16 && heading.getBoundingClientRect().width > 0 &&
                [...document.querySelectorAll("input:not([type=hidden]),button")].every(el =>
                  el.getBoundingClientRect().right <= innerWidth + 1 && el.getBoundingClientRect().left >= -1);
            }));
          }
        }
      };
      const workspace = "/workspace/studio";
      const page = await open(), owner = await open();
      step = "guest";
      await page.goto(origin);
      await page.waitForSelector("#app > *");
      await inspect(page);
      for (const path of [workspace, "/composer", "/api/private", "/assets/private.txt", "/site-manifest.json"]) {
        assert.ok((await page.goto(origin + path)).status() >= 400);
      }
      step = "signed-out cancellation";
      await page.goto(origin + "/signin");
      await inspect(page);
      await submit(page, 'form[action="/signin/google"] button');
      assert.equal(new URL(page.url()).pathname, "/signin/link");
      await inspect(page);
      await submit(page, 'button[value="cancel"]');
      assert.equal(new URL(page.url()).pathname, "/signin");
      assert.equal((await page.goto(origin + workspace)).status(), 401);
      step = "bootstrap";
      await owner.goto(origin + "/signin");
      await owner.fill("#email", admin);
      await submit(owner, "#email");
      await redeem(owner, admin);
      step = "schema without project content";
      const action = origin + workspace + "/approve";
      const approve = () => owner.request.post(action, { headers: { Origin: origin }, maxRedirects: 0 });
      for (const response of [await owner.request.get(origin + workspace), await approve()]) {
        assert.equal(response.status(), 503);
        assert.equal(response.headers()["cache-control"], "private, no-store");
        assert.equal((await response.body()).length, 0);
      }
      assert.equal((await provision()).meta.changes, 1);
      assert.equal((await fetch(origin + "/ready")).status, 204);
      step = "invitation";
      await owner.goto(origin + "/projects/studio/members");
      await owner.fill("#invite-email", member);
      await submit(owner, "#invite-email");
      await page.goto(origin + "/signin");
      await page.fill("#code", "0".repeat(32));
      await submit(page, "#code");
      await page.waitForSelector("#error-summary-title:focus");
      await redeem(page, member);
      step = "member";
      await page.goto(origin + workspace);
      await page.getByText("First draft").waitFor();
      assert.equal((await page.request.post(action, { headers: { Origin: origin } })).status(), 403);
      await inspect(page);
      assert.equal((await owner.request.post(action, { headers: { Origin: "https://other.test" } })).status(), 403);
      await owner.goto(origin + workspace);
      await inspect(owner);
      const approved = owner.waitForResponse(response => response.url() === action);
      await submit(owner, 'form[action$="/approve"] button');
      assert.equal((await approved).status(), 303);
      assert.equal((await approve()).status(), 409);
      assert.equal((await content.prepare("SELECT approved FROM review").first()).approved, 1);
      const id = async () => {
        const users = await db.prepare("SELECT id FROM user WHERE email=?").bind(member).all();
        assert.equal(users.results.length, 1);
        return users.results[0].id;
      };
      const original = await id();
      step = "password enrollment";
      const password = random();
      await page.goto(origin + "/settings/password");
      await submit(page, 'button[value="request"]');
      await page.fill("#password", password);
      await redeem(page, member);
      assert.equal(new URL(page.url()).pathname, "/signin");
      step = "password login";
      await page.goto(origin + "/signin/password");
      await page.fill("#email", member);
      await page.fill("#password", password);
      await submit(page, "#password");
      step = "connection";
      await page.goto(origin + "/settings");
      await inspect(page);
      await page.goto(origin + "/settings/google");
      await page.locator("#google").getByText(member, { exact: false }).first().waitFor();
      await submit(page, 'form[action="/settings/google"] button');
      await page.waitForSelector("#google");
      assert.equal(await page.locator('#google a[href="/settings/google"]').count(), 0);
      const logout = async () => submit(page, 'header form[action="/signout"] button');
      await logout();
      step = "Google login";
      await page.goto(origin + "/signin");
      await submit(page, 'form[action="/signin/google"] button');
      await page.goto(origin + workspace);
      await page.getByText("First draft").waitFor();
      await logout();
      step = "email login";
      await page.goto(origin + "/signin");
      await page.fill("#email", member);
      await submit(page, "#email");
      await redeem(page, member);
      await page.goto(origin + workspace);
      await page.getByText("First draft").waitFor();
      assert.ok(await id() === original);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM user").first()).n, 2);
      assert.equal((await content.prepare("SELECT approved FROM review").first()).approved, 1);
      assert.equal((await page.request.post(action, { headers: { Origin: origin } })).status(), 403);
      assert.equal(outbound.blocked.length, 0);
      console.log("Bootstrap, invitation, scoped roles, password, Google and email re-entry passed");
    } finally { await browser.close(); }
  }
} catch {
  console.error("Local check failed at " + step);
  process.exitCode = 1;
} finally {
  await runtime.dispose();
  if (proof) await rm(directory, { recursive: true, force: true });
}
