// Driver only. The external host owns all application code and persistence.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const url = new URL(process.argv[2]);
assert.equal(url.hostname, "127.0.0.1");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: "ja-JP", viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const served = await page.request.get(url.origin + "/media/source-only.png");
  assert.equal(served.status(), 200);
  assert.equal(served.headers()["content-type"], "image/png");
  await page.goto(url.href);
  const card = page.locator(".cms-file-use__card").first();
  const choose = card.getByRole("button", { name: "Choose image" });
  const picker = page.getByRole("dialog", { name: "Choose an image" });
  await expect(card).toContainText("next.png");
  await choose.click();
  const choices = picker.getByRole("group", { name: "Images" }).getByRole("button");
  // Three uploads, and the two images among the site's own files.
  await expect(choices).toHaveCount(5);
  await expect(picker.locator("[aria-pressed=true]")).toContainText("next.png");
  await picker.getByRole("searchbox").fill("source-only");
  await expect(choices).toHaveText([/source-only\.png/]);
  await picker.getByRole("searchbox").fill("absent");
  await expect(picker).toContainText("No matching images.");
  await picker.getByRole("button", { name: "Clear filters" }).click();
  await page.keyboard.press("Escape");
  await expect(choose).toBeFocused();
  await choose.click();
  await choices.filter({ hasText: "original.png" }).click();
  await expect(card).toContainText("original.png");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.locator(".cms-save-hint")).toHaveText("Draft saved");
  await page.reload();
  await expect(card).toContainText("original.png");
  await expect(page.getByRole("textbox", { name: "Alt text" }).nth(1)).toHaveValue("Independent");
} finally { await browser.close(); }
