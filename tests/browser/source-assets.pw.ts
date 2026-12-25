/**
 * Assets on the source-authority host: uploads, versions, folders, the Trash,
 * downloads, the image editor and an image put into Content. Assets stay a data
 * domain when structure moves into code, so this is the host lane's Assets
 * proof (#1141).
 *
 * Without a host authorizer, `zudo-composer dev` authorizes trash for its single
 * local author only when no other workspace exists and no host file names the asset.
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
import { assetDetails as details, assetFiles as files, assetList as list, assetTile as tile } from "./studio";

const hostRoot = requireHostRoot(process.env);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const REPLACEMENT = Buffer.concat([PNG, Buffer.from("synthetic-version-2")]);

type NewFile = { name: string; mimeType: string; buffer: Buffer };

const operation = (page: Page, kind: "upload" | "replace") =>
  page.waitForResponse((response) => response.request().headers()["x-zudo-composer-asset-operation"] === kind);
const button = (page: Page, name: string) => details(page).getByRole("button", { name, exact: true });
const question = (page: Page) => page.getByRole("alertdialog");
const selectedId = (page: Page) => new URL(page.url()).searchParams.get("asset");

async function openAssets(page: Page, path = "/assets"): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Assets", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeEnabled();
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

/** Adds a file, which then is the one selected. */
async function upload(page: Page, name: string, mimeType: string, buffer: Buffer): Promise<AssetRecord> {
  const response = operation(page, "upload");
  await page.getByLabel("Upload files").setInputFiles({ name, mimeType, buffer });
  const saved = await response;
  expect(saved.ok()).toBe(true);
  await expect(details(page).getByRole("heading", { name, exact: true })).toBeVisible();
  return (await saved.json()).result as AssetRecord;
}

async function replace(page: Page, file: NewFile, inUse = false): Promise<AssetRecord> {
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Replace").click();
  if (inUse) await question(page).getByRole("button", { name: "Choose file" }).click();
  const replaced = operation(page, "replace");
  await (await chooser).setFiles(file);
  return (await (await replaced).json()).result as AssetRecord;
}

