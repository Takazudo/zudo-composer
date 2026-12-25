// Browser driver runs outside the strict host and accesses only the disposable local application.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const [content, reviewId] = process.argv.slice(2);
const url = new URL(content);
assert.equal(url.hostname, "127.0.0.1");
const browser = await chromium.launch();
try {
  const held = await browser.newPage();
  const journal = "zudo-host-document-recovery-v1:damaged";
  await held.addInitScript((key) => {
    if (!globalThis.localStorage.length) globalThis.localStorage.setItem(key, "synthetic-private-value");
  }, journal);
  for (const path of ["/", "/composer?native=1", "/content", "/assets"]) {
    await held.goto(url.origin + path);
    await expect(held.getByRole("heading", { name: "Editing is paused in this browser" })).toBeVisible({ timeout: 15000 });
    await expect(held.locator("button,input,textarea")).toHaveCount(0);
    await expect(held.locator("body")).not.toContainText("synthetic-private-value");
    assert.equal(await held.evaluate((key) => globalThis.localStorage.getItem(key), journal), "synthetic-private-value");
  }
  await held.context().close();

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  /** @type {string[]} */
  const writes = [];
  page.on("request", (request) => {
    const operation = Object.values(request.headers()).find((value) => ["editorial-save", "put-entry"].includes(value));
    if (operation) writes.push(operation);
  });
  const live = page.frameLocator(".cms-sheet__frame:not(.cms-sheet__frame--waiting)");
  const label = page.getByRole("textbox", { name: "Label", exact: true });
  const save = page.getByRole("button", { name: "Save draft", exact: true });
  const card = page.locator(".cms-file-use__card");
  await page.goto(url.href);
  await expect(label).toHaveValue("Edited over HTTP");
  await expect(live.getByRole("heading")).toHaveText("Edited over HTTP");
  await label.fill("Edited in Content");
  await expect(live.getByRole("heading")).toHaveText("Edited in Content");
  await expect(card).toContainText("proof.txt");
  await card.getByRole("button", { name: "Choose file" }).click();
  const upload = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "Choose a file" }).getByRole("button", { name: "Upload", exact: true }).click();
  await (await upload).setFiles({ name: "journey.txt", mimeType: "text/plain", buffer: Buffer.from("First version") });
  await expect(card).toContainText("journey.txt");
  await expect(page.getByRole("textbox", { name: "Download label" })).toHaveValue("Studio guide");
  assert.deepEqual(writes, [], "Typing and choosing a file must not write");
  await save.click();
  await expect(page.locator(".cms-save-hint")).toHaveText("Draft saved");
  assert.deepEqual(writes, ["editorial-save"]);
  await page.reload();
  await expect(label).toHaveValue("Edited in Content");
  await expect(card).toContainText("journey.txt");
  await expect(live.getByRole("heading")).toHaveText("Edited in Content");

  const notes = new URL(url);
  notes.searchParams.set("model", "zz-notes");
  notes.searchParams.delete("entry");
  await page.goto(notes.href);
  const add = page.getByRole("button", { name: /^Add entry/ });
  await add.click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("First note");
  await save.click();
  await expect(page.locator(".cms-save-hint")).toHaveText("Draft saved");
  await page.goto(notes.href);
  await expect(page.locator(".cms-middle [data-entry]")).toHaveCount(1);
  await expect(add).toHaveAttribute("aria-disabled", "true");

  await page.goto(url.origin + "/assets");
  const files = page.getByRole("region", { name: "Files", exact: true });
  const details = page.getByRole("region", { name: "Asset details" });
  const trash = page.getByRole("navigation", { name: "Files" }).getByRole("button", { name: /^Trash/ });
  const unused = files.getByTitle("unused.txt", { exact: true });
  await unused.click();
  await details.getByRole("button", { name: "Move to Trash", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Move to Trash", exact: true }).click();
  await expect(files.getByRole("heading", { name: "Trash", exact: true })).toBeVisible();
  await expect(trash).toHaveText(/1$/);
  await unused.click();
  await details.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(files.getByRole("heading", { name: "All assets", exact: true })).toBeVisible();
  await expect(trash).toHaveText(/0$/);
  await expect(unused).toHaveCount(1);

  await page.context().addCookies([{ url: url.origin, name: "proof", value: "editor", httpOnly: true }]);
  await page.goto(url.origin + "/review/" + reviewId);
  await expect(page.getByRole("heading", { name: "Synthetic copy" })).toBeVisible();
  await expect(page.locator("pre")).toContainText("Proposed");
  await page.getByRole("button", { name: "Reject proposal" }).click();
  await expect(page.getByRole("status")).toHaveText("closed");
  await expect(page.getByRole("button", { name: "Accept proposal" })).toHaveCount(0);
} finally { await browser.close(); }
