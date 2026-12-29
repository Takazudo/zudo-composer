// Real bundled console, fresh local D1 and in-memory bindings. No browser storage state or form values written out.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { startConsoleHost } from "./server.mjs";

export async function passwordProof(chromium, port, axe, locale, passwords) {
  const email = "long+" + "a".repeat(50) + "@teams.test";
  const host = await startConsoleHost({ port, bootstrapEmail: email, locale, passwords, enableGoogle: false });
  const { origin, db, mail } = host;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
  const checks = [];
  const mode = locale + (passwords ? " passwords" : " base");
  const check = (name, ok) => { assert.ok(ok, name); checks.push(mode + " " + name); };
  const password = "🍏 " + randomBytes(16).toString("hex") + " ";
  try {
    const page = await browser.newPage({ locale, bypassCSP: true });
    page.setDefaultTimeout(6000);
    let blocked = 0;
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      blocked++;
      return route.abort();
    });
    async function inspect(label) {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        for (const [width, height] of [[390, 844], [1440, 900], [320, 844]]) {
          await page.setViewportSize({ width, height });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, label);
          if (width === 320) continue;
          await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
          await page.evaluate(axe);
          const issues = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"],
            runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] })).violations.map(issue => [issue.id, issue.nodes.map(node => node.target)]));
          assert.deepEqual(issues, [], label);
          assert.ok(await page.evaluate(() => {
            const inputs = [...document.querySelectorAll("input:not([type=hidden])")];
            return inputs.every(input => input.labels.length && input.getBoundingClientRect().height >= 32
              && window.getComputedStyle(input).fontFamily.includes("system-ui") && input.getBoundingClientRect().right <= window.innerWidth);
          }), label);
        }
      }
      checks.push(mode + " " + label + " passes axe, input and width checks");
    }
    const nav = action => Promise.all([page.waitForEvent("load"), action()]);
    const submit = id => nav(() => page.locator(id).press("Enter"));
    const code = async previous => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const next = mail.latestCode(email);
        if (next && previous !== next) return next;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      throw new Error("Missing synthetic handoff");
    };
    const enter = async (id, value) => {
      await page.locator(id).focus();
      await page.keyboard.insertText(value);
    };
    check("console ready", (await page.request.get(origin + "/ready")).status() === 204);
    await page.goto(origin + "/signin");
    check("Google disabled, password matches option", await page.locator('form[action="/signin/google"]').count() === 0
      && await page.locator('a[href="/signin/password"]').isVisible() === passwords && await page.locator("html").getAttribute("lang") === locale);
    await inspect("sign-in");
    await enter("#email", email);
    await submit("#email");
    const first = await code();
    await enter("#code", first);
    await submit("#code");
    await page.goto(origin + "/settings");
    await page.locator("#display-name").fill("Member");
    await submit("#display-name");
    check("fresh profile saved", (await db.prepare("SELECT name FROM user").first()).name === "Member");
    // A form left open across the five-minute boundary must not be trusted on POST.
    await page.locator("#display-name").fill("Later");
    await db.prepare("UPDATE session SET createdAt=datetime('now','-301 seconds')").run();
    await submit("#display-name");
    await page.waitForSelector("#error-summary-title:focus");
    check("stale save blocked and announced", await page.locator('[role="alert"]').isVisible()
      && (await db.prepare("SELECT name FROM user").first()).name === "Member");
    await inspect("stale save");
    await page.goto(origin + "/settings");
    check("older sessions retain read access and sign-out", await page.locator("#profile").getByText("Member", { exact: true }).isVisible()
      && !await page.locator("#display-name").count() && await page.locator("#signout button").isVisible());
    await inspect("read-only settings");
    if (!passwords) {
      await db.prepare("UPDATE session SET expiresAt=datetime('now','-1 second')").run();
      await page.reload();
      check("expired session denied", new URL(page.url()).pathname === "/signin" && !blocked && !host.outbound.blocked.length);
      return checks;
    }
    // Password changes always require a separate fresh mailbox proof, even from Settings.
    await nav(() => page.locator('a[href="/settings/password"]').click());
    await inspect("password setup");
    await nav(() => page.locator('button[value="request"]').click());
    const proof = await code(first);
    check("setup requests a new password-set code", mail.messages.at(-1).purpose === "password-set"
      && await page.locator("#password").getAttribute("autocomplete") === "new-password");
    await inspect("confirmation");
    await enter("#code", first);
    await enter("#password", password);
    await submit("#password");
    await page.waitForSelector("#error-summary-title:focus");
    check("wrong code announced, password cleared", await page.locator('[role="alert"]').isVisible()
      && await page.locator("#code").getAttribute("aria-invalid") === "true" && await page.locator("#password").inputValue() === "");
    await inspect("wrong code");
    const resend = page.locator('button[value="request"]');
    check("resend available without password or code", await resend.isVisible()
      && await resend.evaluate(button => !button.form.querySelector("#password, #code")));
    const sent = mail.messages.length;
    await nav(() => resend.press("Enter"));
    check("immediate resend suppressed", mail.messages.length === sent && await page.locator('[role="status"]').isVisible());
    await db.prepare("UPDATE verification SET createdAt=datetime('now','-61 seconds') WHERE identifier LIKE 'limit:%'").run();
    await nav(() => resend.press("Enter"));
    const replacement = await code(proof);
    await enter("#code", proof);
    await enter("#password", password);
    await submit("#password");
    await page.waitForSelector("#error-summary-title:focus");
    check("latest resend wins", mail.messages.length === sent + 1 && mail.messages.at(-1).purpose === "password-set");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#code:focus");
    await page.keyboard.insertText(replacement);
    await page.keyboard.press("Tab");
    await page.keyboard.insertText(password);
    await submit("#password");
    check("setup requires a new login", new URL(page.url()).pathname === "/signin" && await page.locator('[role="status"]').isVisible());
    const signIn = async input => {
      await page.goto(origin + "/signin/password?back=%2Fprojects%2Fpinsel%2Fmembers");
      assert.equal(await page.locator("#password").getAttribute("autocomplete"), "current-password");
      await enter("#email", email);
      await enter("#password", input);
      await submit("#password");
    };
    await signIn(password);
    check("password opens the same protected project", await page.locator("#invite-email").isVisible());
    await nav(() => page.locator("header button").click());
    await db.prepare("UPDATE verification SET createdAt=datetime('now','-61 seconds') WHERE identifier LIKE 'limit:%'").run();
    await page.goto(origin + "/signin/reset");
    await enter("#email", email);
    await submit("#email");
    const reset = await code(replacement);
    await enter("#code", reset);
    await enter("#password", password + "!");
    await submit("#password");
    await signIn(password);
    check("old password refused", await page.locator('[role="alert"]').isVisible());
    await signIn(password + "!");
    check("new password works, one person and no external requests", await page.locator("#invite-email").isVisible()
      && (await db.prepare("SELECT count(*) n FROM user").first()).n === 1 && !blocked && !host.outbound.blocked.length);
  } finally {
    await browser.close();
    await host.dispose();
  }
  return checks;
}
