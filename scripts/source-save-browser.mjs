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
  const affected = page.getByRole("combobox", { name: "Saved affected page" });
  await affected.selectOption("0", { timeout: 15000 });
  const savedFrame = page.frameLocator('iframe[title="Saved Content affected page"]');
  await expect(savedFrame.locator("title")).toHaveJSProperty("textContent", "Edited over HTTP | Studio", { timeout: 10000 });
  await expect(savedFrame.locator("body")).toContainText("Installed proof");
  const frame = page.getByTitle("Saved Content affected page", { exact: true });
  const initial = await frame.getAttribute("src");
  for (const [name, width] of [["Desktop", 1152], ["Tablet", 820], ["Mobile", 390]]) {
    const button = page.getByRole("group", { name: "Preview device" }).getByRole("button", { name });
    await button.click({ timeout: 5000 });
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => frame.evaluate(node => node.contentWindow.innerWidth)).toBe(width);
    await expect(frame).toHaveAttribute("src", initial);
    await expect(frame).toBeVisible();
  }
  const inspect = page.getByRole("button", { name: "Full inspection" });
  const documentBefore = await frame.evaluateHandle(node => node.contentDocument);
  await inspect.click({ timeout: 5000 });
  await expect(page.locator("dialog:modal")).toBeVisible();
  await expect(page.getByRole("button", { name: "Close inspection" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  assert.equal(await frame.evaluate((node, previous) => node.contentDocument === previous, documentBefore), true);
  await documentBefore.dispose();
  const held = Promise.withResolvers();
  await page.route("**/*", async route => {
    if (Object.values(route.request().headers()).includes("editorial-save")) await held.promise;
    await route.continue();
  });
  await title.fill("Edited in Content");
  await title.press("Enter");
  try {
    await page.getByRole("button", { name: "Preview draft" }).click({ timeout: 5000 });
    const draftFrame = page.frameLocator('iframe[title="Draft Content affected page"]');
    await expect(draftFrame.locator("title")).toHaveJSProperty("textContent", "Edited in Content | Studio");
    await page.getByRole("button", { name: "Show saved" }).click();
    await expect(savedFrame.locator("title")).toHaveJSProperty("textContent", "Edited over HTTP | Studio");
  } finally { held.resolve(); }
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled({ timeout: 10000 });
  await page.reload();
  await expect(title).toHaveValue("Edited in Content", { timeout: 15000 });
} finally { await browser.close(); }
