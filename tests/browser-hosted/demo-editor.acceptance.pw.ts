import { createHash } from "node:crypto";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { livePage, middle, rail, title } from "../browser/studio";
import { watchRuntimeFailures } from "../runtime-failures";
import { loadDemoEditorContext } from "./editor-context";

const context = await loadDemoEditorContext();

/** Each editor address with the destination it belongs to; the preview document has none, and content rules are reached from search. */
const AUTHORING_ROUTES = [
  ["/", "Sitemap"],
  ["/composer", "Compositions"],
  ["/composer/preview", "preview document"],
  ["/content", "Content"],
  ["/mapping", null],
  ["/sitemapper", "Sitemap"],
  ["/assets", "Assets"],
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

async function waitForAuthoringRoute(page: Page, destination: string | null): Promise<void> {
  if (destination === "preview document") {
    await expect(page.locator("#app")).toBeVisible();
    return;
  }
  await expect(title(page)).toHaveText(/\S/);
  await expect(page.getByRole("navigation", { name: "Main" }).locator("[aria-current=page]")).toHaveText(destination === null ? [] : [destination]);
}

async function waitForDeliveryRoute(page: Page): Promise<void> {
  await expect(page.locator("main#main-content")).toBeVisible();
  await expect(page.locator(".zc-preview-strip")).toBeAttached();
}

/** The authoring document every new-tab preview is opened from. */
async function openSitemap(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForAuthoringRoute(page, "Sitemap");
}

function expectDemoNotice(page: Page): Promise<void> {
  return expect(page.getByRole("note").filter({ hasText: "Public demo of zudo-composer." })).toHaveCount(1);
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
 * The hosted demo's capturing handler takes over every same-origin
 * `target="_blank"` anchor to a delivery path: it prevents the default and
 * re-opens the URL itself so the preview keeps a `window.opener` to read its
 * one-use snapshot from. The source shell has no such link of its own, so the
 * spec places one in the authoring document and clicks it.
 */
async function openDeliveryPopup(page: Page, href: string): Promise<Page> {
  const popupPromise = page.waitForEvent("popup");
  await page.evaluate((target) => {
    document.querySelector("a[data-spec-delivery-link]")?.remove();
    const anchor = document.createElement("a");
    anchor.href = target; anchor.target = "_blank"; anchor.textContent = "Open delivery preview";
    anchor.dataset.specDeliveryLink = "";
    document.body.append(anchor);
  }, href);
  await page.getByRole("link", { name: "Open delivery preview", exact: true }).click();
  return popupPromise;
}

async function openWorkingPreview(page: Page): Promise<Page> {
  return openDeliveryPopup(page, "/website-preview");
}

/** A compiled site route below the root, used for the nested-reload checks. */
const nestedRoute = context.manifest.routes.find((route) => route.startsWith("/site/"))?.slice("/site".length);

test.describe(`demo editor: ${context.name}`, () => {
  test("serves every authoring and delivery route after direct navigation and refresh", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    for (const [path, destination] of AUTHORING_ROUTES) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await waitForAuthoringRoute(page, destination);
      if (path !== "/composer/preview") await expectDemoNotice(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForAuthoringRoute(page, destination);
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

  test("opens the working and site previews in a new tab through the snapshot handoff", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await openSitemap(page);
    for (const href of ["/website-preview", "/site"]) {
      const popup = await openDeliveryPopup(page, href);
      await waitForDeliveryRoute(popup);
      await expectDeliveryDemoNotice(popup);
      await popup.close();
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("names what is open, shows it live, and keeps the demo line closed once dismissed", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await page.setViewportSize({ width: 1_280, height: 800 });
    await openSitemap(page);
    const open = await title(page).innerText();
    await expect(page).toHaveTitle(`${open} · ${context.project.name} · zudo-composer`);
    // The page fills the stage and carries none of the notices a preview in its own tab needs.
    await expect(livePage(page).locator("main#main-content")).toBeVisible({ timeout: 20_000 });
    await expect(livePage(page).locator(".zc-preview-strip")).toHaveCount(0);
    const stage = (await page.locator(".cms-stage").boundingBox())!;
    const sheet = (await page.locator(".cms-sheet").boundingBox())!;
    expect(sheet.width).toBeGreaterThan(stage.width * .9);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(stage.x + stage.width);

    await expectDemoNotice(page);
    await page.getByRole("note").getByRole("button", { name: "Dismiss" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Sitemap");
    await expect(page.getByRole("note")).toHaveCount(0);
    await page.getByRole("button", { name: "Help", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Guide" })).toContainText("Public demo of zudo-composer");
    await page.keyboard.press("Escape");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Assets" }).click();
    await waitForAuthoringRoute(page, "Assets");
    await expect(page).toHaveTitle(`Assets · ${context.project.name} · zudo-composer`);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("moves the page map by dragging it", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await page.setViewportSize({ width: 1_280, height: 800 });
    await openSitemap(page);
    await rail(page).getByRole("button", { name: "Map", exact: true }).click();
    const map = middle(page).getByRole("group", { name: /^Map of pages\./ });
    const home = map.locator('[data-page="/"]');
    const before = (await home.boundingBox())!;
    const surface = (await map.boundingBox())!;
    await page.mouse.move(surface.x + 24, surface.y + 24);
    await page.mouse.down();
    await page.mouse.move(surface.x + 84, surface.y + 54, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => { const { x, y } = (await home.boundingBox())!; return [Math.round(x - before.x), Math.round(y - before.y)]; }).toEqual([60, 30]);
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
    await openSitemap(page);
    await page.evaluate(() => {
      window.open = () => null;
      const anchor = document.createElement("a");
      anchor.href = "/website-preview"; anchor.target = "_blank"; anchor.textContent = "Open delivery preview";
      document.body.append(anchor);
    });
    await page.getByRole("link", { name: "Open delivery preview", exact: true }).click();
    await expect(page.locator('#hosted-demo-error[role="alert"]')).toContainText("blocked");
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("falls back to the bundled sample when the preview reloads without its token", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await openSitemap(page);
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
    await openSitemap(page);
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

  test("shows a Content edit on the page as it is typed, saves it once and resets on reload", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    const { providerId, modelId, entryId, fieldLabel, originalValue, pageTitle } = context.editableContent;
    const detail = `/content?provider=${encodeURIComponent(providerId)}&model=${encodeURIComponent(modelId)}&entry=${encodeURIComponent(entryId)}`;
    const edited = `Browser edit — ${context.name}`;
    const versions = page.getByRole("group", { name: "Preview version" });
    await page.goto(detail, { waitUntil: "domcontentloaded" });
    const field = middle(page).getByRole("textbox", { name: fieldLabel, exact: true });
    await expect(field).toHaveValue(originalValue, { timeout: 30_000 });
    await expect(livePage(page).getByText(originalValue).first()).toBeVisible({ timeout: 20_000 });
    await field.fill(edited);
    await expect(livePage(page).getByText(edited).first()).toBeVisible();
    await expect(middle(page).getByText("Unsaved", { exact: true })).toBeVisible();
    await versions.getByRole("button", { name: "Original" }).click();
    await expect(livePage(page).getByText(originalValue).first()).toBeVisible();
    await middle(page).getByRole("button", { name: "Save draft" }).click();
    await expect(middle(page).getByText("Draft saved", { exact: true })).toBeVisible();
    await middle(page).getByRole("button", { name: "History" }).click();
    const history = page.getByRole("dialog", { name: "History" });
    await expect(history.getByRole("listitem")).toHaveCount(2);
    await expect(history.getByRole("listitem").first()).toContainText("Edited");
    await history.getByRole("button", { name: "Close" }).click();

    // Client navigation keeps this tab's saved values.
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sitemap" }).click();
    await expect(title(page)).toHaveText(pageTitle);
    await versions.getByRole("button", { name: "Draft" }).click();
    await expect(livePage(page).getByText(edited).first()).toBeVisible();

    await page.goto(detail, { waitUntil: "domcontentloaded" });
    await expect(field).toHaveValue(originalValue, { timeout: 30_000 });
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("keeps Sample Studio's upload and layout checks", async ({ page, context: browserContext }, testInfo) => {
    test.skip(context.name !== "sample", "The deeper upload/layout contract belongs to Sample Studio.");
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    await page.setViewportSize({ width: 1_440, height: 900 });
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expectNoHorizontalOverflow(page);
    await expect.poll(() => page.locator(".cms-library").evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("16px");
    await screenshotWithGeometry(page, testInfo, "assets-1440-light");

    await page.setViewportSize({ width: 1_000, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expectNoHorizontalOverflow(page);
    await expect.poll(() => page.locator(".cms-library").evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("8px");
    await screenshotWithGeometry(page, testInfo, "assets-1000-light");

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

    // The live preview reads this tab's working assets, uploads included.
    await page.setViewportSize({ width: 1_440, height: 900 });
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sitemap" }).click();
    await expect(livePage(page).locator("main#main-content")).toBeVisible({ timeout: 20_000 });
    const uploadedPreview = await livePage(page).locator("body").evaluate((body, path) => new Promise<{ width: number; height: number }>((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ width: 0, height: 0 });
      image.src = path;
      body.append(image);
    }), `/uploaded-assets/asset-${uploadedPngAssetId}`);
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
