// Spawned only by the disposable public-install fixture, with its one-run test session.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
const [origin, reviewUrl, session] = process.argv.slice(2);
const target = new URL(reviewUrl);
assert.equal(target.origin, origin);
assert.equal(target.hostname, "127.0.0.1");
assert.match(target.pathname, /^\/review\/[a-f0-9-]{36}$/);
assert.match(session, /^[a-f0-9-]{36}$/);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  assert.equal((await page.goto(reviewUrl)).status(), 403);
  await page.context().addCookies([{ url: origin, name: "synthetic", value: session, httpOnly: true }]);
  await page.goto(reviewUrl);
  await expect(page.getByRole("heading", { name: "Disposable " + session })).toBeVisible();
  await expect(page.locator("pre")).toContainText("Updated");
  await expect(page.locator("pre")).toContainText("Synthetic copy edit");
  await expect(page.getByRole("status")).toHaveText("open");
  await page.getByRole("button", { name: "Accept proposal" }).click();
  await expect(page.getByRole("status")).toHaveText("accepted");
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("accepted");
  await expect(page.getByRole("button")).toHaveCount(0);
} finally { await browser.close(); }
