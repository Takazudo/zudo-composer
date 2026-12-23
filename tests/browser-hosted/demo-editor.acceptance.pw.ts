import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { watchRuntimeFailures } from "../runtime-failures";
import { loadDemoEditorContext } from "./editor-context";

const context = await loadDemoEditorContext();

// Every demo host is source-owned: structure routes open the read-only source
// view, and only Content and Assets are editable.
const AUTHORING_ROUTES = [
  ["/", "Pages"],
  ["/composer", "Compositions"],
  ["/composer/preview", "Composer preview"],
  ["/content", "Content types"],
  ["/mapping", "Mapping rules"],
  ["/sitemapper", "Pages"],
  ["/assets", "Assets"],
  ["/review", "Review & release"],
] as const;

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function validPdfBytes(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    (() => {
      const stream = "BT\n/F1 24 Tf\n72 72 Td\n(Demo confirmation PDF) Tj\nET\n";
      return `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}endstream`;
    })(),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let source = "%PDF-1.4\n%\xFF\xFF\xFF\xFF\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(source, "binary"));
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(source, "binary");
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n `).join("\n")}\ntrailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(source, "binary");
}

const PDF_BYTES = validPdfBytes();
const PNG_CHECKSUM = createHash("sha256").update(PNG_BYTES).digest("hex");
const PDF_CHECKSUM = createHash("sha256").update(PDF_BYTES).digest("hex");

async function waitForAuthoringRoute(page: Page, title: string): Promise<void> {
  if (title === "Composer preview") {
    await expect(page.locator("#app")).toBeVisible();
    return;
  }
  await expect(page.getByRole("heading", { name: title, exact: true }).first()).toBeVisible();
}

async function waitForDeliveryRoute(page: Page): Promise<void> {
  await expect(page.locator("main#main-content")).toBeVisible();
  await expect(page.locator(".zc-preview-strip")).toBeAttached();
}

/** The source shell has no Review link, so the release page is a direct load. */
async function openReview(page: Page): Promise<void> {
  await page.goto("/review", { waitUntil: "domcontentloaded" });
  await waitForAuthoringRoute(page, "Review & release");
}

/** The selected page's in-tab working preview on the Sitemap route. */
function sitemapPreview(page: Page) {
  return page.getByTitle(/^Working preview of /).contentFrame();
}

function expectDemoNotice(page: Page): Promise<void> {
  return expect(page.getByText("Public demo of zudo-composer", { exact: true }).first()).toBeVisible();
}

// On a delivery route the notice moved into the strip's shadow root, which
// Playwright's CSS engine pierces but its text selectors reach just the same.
function expectDeliveryDemoNotice(page: Page): Promise<void> {
  return expect(page.locator(".zc-preview-strip").getByText("Public demo of zudo-composer", { exact: true })).toBeVisible();
}

function watchLocalEndpointRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/__zudo-") || /^\/(?:api|release|site-project)(?:\/|$)/u.test(path)) requests.push(`${request.method()} ${request.url()}`);
  });
  return requests;
}

async function digestObjectUrl(page: Page, href: string): Promise<{ byteLength: number; checksum: string }> {
  return page.evaluate(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Cannot read preview bytes: ${response.status}`);
    const bytes = await response.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return {
      byteLength: bytes.byteLength,
      checksum: [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join(""),
    };
  }, href);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const scrollingElement = document.scrollingElement ?? document.documentElement;
    return scrollingElement.scrollWidth <= document.documentElement.clientWidth;
  })).toBe(true);
}

async function screenshotWithGeometry(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const bytes = await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  expect(bytes.byteLength, `${name} screenshot should contain rendered UI`).toBeGreaterThan(5_000);
}

/**
 * A plain click is the real path now that the delivery links carry
 * `target="_blank"`: the hosted demo's capturing handler prevents the default
 * and re-opens the URL itself so the preview keeps a `window.opener` to read
 * its one-use snapshot from.
 */
async function openDeliveryPopup(page: Page, name: string): Promise<Page> {
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("link", { name, exact: true }).click();
  return popupPromise;
}

