/**
 * Assets on the source-authority host: uploads, versions, folders, trash,
 * downloads and the image editor. Assets stay a data domain when structure
 * moves into code, so this is the host lane's Assets proof (#1141).
 *
 * The Sample host's models declare no asset-use field, so placing an asset into
 * Content is not exercised here; the Assets/Content unit suites cover the
 * use records and the in-use trash guard. Without a host authorizer,
 * `zudo-composer dev` authorizes trash for its single local author only when no
 * other workspace exists and no host file names the asset.
 *
 * Plain Playwright `test`, not the host-test fixture: the refused trash (409)
 * and the stale-revision save (409) are expected console resource errors.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { AssetRecord } from "../../src/assets/model/types";
import { requireHostRoot } from "./isolated-host";

const hostRoot = requireHostRoot(process.env);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const REPLACEMENT = Buffer.concat([PNG, Buffer.from("synthetic-version-2")]);

const operation = (page: Page, kind: "upload" | "replace") =>
  page.waitForResponse((response) => response.request().headers()["x-zudo-composer-asset-operation"] === kind);

async function openAssets(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/assets");
  await expect(page.getByRole("heading", { name: "Assets", exact: true })).toBeVisible();
}

async function imageBytes(page: Page, type: string, width = 800, height = 600): Promise<Buffer> {
  return Buffer.from(await page.evaluate(async ({ type, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#34678a"; context.fillRect(0, 0, width, height);
    context.fillStyle = "#edbd65"; context.fillRect(width / 8, height / 8, width / 2, height / 2);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Image encoding failed")), type, .9));
    if (blob.type !== type) throw new Error("Browser did not preserve fixture MIME");
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, { type, width, height }));
}

async function upload(page: Page, name: string, mimeType: string, buffer: Buffer): Promise<AssetRecord> {
  const response = operation(page, "upload");
  await page.locator('.sg-assets-upload input[type="file"]').setInputFiles({ name, mimeType, buffer });
  const saved = await response;
  expect(saved.ok()).toBe(true);
  const record = (await saved.json()).result as AssetRecord;
  await page.getByRole("button", { name: `Inspect ${name}`, exact: true }).click();
  return record;
}

async function openEditor(page: Page) {
  await page.getByRole("complementary", { name: "Asset details" }).getByRole("button", { name: /Edit image/ }).click();
  const dialog = page.getByRole("dialog", { name: /^Edit image:/ });
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect.poll(() => dialog.getByRole("region", { name: "Image editor", exact: true }).evaluate((editor) => editor.getBoundingClientRect().width)).toBeGreaterThan(300);
  return dialog;
}

test("versioned Assets persist bytes, details, folders and replacement, and trash only what host code never names", async ({ page }) => {
  test.setTimeout(120_000);
  const suffix = `${process.pid}-${Date.now()}`;
  const fileName = `asset-${suffix}.png`;
  await openAssets(page);
  const record = await upload(page, fileName, "image/png", PNG);
  const oldUrl = record.document.versions[0]!.url;
  expect(record.document.currentVersionId).toBe(createHash("sha256").update(PNG).digest("hex"));
  const tile = page.locator(".sg-assets-tile").filter({ hasText: fileName });
  await expect(tile).toHaveCount(1);
  await expect.poll(() => tile.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  expect(await readFile(join(hostRoot, "cms/assets/versions", oldUrl.split("/").at(-1)!))).toEqual(PNG);

  const inspector = page.getByRole("complementary", { name: "Asset details" });
  await inspector.getByLabel("Asset name", { exact: true }).fill(`renamed-${suffix}.png`);
  await inspector.getByLabel("Internal note").fill("A library-only note");
  await inspector.getByRole("button", { name: "Save details" }).click();
  await expect(inspector.getByRole("heading", { name: `renamed-${suffix}.png` })).toBeVisible();

  await page.getByRole("button", { name: "New folder", exact: true }).click();
  const folderDialog = page.getByRole("dialog", { name: "New folder" });
  await folderDialog.getByLabel("Folder name").fill(`Folder ${suffix}`);
  await folderDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(folderDialog).toBeHidden();
  await inspector.getByRole("button", { name: "Move", exact: true }).click();
  const move = page.getByRole("dialog", { name: "Move assets" });
  await move.getByLabel("Destination folder").selectOption({ label: `Folder ${suffix}` });
  await move.getByRole("button", { name: "Save", exact: true }).click();
  await expect(move).toBeHidden();

  // The explicit Replace action captures the selected revision before the picker.
  await inspector.getByRole("button", { name: "Replace file", exact: true }).click();
  const replaced = operation(page, "replace");
  await page.getByLabel("Replacement file").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: REPLACEMENT });
  expect((await (await replaced).json()).result.id).toBe(record.id);
  await page.reload();
  await page.getByRole("button", { name: `Inspect renamed-${suffix}.png` }).click();
  await expect(inspector).toContainText(record.id);
  await expect(inspector).toContainText("Historical pin");
  await expect(inspector.getByLabel("Internal note")).toHaveValue("A library-only note");
  expect(await (await page.request.get(oldUrl)).body()).toEqual(PNG);

  // Template code that names the asset is a use the saved project cannot show, so the local author's trash refuses it.
  const reference = join(hostRoot, `uses-${suffix}.ts`);
  await writeFile(reference, `export const logo = "${record.id}";\n`);
  await inspector.getByRole("button", { name: "Trash…" }).click();
  const trash = page.getByRole("dialog", { name: "Move assets to trash?" });
  await trash.getByRole("button", { name: "Move to trash" }).click();
  await expect(trash.getByRole("alert")).toContainText("A filesystem safety check blocked the assets operation.", { timeout: 60_000 });
  await trash.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(trash).toBeHidden();
  await expect(page.getByRole("button", { name: /^Trash 0/ })).toBeVisible();

  await rm(reference);
  await page.reload();
  await page.getByRole("button", { name: `Inspect renamed-${suffix}.png` }).click();
  await inspector.getByRole("button", { name: "Trash…" }).click();
  await trash.getByRole("button", { name: "Move to trash" }).click();
  await expect(trash).toBeHidden({ timeout: 60_000 });
  await page.getByRole("button", { name: /^Trash 1/ }).click();
  await page.getByRole("button", { name: `Inspect renamed-${suffix}.png` }).click();
  await page.getByRole("button", { name: "Restore selected" }).click();
  await expect(page.getByRole("button", { name: /^Trash 0/ })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: `Inspect renamed-${suffix}.png` }).click();
  await expect(inspector).toContainText(record.id);
  await expect(inspector).toContainText("Replace file");
  expect(await (await page.request.get(oldUrl)).body()).toEqual(PNG);
});

test("an upload cut off before it reaches the host can be retried into exactly one asset", async ({ page }) => {
  await openAssets(page);
  const name = "interrupted-upload.png";
  let cut = false;
  await page.route("**/*", async (route) => {
    if (!cut && route.request().headers()["x-zudo-composer-asset-operation"] === "upload") { cut = true; await route.abort("connectionreset"); }
    else await route.fallback();
  });
  await page.locator('.sg-assets-upload input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: PNG });
  const row = page.getByRole("list", { name: "Upload status" }).getByRole("listitem").filter({ hasText: name });
  await expect(row.getByText("Failed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `Inspect ${name}`, exact: true })).toHaveCount(0);
  const retried = operation(page, "upload");
  await row.getByRole("button", { name: "Retry upload" }).click();
  expect((await retried).ok()).toBe(true);
  await expect(page.getByRole("button", { name: `Inspect ${name}`, exact: true })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("button", { name: `Inspect ${name}`, exact: true })).toHaveCount(1);
});

test("ZIP assets download with their display names and attachment headers", async ({ page }) => {
  test.setTimeout(120_000);
  await openAssets(page);
  const uploadInput = page.locator('.sg-assets-upload input[type="file"]');
  const imageUploaded = operation(page, "upload");
  await uploadInput.setInputFiles({ name: "filter-image.png", mimeType: "image/png", buffer: await readFile("scripts/demo-assets/demo-sunrise.png") });
  expect((await imageUploaded).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Inspect filter-image.png", exact: true })).toBeVisible();
  await expect(uploadInput).toBeEnabled();
  const bytes = await readFile("scripts/demo-assets/demo-archive.zip");
  const name = "Release.v2.zip";
  const uploaded = operation(page, "upload");
  await uploadInput.setInputFiles({ name, mimeType: "application/zip", buffer: bytes });
  const response = await uploaded;
  expect(response.ok()).toBe(true);
  const url = ((await response.json()).result as AssetRecord).document.versions[0]!.url;
  await page.getByRole("combobox", { name: "Asset type", exact: true }).selectOption("archive");
  await expect(page.getByRole("button", { name: /^Inspect / })).toHaveCount(1);
  await expect(page.locator(".sg-assets-file__label")).toHaveText("ZIP");
  await page.getByRole("button", { name: `Inspect ${name}`, exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Asset details" });
  await expect(inspector.getByRole("button", { name: /Edit image/ })).toHaveCount(0);
  await inspector.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name, exact: true });
  const link = preview.getByRole("link", { name: "Download", exact: true });
  await expect(link).toHaveAttribute("download", name);
  await expect(link).toHaveAttribute("href", url);
  const downloading = page.waitForEvent("download");
  await link.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(name);
  expect(await readFile((await download.path())!)).toEqual(bytes);
  const get = await page.request.get(url), head = await page.request.head(url);
  expect(get.headers()["content-type"]).toBe("application/zip");
  expect(get.headers()["content-disposition"]).toContain("attachment");
  for (const key of ["content-type", "content-disposition", "content-length", "cache-control", "x-content-type-options"]) expect(head.headers()[key]).toBe(get.headers()[key]);
  expect(await head.body()).toHaveLength(0);
});

test("image edits persist versions and copies while a stale revision keeps the editor open", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openAssets(page);
  const name = `editor-${Date.now()}.png`;
  const original = await imageBytes(page, "image/png");
  const record = await upload(page, name, "image/png", original);
  const originalVersion = record.document.versions[0]!;
  let dialog = await openEditor(page);
  await dialog.getByRole("combobox", { name: "Crop aspect" }).selectOption("1");
  await dialog.getByRole("button", { name: "Rotate", exact: true }).click();
  await dialog.getByRole("button", { name: "Rotate 90° clockwise", exact: true }).click();
  await dialog.getByRole("button", { name: "Tone", exact: true }).click();
  await dialog.getByRole("spinbutton", { name: "brightness value", exact: true }).fill("20");
  await dialog.getByRole("spinbutton", { name: "brightness value", exact: true }).press("Tab");
  await dialog.getByRole("button", { name: "Resize", exact: true }).click();
  await dialog.getByRole("button", { name: "50%", exact: true }).click();
  const replaced = operation(page, "replace");
  await dialog.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Space");
  const replacementResponse = await replaced;
  expect(replacementResponse.ok()).toBe(true);
  const replacement = (await replacementResponse.json()).result as AssetRecord;
  expect(replacement.id).toBe(record.id);
  expect(replacement.revision).toBeGreaterThan(record.revision);
  expect(replacement.document.currentVersionId).not.toBe(record.document.currentVersionId);
  await expect(dialog).toBeHidden();
  const inspector = page.getByRole("complementary", { name: "Asset details" });
  await expect.poll(() => inspector.locator("img").evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([300, 300]);
  expect(await (await page.request.get(originalVersion.url)).body()).toEqual(original);

  dialog = await openEditor(page);
  const copied = operation(page, "upload");
  await dialog.getByRole("button", { name: "Save as copy", exact: true }).click();
  const copyResponse = await copied;
  expect(copyResponse.ok()).toBe(true);
  const copy = (await copyResponse.json()).result as AssetRecord;
  expect(copy.id).not.toBe(record.id);
  expect(copy.document.fileName).toBe(name.replace(/\.png$/, " (edited).png"));
  await expect(dialog).toBeHidden();
  await expect(inspector).toContainText(copy.id);

  // A second tab saves a newer revision while this tab's editor is still open.
  await page.getByRole("button", { name: `Inspect ${name}`, exact: true }).click();
  dialog = await openEditor(page);
  const other = await context.newPage();
  await openAssets(other);
  await other.getByRole("button", { name: `Inspect ${name}`, exact: true }).click();
  const otherDialog = await openEditor(other);
  await otherDialog.getByRole("button", { name: "Resize", exact: true }).click();
  await otherDialog.getByRole("button", { name: "50%", exact: true }).click();
  const otherSaved = operation(other, "replace");
  await otherDialog.getByRole("button", { name: "Save", exact: true }).click();
  expect((await otherSaved).ok()).toBe(true);
  await other.close();
  const conflicted = operation(page, "replace");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  expect((await conflicted).ok()).toBe(false);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText(/changed|conflict|revision/i);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("JPEG and WebP editing retains MIME and GIF editing is disabled", async ({ page }) => {
  test.setTimeout(120_000);
  await openAssets(page);
  for (const [mimeType, extension] of [["image/jpeg", "jpg"], ["image/webp", "webp"]] as const) {
    const record = await upload(page, `editor-${Date.now()}.${extension}`, mimeType, await imageBytes(page, mimeType, 80, 60));
    const dialog = await openEditor(page);
    await dialog.getByRole("button", { name: "Resize", exact: true }).click();
    await dialog.getByRole("button", { name: "50%", exact: true }).click();
    const replaced = operation(page, "replace");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const response = await replaced; expect(response.ok()).toBe(true);
    const saved = (await response.json()).result as AssetRecord;
    expect(saved.id).toBe(record.id);
    expect(saved.document.versions.find(({ id }) => id === saved.document.currentVersionId)?.mimeType).toBe(mimeType);
    await expect(dialog).toBeHidden();
  }
  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  await upload(page, `editor-${Date.now()}.gif`, "image/gif", gif);
  const gifEdit = page.getByRole("complementary", { name: "Asset details" }).getByRole("button", { name: /Edit image/ });
  await expect(gifEdit).toBeDisabled();
  await expect(gifEdit).toHaveAccessibleDescription("GIF editing is not supported");
});