async function more(page: Page, name: string): Promise<void> {
  await button(page, "More file actions").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function openEditor(page: Page) {
  await more(page, "Edit image…");
  const dialog = page.getByRole("dialog", { name: /^Edit image:/ });
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect.poll(() => dialog.getByRole("region", { name: "Image editor", exact: true }).evaluate((editor) => editor.getBoundingClientRect().width)).toBeGreaterThan(300);
  return dialog;
}

test("versioned Assets persist bytes, details, folders and replacement, and trash only what host code never names", async ({ page }) => {
  test.setTimeout(120_000);
  const suffix = `${process.pid}-${Date.now()}`;
  const fileName = `asset-${suffix}.png`, renamed = `renamed-${suffix}.png`;
  await openAssets(page);
  const record = await upload(page, fileName, "image/png", PNG);
  const oldUrl = record.document.versions[0]!.url;
  expect(record.document.currentVersionId).toBe(createHash("sha256").update(PNG).digest("hex"));
  await expect(tile(page, fileName)).toHaveAttribute("aria-pressed", "true");
  await expect(tile(page, fileName)).toContainText("Unused");
  await expect.poll(() => tile(page, fileName).locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  expect(await readFile(join(hostRoot, "cms/assets/versions", oldUrl.split("/").at(-1)!))).toEqual(PNG);

  await page.getByRole("button", { name: "New folder", exact: true }).click();
  const newFolder = page.getByRole("dialog", { name: "New folder" });
  await newFolder.getByLabel("Folder name").fill(`Folder ${suffix}`);
  await newFolder.getByRole("button", { name: "Create folder" }).click();
  await expect(files(page).getByRole("heading", { name: `Folder ${suffix}` })).toBeVisible();
  await list(page, "Unfiled").click();
  await tile(page, fileName).click();
  await button(page, "Edit file details").click();
  const form = page.getByRole("dialog", { name: "Edit file details" });
  await form.getByLabel("File name").fill(renamed);
  await form.getByLabel("Internal note").fill("A library-only note");
  await form.getByLabel("Folder").selectOption({ label: `Folder ${suffix}` });
  await form.getByRole("button", { name: "Save details" }).click();
  await expect(form).toBeHidden();
  await expect(files(page).getByRole("heading", { name: `Folder ${suffix}` })).toBeVisible();
  await expect(details(page).getByRole("heading", { name: renamed })).toBeVisible();

  expect((await replace(page, { name: "replacement.png", mimeType: "image/png", buffer: REPLACEMENT })).id).toBe(record.id);
  await expect(details(page).getByText(/^Previous · /)).toBeVisible();
  expect(selectedId(page)).toBeNull();
  await tile(page, renamed).click();
  expect(selectedId(page)).toBe(record.id);
  await page.reload();
  await expect(details(page).getByRole("heading", { name: renamed })).toBeVisible();
  await expect(details(page).getByText("A library-only note", { exact: true })).toBeVisible();
  await expect(details(page).getByText(`Folder ${suffix}`, { exact: true })).toBeVisible();
  await expect(details(page).getByText(/^Current · /)).toBeVisible();
  await expect(details(page).getByText(/^Previous · /)).toBeVisible();
  expect(await (await page.request.get(oldUrl)).body()).toEqual(PNG);

  // Template code that names the asset is a use the saved project cannot show, so the local author's trash refuses it.
  const reference = join(hostRoot, `uses-${suffix}.ts`);
  await writeFile(reference, `export const logo = "${record.id}";\n`);
  await button(page, "Move to Trash").click();
  await question(page).getByRole("button", { name: "Move to Trash" }).click();
  await expect(question(page).getByRole("alert")).toContainText("It stays in the library.", { timeout: 60_000 });
  await question(page).getByRole("button", { name: "Cancel" }).click();
  await expect(question(page)).toBeHidden();
  await expect(list(page, "Trash", 0)).toBeVisible();

  await rm(reference);
  await button(page, "Move to Trash").click();
  await question(page).getByRole("button", { name: "Move to Trash" }).click();
  await expect(question(page)).toBeHidden({ timeout: 60_000 });
  await expect(list(page, "Trash", 1)).toHaveAttribute("aria-current", "true");
  await expect(details(page).getByRole("heading", { name: renamed })).toBeVisible();
  await button(page, "Restore").click();
  await expect(list(page, "Trash", 0)).toBeVisible();
  await page.reload();
  await tile(page, renamed).click();
  expect(selectedId(page)).toBe(record.id);
  await expect(button(page, "Replace")).toBeEnabled();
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
  await page.getByLabel("Upload files").setInputFiles({ name, mimeType: "image/png", buffer: PNG });
  const notice = page.getByRole("alert").filter({ hasText: name });
  await expect(notice).toBeVisible();
  await expect(tile(page, name)).toHaveCount(0);
  const retried = operation(page, "upload");
  await notice.getByRole("button", { name: "Try again" }).click();
  expect((await retried).ok()).toBe(true);
  await expect(notice).toHaveCount(0);
  await expect(tile(page, name)).toHaveCount(1);
  await page.reload();
  await expect(tile(page, name)).toHaveCount(1);
});

test("ZIP assets download with their display names and attachment headers", async ({ page }) => {
  test.setTimeout(120_000);
  await openAssets(page);
  await upload(page, "filter-image.png", "image/png", await readFile("scripts/demo-assets/demo-sunrise.png"));
  const bytes = await readFile("scripts/demo-assets/demo-archive.zip");
  const name = "Release.v2.zip";
  const { url } = (await upload(page, name, "application/zip", bytes)).document.versions[0]!;
  await files(page).getByRole("button", { name: "Files", exact: true }).click();
  await expect(tile(page, name)).toBeVisible();
  await expect(tile(page, "filter-image.png")).toHaveCount(0);
  await expect(tile(page, name)).toContainText("ZIP");
  await expect(button(page, `View ${name}`)).toBeDisabled();
  await button(page, "More file actions").click();
  await expect(page.getByRole("menuitem", { name: "Edit image…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const downloading = page.waitForEvent("download");
  await button(page, "Download").click();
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
  await expect.poll(() => button(page, `View ${name}`).locator("img").evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([300, 300]);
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
  await expect(details(page).getByRole("heading", { name: copy.document.fileName })).toBeVisible();

  // A second tab saves a newer revision while this tab's editor is still open.
  await tile(page, name).click();
  dialog = await openEditor(page);
  const other = await context.newPage();
  await openAssets(other);
  await tile(other, name).click();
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
  await expect(dialog.getByRole("alert")).toContainText("This changed elsewhere in the meantime.");
  await expect(dialog.getByRole("alert")).toContainText("Your edits are still here.");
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
  await button(page, "More file actions").click();
  await expect(page.getByRole("menuitem", { name: "GIF editing is not supported" })).toBeDisabled();
});

test("an image goes into Content as a draft, and every place that shows it follows its next version", async ({ page }) => {
  test.setTimeout(120_000);
  await openAssets(page);
  const name = `shared-${Date.now()}.png`;
  await upload(page, name, "image/png", PNG);
  await more(page, "Use in content…");
  const places = page.getByRole("dialog", { name: "Use in content" });
  await places.getByLabel("Search places").fill("review in small loops");
  await places.getByRole("button", { name: /^Review in small loops.*Social image/ }).click();
  await expect(places).toBeHidden();
  // The field is one of the page's own, so it opens on the page's Metadata tab.
  const image = page.getByRole("group", { name: "Social image" });
  await expect(image).toContainText(name);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.locator(".cms-save-hint")).toHaveText("Draft saved");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Assets" }).click();
  await list(page, "In use").click();
  await tile(page, name).click();
  const use = details(page).getByRole("link", { name: /^Review in small loops/ });
  await expect(use).toHaveCount(1);
  await expect(button(page, "Move to Trash")).toBeDisabled();
  await button(page, "Replace").click();
  await expect(question(page)).toContainText("This changes 1 place.");
  await question(page).getByRole("button", { name: "Cancel" }).click();
  const { document: { currentVersionId } } = await replace(page, { name: "next.png", mimeType: "image/png", buffer: Buffer.concat([PNG, Buffer.from(name)]) }, true);
  await expect(page.getByRole("status").filter({ hasText: "New version saved" })).toBeVisible();
  await expect(use).not.toContainText("Version");
  await page.reload();
  await expect(use).toHaveCount(1);
  await expect(use).not.toContainText("Version");
  await use.click();
  await expect(image.locator("img")).toHaveAttribute("src", new RegExp(currentVersionId));
  await expect(page.getByRole("button", { name: "Save draft", exact: true })).toBeDisabled();
});
