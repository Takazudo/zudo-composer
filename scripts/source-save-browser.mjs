// Browser driver runs outside the strict host and accesses only the disposable local application.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const url = new URL(process.argv[2]);
assert.equal(url.hostname, "127.0.0.1");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(url.href);
  const title = page.getByRole("textbox", { name: "Entry title", exact: true });
  await expect(title).toHaveValue("Edited over HTTP", { timeout: 20000 });
  await title.fill("Edited in Content");
  await title.press("Enter");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled({ timeout: 10000 });
  await page.reload();
  await expect(title).toHaveValue("Edited in Content", { timeout: 15000 });
} finally { await browser.close(); }