async function openWorkingPreview(page: Page): Promise<Page> {
  return openDeliveryPopup(page, "Live working preview");
}

/** A compiled site route below the root, used for the nested-reload checks. */
const nestedRoute = context.manifest.routes.find((route) => route.startsWith("/site/"))?.slice("/site".length);

test.describe(`demo editor: ${context.name}`, () => {
  test("serves every authoring and delivery route after direct navigation and refresh", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    for (const [path, title] of AUTHORING_ROUTES) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await waitForAuthoringRoute(page, title);
      if (path !== "/composer/preview") await expectDemoNotice(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForAuthoringRoute(page, title);
      if (path !== "/composer/preview") await expectDemoNotice(page);
    }
    for (const path of ["/site", "/website-preview"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await waitForDeliveryRoute(page);
      await expectDeliveryDemoNotice(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForDeliveryRoute(page);
      await expectDeliveryDemoNotice(page);
    }
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("opens the working preview in a new tab from Review & release", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await openReview(page);
    for (const link of ["Live working preview", "Demo website preview"]) {
      const popup = await openDeliveryPopup(page, link);
      await waitForDeliveryRoute(popup);
      await expectDeliveryDemoNotice(popup);
      await popup.close();
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("serves a nested delivery route on direct load and on reload", async ({ page }) => {
    test.skip(nestedRoute === undefined, "This host compiles only the site root.");
    const failures = watchRuntimeFailures(page);
    for (const basePath of ["/site", "/website-preview"]) {
      await page.goto(`${basePath}${nestedRoute}`, { waitUntil: "domcontentloaded" });
      await waitForDeliveryRoute(page);
      await expectDeliveryDemoNotice(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForDeliveryRoute(page);
      await expectDeliveryDemoNotice(page);
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("reports a blocked preview pop-up in the authoring document", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await openReview(page);
    await page.evaluate(() => { window.open = () => null; });
    await page.getByRole("link", { name: "Live working preview", exact: true }).click();
    await expect(page.locator('#hosted-demo-error[role="alert"]')).toContainText("blocked");
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("falls back to the bundled sample when the preview reloads without its token", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await openReview(page);
    const popup = await openWorkingPreview(page);
    await waitForDeliveryRoute(popup);
    // The preview strips `#demoPreview` before the exchange, so the reload
    // carries no token and must land on the bundled public sample.
    expect(new URL(popup.url()).hash).toBe("");
    await popup.reload({ waitUntil: "domcontentloaded" });
    await waitForDeliveryRoute(popup);
    await expectDeliveryDemoNotice(popup);
    await popup.close();
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("reports a handoff that never answers and survives a preview closed mid-handoff", async ({ page }) => {
    await openReview(page);
    // An unknown token is never in the owner's ticket map, so no response ever
    // comes and the preview document reports the 10s handoff timeout.
    const orphanPromise = page.waitForEvent("popup");
    await page.evaluate(() => { window.open("/website-preview#demoPreview=never-issued", "_blank"); });
    const orphan = await orphanPromise;
    await expect(orphan.getByText("Demo preview handoff timed out. Open it again from the owning tab.", { exact: true })).toBeVisible({ timeout: 20_000 });
    await orphan.close();

    const closedEarly = await openWorkingPreview(page);
    await closedEarly.close();

    // The dropped ticket must not poison the owner: a later preview still
    // receives its snapshot.
    const reopened = await openWorkingPreview(page);
    await waitForDeliveryRoute(reopened);
    await expectDeliveryDemoNotice(reopened);
    await reopened.close();
  });

  test("seeds exactly the editor manifest assets", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expect(page.locator(".sg-assets-grid .sg-assets-tile")).toHaveCount(context.assetCount);
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("carries a Content edit into its history and both previews, and resets on reload", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    const { providerId, modelId, entryId, fieldLabel, originalValue, pageTitle } = context.editableContent;
    const detail = `/content?provider=${encodeURIComponent(providerId)}&model=${encodeURIComponent(modelId)}&entry=${encodeURIComponent(entryId)}`;
    const edited = `Browser edit — ${context.name}`;
    await page.goto(detail, { waitUntil: "domcontentloaded" });
    const field = page.getByRole("textbox", { name: fieldLabel, exact: true });
    await expect(field).toHaveValue(originalValue, { timeout: 30_000 });
    await field.fill(edited);
    await field.blur();
    const history = page.getByRole("region", { name: "History" }).getByRole("listitem");
    await expect(history.first()).toContainText("#2 · Edited · Content editor", { timeout: 20_000 });
    await expect(history.nth(1)).toContainText("#1 · Values before history began");
    await expect(page.frameLocator('iframe[src*="/composer/preview"]').getByText(edited, { exact: true }).first()).toBeVisible();

    // Client navigation keeps this tab's working values for the page preview.
    await page.getByRole("link", { name: "Sitemap", exact: true }).click();
    await page.getByRole("main", { name: "Source structure" }).getByRole("treeitem", { name: new RegExp(`^${pageTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).first().click();
    await expect(sitemapPreview(page).getByText(edited, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(sitemapPreview(page).getByText("Live working preview — not activated", { exact: true })).toBeVisible();

    await page.goto(detail, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("textbox", { name: fieldLabel, exact: true })).toHaveValue(originalValue, { timeout: 30_000 });
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("keeps Sample Studio's review, export, upload and layout checks", async ({ page, context: browserContext }, testInfo) => {
    test.skip(context.name !== "sample", "The deeper review/upload/layout contract belongs to Sample Studio.");
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    await page.setViewportSize({ width: 1_440, height: 900 });
    await page.goto("/review", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Review & release");
    await expect(page.locator(".cms-release__card")).toHaveCount(3);
    const inspect = page.getByRole("button", { name: "Inspect current state", exact: true });
    await expect(inspect).toBeEnabled();
    await inspect.click();
    const exportButton = page.getByRole("button", { name: "Export working JSON", exact: true });
    await expect(exportButton).toBeEnabled();
    const downloadPromise = page.waitForEvent("download");
    await exportButton.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("working-site-project.json");
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const exported = JSON.parse(await readFile(downloadPath!, "utf8")) as { schemaVersion?: number; id?: string; name?: string; providers?: Record<string, unknown> };
    expect(exported.schemaVersion).toBe(2);
    expect(exported.id).toBe(context.project.id);
    expect(exported.name).toBe(context.project.name);
    expect(exported.providers).toEqual(expect.objectContaining({ compositions: expect.any(Array), content: expect.any(Array), mappings: expect.any(Array), sitemaps: expect.any(Array) }));
    await expectNoHorizontalOverflow(page);
    await expect.poll(() => page.locator(".cms-library").evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("16px");
    await screenshotWithGeometry(page, testInfo, "review-1440-light");

    await page.setViewportSize({ width: 1_000, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Review & release");
    await expectNoHorizontalOverflow(page);
    await expect.poll(() => page.locator(".cms-library").evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("8px");
    await screenshotWithGeometry(page, testInfo, "review-1000-light");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expectNoHorizontalOverflow(page);
    await expect.poll(() => page.locator(".cms-library").evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("8px");
    await screenshotWithGeometry(page, testInfo, "assets-390-light");

    await page.evaluate(() => localStorage.setItem("zudo-composer-theme", "dark"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("dark");
    await expectNoHorizontalOverflow(page);
    await screenshotWithGeometry(page, testInfo, "assets-390-dark");

    const uploadInput = page.locator(".sg-assets-upload input[type=file]");
    await uploadInput.setInputFiles([
      { name: "sample-confirm-unique.png", mimeType: "image/png", buffer: PNG_BYTES },
      { name: "sample-confirm-guide.pdf", mimeType: "application/pdf", buffer: PDF_BYTES },
    ]);
    const uploadStatus = page.getByRole("list", { name: "Upload status" });
    await expect(uploadStatus.getByText("Stored", { exact: true })).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Inspect sample-confirm-unique.png", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Inspect sample-confirm-guide.pdf", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Inspect sample-confirm-unique.png", exact: true }).click();
    const pngInspector = page.getByRole("complementary", { name: "Asset details" });
    await pngInspector.getByRole("button", { name: "Preview sample-confirm-unique.png", exact: true }).click();
    const pngDialog = page.getByRole("dialog", { name: "sample-confirm-unique.png" });
    await expect(pngDialog.locator("img")).toHaveJSProperty("naturalWidth", 1);
    const uploadedPngAssetId = await pngInspector.locator("code").innerText();
    const pngHref = await pngDialog.getByRole("link", { name: "Open exact immutable version" }).getAttribute("href");
    expect(pngHref).toMatch(/^blob:/);
    expect(await digestObjectUrl(page, pngHref!)).toEqual({ byteLength: PNG_BYTES.byteLength, checksum: PNG_CHECKSUM });
    const pngPopupPromise = page.waitForEvent("popup");
    await pngDialog.getByRole("link", { name: "Open exact immutable version" }).click();
    const pngPopup = await pngPopupPromise;
    await expect(pngPopup.locator("img")).toHaveJSProperty("naturalWidth", 1);
    await pngPopup.close();
    await pngDialog.getByRole("button", { name: "Close", exact: true }).click();

    await page.getByRole("button", { name: "Inspect sample-confirm-guide.pdf", exact: true }).click();
    const pdfInspector = page.getByRole("complementary", { name: "Asset details" });
    await pdfInspector.getByRole("button", { name: "Preview sample-confirm-guide.pdf", exact: true }).click();
    const pdfDialog = page.getByRole("dialog", { name: "sample-confirm-guide.pdf" });
    await expect(pdfDialog.locator("iframe")).toBeVisible();
    const pdfHref = await pdfDialog.getByRole("link", { name: "Open exact immutable version" }).getAttribute("href");
    expect(pdfHref).toMatch(/^blob:/);
    expect(await digestObjectUrl(page, pdfHref!)).toEqual({ byteLength: PDF_BYTES.byteLength, checksum: PDF_CHECKSUM });
    const pdfPopupPromise = page.waitForEvent("popup");
    await pdfDialog.getByRole("link", { name: "Open exact immutable version" }).click();
    const pdfPopup = await pdfPopupPromise;
    await pdfPopup.close();
    await pdfDialog.getByRole("button", { name: "Close", exact: true }).click();

    const assetId = await page.locator(".sg-assets-inspector code").innerText();
    const authoringUrl = `${new URL(page.url()).origin}/uploaded-assets/asset-${assetId}`;
    expect(await page.evaluate(async (url) => (await fetch(url)).status, authoringUrl)).toBe(200);
    const secondTab = await browserContext.newPage();
    await secondTab.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(secondTab, "Assets");
    await expect(secondTab.getByRole("button", { name: "Inspect sample-confirm-unique.png", exact: true })).toHaveCount(0);
    expect(await secondTab.evaluate(async (url) => (await fetch(url)).status, authoringUrl)).toBe(404);
    await secondTab.close();

    // The Sitemap page preview captures this tab's working assets, uploads included.
    // At the desktop width the preview pane sits beside the page content.
    await page.setViewportSize({ width: 1_440, height: 900 });
    await page.getByRole("link", { name: "Sitemap", exact: true }).click();
    const previewFrame = page.getByTitle(/^Working preview of /);
    await expect(sitemapPreview(page).getByText("Live working preview — not activated", { exact: true })).toBeVisible({ timeout: 20_000 });
    const uploadedPreview = await (await previewFrame.elementHandle())!.contentFrame().then((frame) => frame!.evaluate(async (path) => new Promise<{ width: number; height: number }>((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ width: 0, height: 0 });
      image.src = path;
      document.body.append(image);
    }), `/uploaded-assets/asset-${uploadedPngAssetId}`));
    expect(uploadedPreview).toEqual({ width: 1, height: 1 });

    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expect(page.getByRole("button", { name: "Inspect sample-confirm-unique.png", exact: true })).toHaveCount(0);
    await expect(page.locator(".sg-assets-grid .sg-assets-tile")).toHaveCount(context.assetCount);
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
