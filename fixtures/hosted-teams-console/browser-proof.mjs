// Browser lane for the teams console (`pnpm test:browser:hosted-teams`): real Chromium against the reference host on
// local workerd/D1. Covers bootstrap, invitation, acceptance in a second browser context, role change, revocation,
// Google connection and sign-out, with zero CSP violations, every page under the exact CSP header, keyboard reach of
// every control and focus on the error summary. Captures 1280/768 light/dark screenshots of the five main pages.
// The lane owns port 4177; no other browser lane may use it. Usage: node browser-proof.mjs [--screenshots <dir>]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CONSOLE_CSP, CONSOLE_CSP_GOOGLE } from "zudo-composer/hosted-teams/console";
import { startConsoleHost } from "./server.mjs";

// This lane's one machine-global port. Other lanes: 4173/4174/4175 (host, site-project, demo editors), 4176 (demos),
// 4179 (content browser), 4180 (Article CMS), 5173 (Vite).
export const PORT = 4177;
if ([4173, 4174, 4175, 4176, 4179, 4180, 5173].includes(PORT)) throw new Error(`Hosted teams lane port ${PORT} collides with another browser lane.`);

const FOUNDER = "founder@teams.test";
const MEMBER = "member@teams.test";
const GOOGLE_SUBJECT = "google-subject-founder";

async function loadChromium() {
  try { return createRequire(import.meta.url)("playwright").chromium; }
  catch { return (await import("@playwright/test")).chromium; }
}

export async function runConsoleBrowserProof({ screenshots } = {}) {
  const host = await startConsoleHost({ port: PORT, bootstrapEmail: FOUNDER });
  const { origin, mail, google, outbound } = host;
  const checks = [];
  const check = (name, condition) => { assert.ok(condition, name); checks.push(name); };
  const violations = [], blocked = [], headerFailures = [];
  const statuses = new WeakMap();
  // Backstop for requests no route sees (redirect targets, browser-internal fetches): nothing resolves but loopback.
  const browser = await (await loadChromium()).launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });

  /** A browser context that blocks everything off the host, answers Google's consent screen, and records CSP issues. */
  async function newContext() {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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
        return route.fulfill({ status: 303, headers: { ...response.headers(), location: google.consent(location, { sub: GOOGLE_SUBJECT, email: FOUNDER }) }, body: "" });
      }
      if (url.startsWith(origin + "/")) return route.continue();
      blocked.push(url);
      return route.abort("blockedbyclient");
    });
    return context;
  }
  function watch(page) {
    page.on("console", message => { if (/CSP-VIOLATION|Content Security Policy/i.test(message.text())) violations.push(message.text()); });
    page.on("response", response => {
      if (response.request().resourceType() !== "document" || !response.url().startsWith(origin)) return;
      if (response.request().frame() === page.mainFrame() && response.status() !== 303) statuses.set(page, response.status());
      const headers = response.headers();
      // Only a page that shows a Google button (sign-in, settings before connecting) widens form-action to Google.
      const allowed = /\/(?:signin|settings)(?:\/|$)/.test(new URL(response.url()).pathname) ? [CONSOLE_CSP, CONSOLE_CSP_GOOGLE] : [CONSOLE_CSP];
      if (!allowed.includes(headers["content-security-policy"]) || !/no-store/.test(headers["cache-control"] ?? "")) headerFailures.push(`${response.status()} ${response.url()}`);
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
    await nav(founder, () => founder.getByRole("button", { name: "Connect Google" }).click());
    check("Google connects through the simulated consent screen", await founder.getByText("Google connected.").isVisible() && await founder.getByText("Your Google account is connected.").isVisible());
    check("connected apps shows its empty state", await founder.getByText("No apps are connected.").isVisible());
    await assertTabReachesEverything(founder, "settings");

    // ---- Audit log with joined names.
    await founder.goto(`${origin}/projects/pinsel/audit`);
    for (const text of ["Project created", "Invitation issued", "Invitation accepted", "Role set to admin", "Access revoked"]) check(`audit shows "${text}"`, await founder.getByRole("rowheader", { name: text }).first().isVisible());
    check("audit joins people's names and addresses", await founder.getByText(`Founder One (${FOUNDER})`).first().isVisible() && await founder.getByText(`member (${MEMBER})`).first().isVisible());
    await assertTabReachesEverything(founder, "audit");

    // ---- Screenshots: five pages, 1280 and 768, light and dark.
    if (screenshots) {
      await mkdir(screenshots, { recursive: true });
      const guestContext = await newContext();
      const guest = await newPage(guestContext);
      const pages = [["signin", guest, "/signin"], ["dashboard", founder, "/"], ["members", founder, "/projects/pinsel/members"], ["settings", founder, "/settings"], ["audit", founder, "/projects/pinsel/audit"]];
      for (const [name, page, path] of pages) for (const width of [1280, 768]) for (const scheme of ["light", "dark"]) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(origin + path);
        await page.screenshot({ path: join(screenshots, `${name}-${width}-${scheme}.png`), fullPage: true });
      }
      await founder.setViewportSize({ width: 1280, height: 900 });
      await founder.emulateMedia({ colorScheme: "light" });
      checks.push(`captured 20 screenshots in ${screenshots}`);
    }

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
  }
  return checks;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { values } = parseArgs({ options: { screenshots: { type: "string" } } });
  const checks = await runConsoleBrowserProof({ screenshots: values.screenshots ? resolve(values.screenshots) : resolve(import.meta.dirname, "../../test-results/hosted-teams-console") });
  for (const name of checks) console.log(`ok - ${name}`);
  console.log(`Hosted teams console browser lane passed: ${checks.length} checks on port ${PORT}.`);
}
