// Browser lane for the teams console (`pnpm test:browser:hosted-teams`): real Chromium against the reference host on
// local workerd/D1. Covers bootstrap, invitation, acceptance in a second browser context, role change, revocation,
// Google connection, an OAuth app consent (signed-out start, sign-in back to the request, a chosen subset, the redirect
// to the app's loopback callback), the grant on Settings and its disconnection, and sign-out, with zero CSP violations,
// every page under the exact CSP header, keyboard reach of every control and focus on the error summary. Each page is
// then drawn from 1280 to 320 px in both appearances: nothing may stick out sideways and axe may find nothing. The
// lane owns port 4177 and the app callback port 4178; no other browser lane may use them.
// Usage: node browser-proof.mjs [--screenshots <dir>]
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { URLSearchParams } from "node:url";
import { parseArgs } from "node:util";
import { CONSOLE_CSP, CONSOLE_CSP_GOOGLE } from "zudo-composer/hosted-teams/console";
import { passwordProof } from "./password-proof.mjs";
import { APP_CLIENT, APP_RESOURCE_PATH, startConsoleHost } from "./server.mjs";

// This lane's one machine-global port. Other lanes: 4173/4174/4175 (host, site-project, demo editors), 4176 (demos),
// 4179 (content browser), 4180 (Article CMS), 5173 (Vite).
export const PORT = 4177;
// The synthetic app's loopback callback: a plain local listener the consent redirect lands on.
export const CALLBACK_PORT = 4178;
for (const port of [PORT, CALLBACK_PORT]) if ([4173, 4174, 4175, 4176, 4179, 4180, 5173].includes(port)) throw new Error(`Hosted teams lane port ${port} collides with another browser lane.`);
const CALLBACK = `http://127.0.0.1:${CALLBACK_PORT}/callback`;
// The authorization server's page policy: its own header, with form-action widened to the callback's origin on consent.
const OAUTH_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const OAUTH_CONSENT_CSP = `${OAUTH_CSP} http://127.0.0.1:${CALLBACK_PORT}`;

const FOUNDER = "founder@teams.test";
const MEMBER = "member@teams.test";
const GOOGLE_SUBJECT = "google-subject-founder";
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

async function loadChromium() {
  try { return createRequire(import.meta.url)("playwright").chromium; }
  catch { return (await import("@playwright/test")).chromium; }
}

/** Start the app's loopback callback listener; it records every query it receives and answers a bare page. */
async function startCallback() {
  const received = [];
  const server = createServer((request, response) => {
    received.push(new URL(request.url ?? "/", CALLBACK));
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'", "Cache-Control": "no-store" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Callback</title></head><body><h1>Callback received</h1></body></html>`);
  });
  await new Promise((done, fail) => { server.once("error", fail); server.listen(CALLBACK_PORT, "127.0.0.1", done); });
  return { received, close: () => new Promise(done => server.close(done)) };
}
const base64url = bytes => Buffer.from(bytes).toString("base64url");

