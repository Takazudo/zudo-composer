// Spawned only by the disposable public-install fixture, with its one-run test session.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
const [origin, reviewUrl, session, mode, digest, length] = process.argv.slice(2);
const target = new URL(reviewUrl);
assert.equal(target.origin, origin);
assert.equal(target.hostname, "127.0.0.1");
assert.match(target.pathname, /^\/review\/[a-f0-9-]{36}$/);
assert.match(session, /^[a-f0-9-]{36}$/);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: "ja-JP", reducedMotion: "reduce", viewport: { width: 320, height: 640 } });
  page.setDefaultTimeout(7000);
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  assert.equal((await page.goto(reviewUrl)).status(), 403);
  await page.context().addCookies([{ url: origin, name: "synthetic", value: session, httpOnly: true }]);
  const response = await page.goto(reviewUrl);
  const accept = page.getByRole("button", { name: "Accept proposal" });
  async function submit(action) {
    // Read the final status only after the native form has redirected back to the review.
    const [post, result] = await Promise.all([
      page.waitForResponse(r => r.url() === reviewUrl && r.request().method() === "POST", { timeout: 60000 }),
      page.waitForResponse(r => r.url() === reviewUrl && r.request().isNavigationRequest()
        && r.request().redirectedFrom()?.method() === "POST", { timeout: 60000 }),
      action(),
    ]);
    assert.equal(post.status(), 303);
    assert.equal(result.status(), 200);
    await result.finished();
  }
  async function refuseSubmission() {
    const result = await page.request.post(reviewUrl, {
      headers: { origin, "sec-fetch-site": "same-origin" },
      form: { generation: mode.includes("image") ? "2" : "1", decision: "accept" }, maxRedirects: 0,
    });
    assert.equal(result.status(), 403);
  }
  if (mode === "denied" || mode === "no-image") {
    assert.equal(response.status(), 403);
    assert.equal(await response.text(), "Review unavailable. Reopen the proposal in your editor session.");
    await refuseSubmission();
  } else {
    assert.equal(response.status(), 200);
    await expect(page.getByRole("heading", { name: "Disposable " + session })).toBeVisible();
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [1440, 1280, 1050, 1049, 1024, 1023, 860, 859, 761, 760, 390, 320]) {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : width === 390 ? 844 : 720 });
        assert.ok(await page.locator("html").evaluate(root => root.scrollWidth <= root.clientWidth));
        await expect(accept).toBeVisible();
      }
    }
    if (mode.startsWith("managed-")) {
      const values = page.locator("dd");
      await expect(values).toHaveCount(3);
      await expect(values.nth(0)).toContainText(length);
      await expect(values.nth(1)).toContainText("Original alt");
      await expect(values.nth(2)).toContainText(digest);
      await expect(values.nth(2)).toContainText("Alt text: empty");
      await expect(values.nth(2).locator("img")).toHaveCount(1);
      assert.ok(await values.nth(2).locator("img").evaluate(image => image.complete && image.naturalWidth > 0));
      await expect(page.locator("li")).toHaveText(["/ · ogImage"]);
      if (process.env.COMPOSER_SYNTHETIC_REVIEW_SHOT) {
        await page.screenshot({ path: process.env.COMPOSER_SYNTHETIC_REVIEW_SHOT + "-" + mode + ".png", fullPage: true });
      }
      const apply = mode === "managed-accept";
      const button = apply ? accept : page.getByRole("button", { name: "Reject proposal" });
      await button.focus();
      await expect(button).toBeFocused();
      await submit(() => page.keyboard.press("Enter"));
      await expect(page.getByRole("status")).toHaveText(apply ? "accepted" : "closed");
      await page.reload();
      await expect(page.getByRole("button")).toHaveCount(0);
      // A decision moves the revision itself; the terminal page must not call that a conflict.
      await expect(page.locator(".note")).toHaveCount(0);
    } else {
      const stale = mode === "stale";
      const image = mode === "image";
      await expect(page.locator("dd")).toHaveText(["Updated", stale ? "Synthetic copy edit" : "Updated",
        stale ? "Earlier proposal" : image ? "Separate image" : "Synthetic copy edit"]);
      await expect(page.getByRole("status")).toHaveText(stale ? "open · Source changed" : "open");
      if (mode === "hidden") {
        await expect(page.locator("li")).toHaveCount(0);
        await expect(page.getByText("No visible locations found. Coverage is partial, so other uses may exist.")).toBeVisible();
      } else {
        await expect(page.locator("li")).toHaveText(["/ · headline"]);
        await expect(page.getByText("Visible pages 1 · Locations 1 · Partial coverage")).toBeVisible();
        if (image) {
          for (const text of ["review.png", "image/png · " + length + " bytes", "Version " + digest, "SHA-256 " + digest,
            "Staged images require separate review. Promotion is unavailable."]) await expect(page.getByText(text, { exact: true })).toBeVisible();
          assert.ok(!(await response.text()).includes("iVBOR"));
        }
        if (stale) await expect(page.getByText("Source changed. Prepare a new proposal from the current revision.")).toBeVisible();
        if (image || stale) {
          await expect(accept).toBeDisabled();
          await refuseSubmission();
          const reject = page.getByRole("button", { name: "Reject proposal" });
          await reject.focus();
          await expect(reject).toBeFocused();
          await submit(() => page.keyboard.press("Enter"));
        } else {
          assert.equal(mode, "accept");
          await submit(() => accept.click());
        }
        const state = image || stale ? "closed" : "accepted";
        await expect(page.getByRole("status")).toHaveText(state);
        await page.reload();
        await expect(page.getByRole("status")).toHaveText(state);
        await expect(page.getByRole("button")).toHaveCount(0);
        await expect(page.locator(".note")).toHaveCount(0);
      }
    }
  }
} finally { await browser.close(); }
