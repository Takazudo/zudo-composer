// Browser driver runs outside the strict host and accesses only the disposable local application.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const url = new URL(process.argv[2]);
assert.equal(url.hostname, "127.0.0.1");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();

  await page.goto(url.origin + "/sitemapper");
  const sitemapFrame = page.frameLocator('iframe[title="Saved Content affected page"]');
  await expect(sitemapFrame.getByRole("heading")).toHaveText("Edited over HTTP", { timeout: 20000 });
  await page.getByRole("tab", { name: "Metadata", exact: true }).click({ timeout: 5000 });
  const metadata = page.getByRole("region", { name: "Page metadata" });
  await expect(metadata).toContainText("Locked suffix");
  await expect(metadata.locator("pre")).toContainText("<title>Edited over HTTP | Studio</title>");
  await metadata.getByRole("link", { name: "Title", exact: true }).click();
  await page.waitForURL(target => target.pathname === "/content" && target.searchParams.has("field"));
  const title = page.getByRole("textbox", { name: "Entry title", exact: true });
  await expect(title).toHaveValue("Edited over HTTP", { timeout: 20000 });
  const affected = page.getByRole("combobox", { name: "Saved affected page" });
  await affected.selectOption("0", { timeout: 15000 });
  const savedFrame = page.frameLocator('iframe[title="Saved Content affected page"]');
  await expect(savedFrame.locator("title")).toHaveJSProperty("textContent", "Edited over HTTP | Studio", { timeout: 10000 });
  await expect(savedFrame.getByRole("heading")).toHaveText("Edited over HTTP");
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
  const markers = page.getByRole("button", { name: "Editable fields" });
  await markers.click({ timeout: 5000 });
  const marker = savedFrame.getByRole("button", { name: /^Edit / });
  await expect(marker).toBeVisible();
  await marker.press("Enter");
  const editor = page.locator("dialog.sg-content-occurrence:modal");
  await expect(editor).toBeVisible();
  await expect(editor.locator("input:focus")).toHaveValue("Edited over HTTP");
  const before = await editor.boundingBox();
  await editor.getByRole("button", { name: "Move editor with arrow keys" }).press("ArrowRight");
  await expect.poll(async () => (await editor.boundingBox()).x).toBe(before.x + 16);
  await editor.getByRole("button", { name: "Reset position" }).click();
  await expect.poll(async () => (await editor.boundingBox()).x).toBe(before.x);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".cms-editor__pane-switch").getByText("Preview", { exact: true }).click({ timeout: 5000 });
  await marker.click({ timeout: 5000 });
  await expect(editor).toBeVisible();
  await expect(editor).toHaveCSS("width", "390px");
  await expect(editor.getByRole("button", { name: "Move editor with arrow keys" })).toHaveCount(0);
  await editor.getByRole("button", { name: "Close editor" }).click({ timeout: 5000 });
  await page.setViewportSize({ width: 1280, height: 720 });
  await markers.click();
  await expect(marker).toHaveCount(0);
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
    await expect(draftFrame.getByRole("heading")).toHaveText("Edited in Content");
    await page.getByRole("button", { name: "Show saved" }).click();
    await expect(savedFrame.locator("title")).toHaveJSProperty("textContent", "Edited over HTTP | Studio");
  } finally { held.resolve(); }
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled({ timeout: 10000 });
  await page.reload();
  await expect(title).toHaveValue("Edited in Content", { timeout: 15000 });
  url.searchParams.set("model", "zz-notes");
  url.searchParams.delete("entry");
  await page.goto(url.href);
  const add = page.getByRole("button", { name: "Add entry", exact: true });
  const createResponse = page.waitForResponse(response => Object.values(response.request().headers()).includes("put-entry"), { timeout: 12000 });
  await add.click({ timeout: 12000 });
  const creation = await createResponse;
  assert.equal(creation.status(), 200);
  const newId = (await creation.json()).result.value.id;
  await page.waitForURL(candidate => candidate.searchParams.get("entry") === newId, { timeout: 10000 });
  await expect(title).toBeVisible({ timeout: 10000 });
  await page.goto(url.href);
  await expect(page.getByRole("textbox", { name: "Search Entries" })).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".sg-content-collection__summary strong").first()).toHaveText("1");
  await expect(add).toHaveCount(0);

  await page.goto(url.origin + "/assets");
  const file = text => ({ name: "journey.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  const uploadPicker = page.waitForEvent("filechooser", { timeout: 15000 });
  await page.getByRole("button", { name: "Upload", exact: true }).click({ timeout: 12000 });
  await (await uploadPicker).setFiles(file("First version"));
  const inspectFile = page.getByRole("button", { name: "Inspect journey.txt", exact: true });
  await expect(inspectFile).toBeVisible({ timeout: 12000 });
  await page.getByLabel("Search assets").fill("journey");
  await expect(page.getByRole("button", { name: "Inspect proof.txt" })).toHaveCount(0);
  await inspectFile.click();
  await expect(page.getByText(/known locations/)).toBeVisible();
  const versions = page.getByText("Immutable versions", { exact: true }).locator("..").getByRole("link");
  await expect(versions).toHaveCount(1);
  const first = await versions.first().getAttribute("href");
  const picker = page.waitForEvent("filechooser", { timeout: 8000 });
  await page.getByRole("button", { name: "Replace file", exact: true }).click();
  await (await picker).setFiles(file("Second version"));
  await expect(versions).toHaveCount(2);
  await expect(page.getByText(/Historical pin/)).toBeVisible();
  const urls = await versions.evaluateAll(nodes => nodes.map(node => node.getAttribute("href")));
  assert.ok(first && urls.includes(first));
  for (const path of urls) {
    assert.ok(path);
    const target = new URL(path, url);
    assert.equal(target.origin, url.origin);
    const response = await page.request.get(target.href, { maxRedirects: 0 });
    assert.equal(response.status(), 200);
    assert.equal(await response.text(), path === first ? "First version" : "Second version");
  }
} finally { await browser.close(); }