export async function runConsoleBrowserProof({ screenshots } = {}) {
  const callback = await startCallback();
  const host = await startConsoleHost({ port: PORT, bootstrapEmail: FOUNDER });
  const { origin, mail, google, outbound } = host;
  const checks = [];
  const check = (name, condition) => { assert.ok(condition, name); checks.push(name); };
  const violations = [], blocked = [], headerFailures = [];
  const statuses = new WeakMap();
  // Backstop for requests no route sees (redirect targets, browser-internal fetches): nothing resolves but loopback.
  const browser = await (await loadChromium()).launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });

  /** A browser context that blocks everything off the host, answers Google's consent screen, and records CSP issues. */
  async function newContext(options = {}, account = { sub: GOOGLE_SUBJECT, email: FOUNDER }) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
    await context.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", event => console.error(`CSP-VIOLATION ${event.violatedDirective} ${event.blockedURI}`));
    });
    await context.route("**/*", async route => {
      const url = route.request().url();
      // Redirects are not routed, so Google's consent screen is simulated at the form post that answers 303 to it:
      // the browser then follows a redirect straight to the callback on this origin.
      if (/^\/(?:signin|settings)\/google$/.test(new URL(url).pathname) && url.startsWith(origin + "/")) {
        const response = await route.fetch({ maxRedirects: 0 });
        const location = response.headers().location ?? "";
        if (!location.startsWith("https://accounts.google.com/")) return route.fulfill({ response });
        return route.fulfill({ status: 303, headers: { ...response.headers(), location: google.consent(location, account) }, body: "" });
      }
      if (url.startsWith(origin + "/") || url.startsWith(CALLBACK + "?")) return route.continue();
      blocked.push(new URL(url).origin);
      return route.abort("blockedbyclient");
    });
    return context;
  }
  function watch(page) {
    page.on("console", message => { if (/CSP-VIOLATION|Content Security Policy/i.test(message.text())) violations.push("CSP violation"); });
    page.on("response", response => {
      if (response.request().resourceType() !== "document" || !response.url().startsWith(origin)) return;
      if (response.request().frame() === page.mainFrame() && response.status() !== 303) statuses.set(page, response.status());
      const headers = response.headers();
      // Only a page that shows a Google button (sign-in, settings before connecting) widens form-action to Google; the
      // authorization server's pages carry its own policy, widened to the app's callback origin on consent.
      const path = new URL(response.url()).pathname;
      const allowed = path === "/oauth/authorize" ? [OAUTH_CONSENT_CSP, OAUTH_CSP] : path === "/settings/apps" ? [OAUTH_CSP]
        : /\/(?:signin|settings)(?:\/|$)/.test(path) ? [CONSOLE_CSP, CONSOLE_CSP_GOOGLE] : [CONSOLE_CSP];
      // The authorization server's 303s (to sign-in, to the app's callback) have no body to protect; they stay no-store.
      const bodyless = path === "/oauth/authorize" && response.status() === 303 && headers["content-security-policy"] === undefined;
      if (!(bodyless || allowed.includes(headers["content-security-policy"])) || !/no-store/.test(headers["cache-control"] ?? "")) headerFailures.push(`${response.status()} ${path}`);
    });
  }
  async function newPage(context) { const page = await context.newPage(); watch(page); return page; }
  /** Run an action that submits a form or follows a link, and wait until the resulting document has loaded. */
  async function nav(page, action) {
    const loaded = page.waitForEvent("load");
    await action();
    await loaded;
    return statuses.get(page);
  }
  /** The focused element as `tag#id`, once autofocus has had its rendering opportunity after load. */
  async function focused(page, expected) {
    if (expected) await page.waitForFunction(target => {
      const element = document.activeElement;
      return element && `${element.tagName.toLowerCase()}#${element.id}` === target;
    }, expected, { timeout: 2000 }).catch(() => {});
    return page.evaluate(() => {
      const element = document.activeElement;
      return element ? `${element.tagName.toLowerCase()}#${element.id}` : "";
    });
  }
  async function code(email, previous) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const latest = mail.latestCode(email);
      if (latest && latest !== previous) return latest;
      // Mail is handed off through waitUntil after the response; poll the in-memory sink briefly.
      await new Promise(done => setTimeout(done, 50));
    }
    throw new Error(`No code delivered to ${email}`);
  }
  /** Tab through the whole page and assert that every enabled control and link is reached in order of the DOM. */
  async function assertTabReachesEverything(page, label) {
    const expected = await page.evaluate(() => [...document.querySelectorAll("a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled])")].map((element, index) => {
      element.setAttribute("data-proof-tab", String(index));
      return index;
    }));
    await page.evaluate(() => { document.activeElement?.blur(); window.getSelection()?.removeAllRanges(); });
    await page.keyboard.press("Tab");
    const reached = [];
    for (let step = 0; step < expected.length + 5; step += 1) {
      const index = await page.evaluate(() => document.activeElement?.getAttribute("data-proof-tab"));
      if (index !== null && index !== undefined && !reached.includes(Number(index))) reached.push(Number(index));
      await page.keyboard.press("Tab");
    }
    // Blurring keeps the sequential focus starting point (an autofocused heading, for example), so the walk may begin
    // mid-page and wrap: accept any rotation of document order.
    const start = reached.indexOf(0);
    const rotated = start < 0 ? reached : [...reached.slice(start), ...reached.slice(0, start)];
    check(`${label}: Tab reaches all ${expected.length} controls and links in document order`, JSON.stringify(rotated) === JSON.stringify(expected));
  }

  try {
    const founderContext = await newContext();
    const founder = await newPage(founderContext);

    // ---- Bootstrap through the sign-in form, driven from the keyboard.
    await founder.goto(`${origin}/`);
    check("a signed-out visitor is sent to sign-in", new URL(founder.url()).pathname === "/signin");
    check("Google sign-in is offered when Google is configured", await founder.getByRole("button", { name: "Sign in with Google" }).isVisible());
    await assertTabReachesEverything(founder, "sign-in");
    await founder.getByLabel("Email address").fill("not-an-address");
    const invalidStatus = await nav(founder, () => founder.getByLabel("Email address").press("Enter"));
    check("an invalid address re-renders sign-in with 400 and focuses the error summary", invalidStatus === 400 && await focused(founder, "h2#error-summary-title") === "h2#error-summary-title");
    await founder.keyboard.press("Tab");
    check("the first Tab after the summary heading reaches its link to the field", await founder.evaluate(() => document.activeElement?.getAttribute("href")) === "#email");
    // Same-document fragment navigation: no load event.
    await founder.keyboard.press("Enter");
    check("following the summary link focuses the email field", await focused(founder, "input#email") === "input#email");
    check("the invalid field is marked and described", await founder.getByLabel("Email address").getAttribute("aria-invalid") === "true");
    await founder.getByLabel("Email address").fill(FOUNDER);
    await nav(founder, () => founder.getByRole("button", { name: "Send sign-in code" }).click());
    check("the code request answers the generic notice", await founder.getByText("If that address can sign in, a code is on its way.").isVisible());
    check("the code can be typed at once", await focused(founder, "input#code") === "input#code");
    const founderCode = await code(FOUNDER);
    await founder.getByRole("textbox", { name: "Code", exact: true }).fill("0".repeat(32));
    await nav(founder, () => founder.getByRole("button", { name: "Sign in with code" }).click());
    check("a wrong code focuses the summary with uniform feedback", await focused(founder, "h2#error-summary-title") === "h2#error-summary-title" && await founder.getByText("That code is invalid or expired.").first().isVisible());
    await founder.getByRole("textbox", { name: "Code", exact: true }).fill(founderCode);
    await nav(founder, () => founder.getByRole("button", { name: "Sign in with code" }).click());
    check("the bootstrap code enrolls the founder and lands on the dashboard", new URL(founder.url()).pathname === "/" && await founder.getByText("Project created. You are its admin.").isVisible());
    check("the dashboard lists Pinsel with the Admin role", await founder.getByRole("row", { name: /Pinsel/ }).getByText("Admin").isVisible());
    check("the founders policy offers project creation", await founder.getByRole("heading", { name: "Create a project" }).isVisible());
    await assertTabReachesEverything(founder, "dashboard");

    // Same verified address, separate browser, no Google connection yet.
    const googleGuest = await newPage(await newContext());
    await googleGuest.goto(`${origin}/signin`);
    await nav(googleGuest, () => googleGuest.getByRole("button", { name: "Sign in with Google" }).click());
    check("a verified Google address leads to explicit confirmation without sending a code",
      new URL(googleGuest.url()).pathname === "/signin/link" && await googleGuest.getByRole("heading", { name: "Connect Google to your existing account?" }).isVisible()
      && mail.latestCode(FOUNDER) === founderCode);
    await assertTabReachesEverything(googleGuest, "Google confirmation");
    await nav(googleGuest, () => googleGuest.getByRole("button", { name: "Cancel and return to sign-in" }).click());
    check("cancel returns to sign-in", new URL(googleGuest.url()).pathname === "/signin");
    await googleGuest.goto(`${origin}/settings`);
    check("a matching address alone cannot open Settings", new URL(googleGuest.url()).pathname === "/signin");

    // ---- Invite.
    await nav(founder, () => founder.getByRole("link", { name: "Members (Pinsel)" }).click());
    await founder.getByLabel("Email address").fill(MEMBER);
    await nav(founder, () => founder.getByRole("button", { name: "Send invitation" }).click());
    check("an invitation redirects with a notice and lists the pending invitation", await founder.getByText("Invitation sent.").isVisible() && await founder.getByRole("row", { name: new RegExp(MEMBER) }).getByText("Pending").isVisible());
    await founder.getByLabel("Email address").fill(MEMBER);
    const repeatStatus = await nav(founder, () => founder.getByRole("button", { name: "Send invitation" }).click());
    check("an immediate second invitation is refused (409) with a focused summary", repeatStatus === 409 && await focused(founder, "h2#error-summary-title") === "h2#error-summary-title" && await founder.getByText("An invitation was issued less than a minute ago.").first().isVisible());
    const inviteCode = await code(MEMBER);

    // ---- Accept in a second browser context.
    const memberContext = await newContext();
    const member = await newPage(memberContext);
    await member.goto(`${origin}/signin`);
    await member.getByRole("textbox", { name: "Code", exact: true }).fill(inviteCode);
    await nav(member, () => member.getByRole("button", { name: "Sign in with code" }).click());
    check("the invitee joins from the code form in another browser", await member.getByText("You joined the project.").isVisible() && await member.getByRole("row", { name: /Pinsel/ }).getByText("Member").isVisible());
    check("a member sees no admin links on the dashboard", await member.getByRole("link", { name: "Members (Pinsel)" }).count() === 0);
    const forbidden = await member.goto(`${origin}/projects/pinsel/members`);
    check("a member gets 403 on the members page", forbidden.status() === 403 && await member.getByRole("heading", { name: "Admins only" }).isVisible());
    check("a member gets 403 on the audit log", (await member.goto(`${origin}/projects/pinsel/audit`)).status() === 403);

    // Start from a protected route, prove the existing email account and explicitly consent.
    const linking = await newPage(await newContext({}, { sub: "google-member", email: MEMBER.toUpperCase() }));
    await linking.goto(`${origin}/settings`);
    await nav(linking, () => linking.getByRole("button", { name: "Sign in with Google" }).click());
    await nav(linking, () => linking.getByRole("button", { name: "Send sign-in code" }).click());
    const proof = await code(MEMBER, inviteCode);
    check("only the Google connection code asks MAIL for connection instructions",
      mail.messages.find(message => message.code === proof)?.purpose === "google-link"
      && mail.messages.filter(message => message.code !== proof).every(message => !("purpose" in message)));
    check("a fresh code is requested without a session", new URL(linking.url()).pathname === "/signin/link"
      && !(await linking.context().cookies()).some(cookie => cookie.name.endsWith("zc-session")));
    await linking.getByLabel("Code", { exact: true }).fill(inviteCode);
    await nav(linking, () => linking.getByRole("button", { name: "Connect Google and sign in" }).click());
    check("an invitation code cannot confirm a connection", await focused(linking, "h2#error-summary-title") === "h2#error-summary-title");
    await linking.getByLabel("Code", { exact: true }).fill(proof);
    await nav(linking, () => linking.getByRole("button", { name: "Connect Google and sign in" }).click());
    check("confirmation returns to the requested Settings page with Google connected",
      new URL(linking.url()).pathname === "/settings" && await linking.getByText("Your Google account is connected.").isVisible());
    await nav(linking, () => linking.getByRole("banner").getByRole("button", { name: "Sign out" }).click());
    await nav(linking, () => linking.getByRole("button", { name: "Sign in with Google" }).click());
    check("subsequent Google sign-in retains the same membership without admin privileges",
      await linking.getByRole("row", { name: /Pinsel/ }).getByText("Member").isVisible() && (await linking.goto(`${origin}/projects/pinsel/members`)).status() === 403);
    await linking.context().close();

    // ---- Role change, then revoke through the confirmation page.
    await founder.goto(`${origin}/projects/pinsel/members`);
    await assertTabReachesEverything(founder, "members");
    const memberRow = founder.getByRole("row", { name: new RegExp(MEMBER) }).first();
    await memberRow.getByLabel("Role for member").selectOption("admin");
    await nav(founder, () => memberRow.getByRole("button", { name: /Change role/ }).click());
    check("promotion redirects with a notice and shows Admin", await founder.getByText("Role changed.").isVisible() && await founder.getByRole("row", { name: new RegExp(MEMBER) }).first().locator(".zc-teams-badge").innerText() === "Admin");
    await founder.getByRole("row", { name: new RegExp(MEMBER) }).first().getByLabel("Role for member").selectOption("member");
    await nav(founder, () => founder.getByRole("row", { name: new RegExp(MEMBER) }).first().getByRole("button", { name: /Change role/ }).click());
    check("demotion back to member succeeds", await founder.getByRole("row", { name: new RegExp(MEMBER) }).first().locator(".zc-teams-badge").innerText() === "Member");
    await nav(founder, () => founder.getByRole("row", { name: new RegExp(MEMBER) }).first().getByRole("link", { name: /Revoke/ }).click());
    check("the revoke confirmation focuses its heading", await focused(founder, "h1#revoke-title") === "h1#revoke-title");
    await assertTabReachesEverything(founder, "revoke confirmation");
    await nav(founder, () => founder.getByRole("button", { name: "Revoke access" }).click());
    check("revocation redirects with a notice and shows Revoked", await founder.getByText("Access revoked.").isVisible() && await founder.getByRole("row", { name: new RegExp(MEMBER) }).first().locator(".zc-teams-badge").innerText() === "Revoked");
    await member.goto(`${origin}/`);
    check("the revoked member's session ends at once", new URL(member.url()).pathname === "/signin");

    // ---- Settings: profile and Google connection (simulated consent).
    await nav(founder, () => founder.getByRole("link", { name: "Settings" }).click());
    await founder.getByLabel("Display name").fill("");
    await nav(founder, () => founder.getByRole("button", { name: "Save profile" }).click());
    check("an empty name is refused with a focused summary", await focused(founder, "h2#error-summary-title") === "h2#error-summary-title");
    await founder.getByLabel("Display name").fill("Founder One");
    await nav(founder, () => founder.getByRole("button", { name: "Save profile" }).click());
    check("the profile saves", await founder.getByText("Profile saved.").isVisible());
    await host.db.prepare("UPDATE session SET createdAt=datetime('now','-301 seconds')").run();
    await founder.reload();
    await nav(founder, () => founder.getByRole("link", { name: "Connect Google" }).click());
    check("older sessions need another code", new URL(founder.url()).pathname === "/settings/google" && await founder.getByText(/within five minutes/).isVisible());
    await nav(founder, () => founder.getByRole("button", { name: "Send a new code" }).click());
    const refresh = await code(FOUNDER, founderCode);
    await founder.getByLabel("Code", { exact: true }).fill("wrong");
    await nav(founder, () => founder.getByLabel("Code", { exact: true }).press("Enter"));
    check("wrong Settings proof focuses the summary", await focused(founder, "h2#error-summary-title") === "h2#error-summary-title");
    await founder.getByLabel("Code", { exact: true }).fill(refresh);
    await nav(founder, () => founder.getByLabel("Code", { exact: true }).press("Enter"));
    check("fresh confirmation names the controlled address and offers Cancel", await founder.locator("#google").getByText(new RegExp(FOUNDER)).isVisible()
      && await founder.getByRole("link", { name: "Cancel" }).isVisible());
    await nav(founder, () => founder.getByRole("button", { name: "Connect Google" }).click());
    check("Google connects through the simulated consent screen", await founder.getByText("Google connected.").isVisible() && await founder.getByText("Your Google account is connected.").isVisible());
    check("connected apps shows its empty state", await founder.getByText("No apps are connected.").isVisible());

    await nav(googleGuest, () => googleGuest.getByRole("button", { name: "Sign in with Google" }).click());
    check("the same Google identity now reaches the requested Settings page",
      new URL(googleGuest.url()).pathname === "/settings" && await googleGuest.getByText("Your Google account is connected.").isVisible());
    await googleGuest.context().close();

    // ---- App consent in a real browser: start signed out, sign in back to the request, choose a subset, allow.
    const verifier = base64url(randomBytes(48));
    const authorizePath = (state) => `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: APP_CLIENT.id, redirect_uri: CALLBACK,
      scope: "read propose", resource: origin + APP_RESOURCE_PATH, state, code_challenge: base64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" })}`;
    const appContext = await newContext();
    const app = await newPage(appContext);
    await app.goto(origin + authorizePath("state-1"));
    check("a signed-out app request is sent to the console sign-in with its way back", new URL(app.url()).pathname === "/signin" && new URL(app.url()).searchParams.get("back") === authorizePath("state-1"));
    await app.getByLabel("Email address").fill(FOUNDER);
    await nav(app, () => app.getByRole("button", { name: "Send sign-in code" }).click());
    check("the code request keeps the way back", new URL(app.url()).searchParams.get("back") === authorizePath("state-1"));
    await app.getByRole("textbox", { name: "Code", exact: true }).fill(await code(FOUNDER, refresh));
    await nav(app, () => app.getByRole("button", { name: "Sign in with code" }).click());
    check("signing in returns to the authorization request and shows the console-styled consent page",
      new URL(app.url()).pathname === "/oauth/authorize" && await app.getByRole("heading", { name: "Connect an app" }).isVisible()
      && await app.evaluate(() => document.body.classList.contains("zc-teams") && globalThis.getComputedStyle(document.body).fontFamily.includes("system-ui")));
    check("consent offers read and propose with nothing preselected", await app.getByRole("checkbox").count() === 2 && await app.locator("input[type=checkbox]:checked").count() === 0);
    await assertTabReachesEverything(app, "consent");
    const emptyStatus = await nav(app, () => app.getByRole("button", { name: "Allow selected" }).click());
    check("allowing nothing re-renders consent with 400 and focuses the error summary", emptyStatus === 400 && await focused(app, "h2#error-summary-title") === "h2#error-summary-title");
    await app.getByRole("checkbox", { name: /^Read/ }).check();
    await nav(app, () => app.getByRole("button", { name: "Allow selected" }).click());
    const landed = new URL(app.url());
    check("allowing a subset redirects the browser to the app's loopback callback with a code, the state and the issuer",
      landed.origin + landed.pathname === CALLBACK && /^[A-Za-z0-9_-]{43}$/.test(landed.searchParams.get("code") ?? "") && landed.searchParams.get("state") === "state-1"
      && landed.searchParams.get("iss") === origin && callback.received.length === 1 && await app.getByRole("heading", { name: "Callback received" }).isVisible());
    // The app's own step: exchange the code (a live connection is one whose code was exchanged).
    const exchanged = await globalThis.fetch(`${origin}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: APP_CLIENT.id, redirect_uri: CALLBACK, code: landed.searchParams.get("code"), code_verifier: verifier, resource: origin + APP_RESOURCE_PATH }) });
    const tokens = await exchanged.json();
    check("the code exchanges for tokens limited to the chosen scope", exchanged.status === 200 && tokens.scope === "read");

    await founder.goto(`${origin}/settings`);
    const appRow = founder.getByRole("row", { name: new RegExp(APP_CLIENT.id) });
    check("Settings lists the grant with its project, scope, last use and expiry",
      await appRow.isVisible() && await appRow.getByText("Project: Pinsel (pinsel)", { exact: true }).isVisible() && (await appRow.locator("td").nth(0).innerText()).trim() === "Read"
      && (await appRow.locator("td").nth(1).innerText()).trim() === "Never" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \S+$/.test((await appRow.locator("td").nth(2).innerText()).trim()));
    await assertTabReachesEverything(founder, "settings");

    // ---- Audit log with joined names.
    await founder.goto(`${origin}/projects/pinsel/audit`);
    for (const text of ["Project created", "Invitation issued", "Invitation accepted", "Role set to admin", "Access revoked", "App connected"]) check(`audit shows "${text}"`, await founder.getByRole("rowheader", { name: text }).first().isVisible());
    check("audit joins people's names and addresses", await founder.getByText(`Founder One (${FOUNDER})`).first().isVisible() && await founder.getByText(`member (${MEMBER})`).first().isVisible());
    await assertTabReachesEverything(founder, "audit");

    // ---- The look: every page at every width, light and dark.
    await founder.goto(`${origin}/projects/pinsel/members`);
    const revoke = await founder.getByRole("link", { name: /^Revoke/ }).first().getAttribute("href");
    // axe adds a style element of its own, which the pages' policy would refuse.
    const lookContext = await newContext({ bypassCSP: true, storageState: await founderContext.storageState() });
    const guestContext = await newContext({ bypassCSP: true });
    const signedIn = await lookContext.newPage(), guest = await guestContext.newPage();
    const pages = [["signin", guest, "/signin"], ["signin-sent", guest, "/signin?sent=1"], ["dashboard", signedIn, "/"], ["members", signedIn, "/projects/pinsel/members"],
      ["revoke", signedIn, revoke], ["audit", signedIn, "/projects/pinsel/audit"], ["settings", signedIn, "/settings"], ["consent", signedIn, authorizePath("state-2")], ["missing", signedIn, "/projects/missing/members"]];
    const sideways = [], unreadable = [];
    if (screenshots) await mkdir(screenshots, { recursive: true });
    for (const [name, page, path] of pages) for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [1280, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(origin + path);
        if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) sideways.push(`${name} at ${width}`);
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
        if (screenshots) await page.screenshot({ path: join(screenshots, `${name}-${width}-${scheme}.png`), fullPage: true });
        if (width !== 1280 && width !== 390) continue;
        await page.evaluate(AXE);
        const found = await page.evaluate(async () => (await window.axe.run(document, {
          resultTypes: ["violations"], runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
        })).violations.flatMap(({ id, help, nodes }) => nodes.map(({ target }) => `${id}: ${help} (${target.join(" ")})`)));
        unreadable.push(...found.map(finding => `${name} at ${width} ${scheme}: ${finding}`));
      }
    }
    if (sideways.length || unreadable.length) console.error([...sideways, ...unreadable].join("\n"));
    check("no page is wider than its window, down to 320 px", sideways.length === 0);
    check("axe finds nothing on any page in either appearance", unreadable.length === 0);
    await lookContext.addCookies([{ name: "zudo-composer-theme", value: "dark", url: origin }]);
    await signedIn.emulateMedia({ colorScheme: "light" });
    await signedIn.goto(`${origin}/settings`);
    check("the appearance chosen in the editor goes before the system's", await signedIn.evaluate(() => window.getComputedStyle(document.body).backgroundColor) === "rgb(11, 17, 24)");

    // ---- Disconnect the app from Settings: the row goes, its tokens stop working, the audit log records it.
    await founder.goto(`${origin}/settings`);
    await nav(founder, () => founder.getByRole("row", { name: new RegExp(APP_CLIENT.id) }).getByRole("button", { name: /Disconnect/ }).click());
    check("disconnecting redirects with a notice and removes the grant", await founder.getByText("App disconnected. Its tokens no longer work.").isVisible()
      && await founder.getByRole("row", { name: new RegExp(APP_CLIENT.id) }).count() === 0 && await founder.getByText("No apps are connected.").isVisible());
    const refreshed = await globalThis.fetch(`${origin}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: APP_CLIENT.id, refresh_token: tokens.refresh_token }) });
    check("the disconnected grant's refresh token is refused", refreshed.status === 400 && (await refreshed.json()).error === "invalid_grant");
    await founder.goto(`${origin}/projects/pinsel/audit`);
    check("audit shows the disconnection", await founder.getByRole("rowheader", { name: "App disconnected" }).first().isVisible());

    // ---- Sign out.
    await founder.goto(`${origin}/settings`);
    await nav(founder, () => founder.getByRole("banner").getByRole("button", { name: "Sign out" }).click());
    check("sign-out lands on sign-in", new URL(founder.url()).pathname === "/signin");
    await founder.goto(`${origin}/`);
    check("after sign-out the dashboard needs sign-in again", new URL(founder.url()).pathname === "/signin");

    check("no CSP violation was reported on any page", violations.length === 0);
    check("every document response carried the exact CSP (Google's origin in form-action only beside a Google button) and no-store", headerFailures.length === 0);
    check("the browser made no request off the host except the simulated Google consent", blocked.length === 0);
    check("the Worker made no outbound request except to the simulated Google endpoints", outbound.blocked.length === 0 && google.requests.length >= 2);
  } catch (error) {
    if (violations.length) console.error("CSP violations:", violations);
    if (headerFailures.length) console.error("Header failures:", headerFailures);
    if (blocked.length) console.error("Blocked:", blocked);
    throw error;
  } finally {
    await browser.close();
    await host.dispose();
    await callback.close();
  }
  for (const locale of ["en", "ja"]) for (const passwords of [false, true])
    checks.push(...await passwordProof(await loadChromium(), PORT, AXE, locale, passwords));
  return checks;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { values } = parseArgs({ options: { screenshots: { type: "string" } } });
  const checks = await runConsoleBrowserProof({ screenshots: values.screenshots ? resolve(values.screenshots) : resolve(import.meta.dirname, "../../test-results/hosted-teams-console") });
  for (const name of checks) console.log(`ok - ${name}`);
  console.log(`Hosted teams console browser lane passed: ${checks.length} checks on port ${PORT}.`);
}
