import { createHash } from "node:crypto";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { assetDetails, assetFiles, assetTile, livePage, middle, rail, title } from "../browser/studio";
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

/** Removes what this browser kept of the demo, the way a visitor does. */
async function resetDemo(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("dialog", { name: "Guide" }).getByRole("button", { name: "Reset this demo" }).click();
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/" || url.pathname === "/sitemapper"),
    page.getByRole("alertdialog", { name: "Reset this demo?" }).getByRole("button", { name: "Reset demo" }).click(),
  ]);
  await waitForAuthoringRoute(page, "Sitemap");
}

/** The visitor's own files that this browser still holds. */
const keptFiles = (page: Page) => page.evaluate(() => new Promise<number>((resolve, reject) => {
  const opening = indexedDB.open("zudo-composer-demo");
  opening.onerror = () => reject(opening.error!);
  opening.onsuccess = () => {
    const count = opening.result.transaction("files").objectStore("files").count();
    count.onsuccess = () => { opening.result.close(); resolve(count.result); };
  };
}));

async function openSitemap(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForAuthoringRoute(page, "Sitemap");
}

const demoNotice = (page: Page) => page.getByRole("complementary", { name: "Public demo of zudo-composer" });

function expectDemoNotice(page: Page): Promise<void> {
  return expect(demoNotice(page)).toHaveCount(1);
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

  test("names what is open, shows it live, and keeps the demo line closed once dismissed", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    await page.setViewportSize({ width: 1_280, height: 800 });
    await openSitemap(page);
    const open = await title(page).innerText();
    await expect(page).toHaveTitle(`${open} · ${context.project.name} · zudo-composer`);
    // The page fills the stage and carries none of the notices the public documents need.
    await expect(livePage(page).locator("main#main-content")).toBeVisible({ timeout: 20_000 });
    await expect(livePage(page).locator(".zc-preview-strip")).toHaveCount(0);
    const stage = (await page.locator(".cms-stage").boundingBox())!;
    const sheet = (await page.locator(".cms-sheet").boundingBox())!;
    expect(sheet.width).toBeGreaterThan(stage.width * .9);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(stage.x + stage.width);

    await expectDemoNotice(page);
    await demoNotice(page).getByRole("button", { name: "Dismiss" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Sitemap");
    await expect(demoNotice(page)).toHaveCount(0);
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

  test("seeds exactly the editor manifest assets", async ({ page }) => {
    const failures = watchRuntimeFailures(page);
    const localEndpointRequests = watchLocalEndpointRequests(page);
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expect(assetFiles(page).locator(".cms-asset-tile")).toHaveCount(context.assetCount);
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("shows a Content edit on the page as it is typed, saves it once and keeps it until the demo is reset", async ({ page }) => {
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

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sitemap" }).click();
    await expect(title(page)).toHaveText(pageTitle);
    await versions.getByRole("button", { name: "Draft" }).click();
    await expect(livePage(page).getByText(edited).first()).toBeVisible();

    await page.goto(detail, { waitUntil: "domcontentloaded" });
    await expect(field).toHaveValue(edited, { timeout: 30_000 });
    await expect(middle(page).getByText("Draft saved", { exact: true })).toBeVisible();
    await resetDemo(page);
    await page.goto(detail, { waitUntil: "domcontentloaded" });
    await expect(field).toHaveValue(originalValue, { timeout: 30_000 });
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("opens Sample Studio's Markdown where its formatted text is clicked", async ({ page }) => {
    test.skip(context.name !== "sample", "The words are Sample Studio's.");
    const failures = watchRuntimeFailures(page);
    await page.setViewportSize({ width: 1_280, height: 800 });
    await openSitemap(page);
    await rail(page).getByRole("link", { name: "About", exact: true }).click();
    await livePage(page).getByText(/^Each of us leads one part of a project/).click({ timeout: 20_000 });
    await expect(middle(page).getByRole("textbox", { name: "Body", exact: true })).toBeFocused();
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
    await screenshotWithGeometry(page, testInfo, "assets-1440-light");

    await page.setViewportSize({ width: 1_000, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expectNoHorizontalOverflow(page);
    await screenshotWithGeometry(page, testInfo, "assets-1000-light");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expectNoHorizontalOverflow(page);
    await screenshotWithGeometry(page, testInfo, "assets-390-light");

    await page.evaluate(() => localStorage.setItem("zudo-composer-theme", "dark"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(page, "Assets");
    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("dark");
    await expectNoHorizontalOverflow(page);
    await screenshotWithGeometry(page, testInfo, "assets-390-dark");

    const details = assetDetails(page);
    await page.getByLabel("Upload files").setInputFiles([
      { name: "sample-confirm-guide.pdf", mimeType: "application/pdf", buffer: PDF_BYTES },
      { name: "sample-confirm-unique.png", mimeType: "image/png", buffer: PNG_BYTES },
    ]);
    await expect(assetFiles(page).locator(".cms-asset-tile")).toHaveCount(context.assetCount + 2);
    // On a phone the chosen file takes the place of the list.
    await assetTile(page, "sample-confirm-unique.png").click();
    await details.getByRole("button", { name: "View sample-confirm-unique.png", exact: true }).click();
    const png = page.getByRole("dialog", { name: "sample-confirm-unique.png" });
    await expect(png.locator("img")).toHaveJSProperty("naturalWidth", 1);
    const pngHref = await png.locator("img").getAttribute("src");
    expect(pngHref).toMatch(/^blob:/);
    expect(await digestObjectUrl(page, pngHref!)).toEqual({ byteLength: PNG_BYTES.byteLength, checksum: PNG_CHECKSUM });
    await png.getByRole("button", { name: "Close", exact: true }).click();
    const uploadedPngAssetId = new URL(page.url()).searchParams.get("asset")!;

    await details.getByRole("button", { name: "Back to assets" }).click();
    await assetTile(page, "sample-confirm-guide.pdf").click();
    await details.getByRole("button", { name: "View sample-confirm-guide.pdf", exact: true }).click();
    const pdf = page.getByRole("dialog", { name: "sample-confirm-guide.pdf" });
    await expect(pdf.locator("iframe")).toBeVisible();
    const pdfLink = pdf.getByRole("link", { name: "Open in a new tab" });
    const pdfHref = await pdfLink.getAttribute("href");
    expect(pdfHref).toMatch(/^blob:/);
    expect(await digestObjectUrl(page, pdfHref!)).toEqual({ byteLength: PDF_BYTES.byteLength, checksum: PDF_CHECKSUM });
    const pdfPopup = page.waitForEvent("popup");
    await pdfLink.click();
    await (await pdfPopup).close();
    await pdf.getByRole("button", { name: "Close", exact: true }).click();

    const authoringUrl = `${new URL(page.url()).origin}/uploaded-assets/asset-${uploadedPngAssetId}`;
    expect(await page.evaluate(async (url) => (await fetch(url)).status, authoringUrl)).toBe(200);
    const secondTab = await browserContext.newPage();
    await secondTab.goto("/assets", { waitUntil: "domcontentloaded" });
    await waitForAuthoringRoute(secondTab, "Assets");
    await expect(assetFiles(secondTab).locator(".cms-asset-tile")).toHaveCount(context.assetCount + 2);
    expect(await secondTab.evaluate(async (url) => (await fetch(url)).status, authoringUrl)).toBe(200);

    // The live preview reads the working assets, uploads included.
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
    await waitForAuthoringRoute(page, "Assets");
    await expect(assetFiles(page).locator(".cms-asset-tile")).toHaveCount(context.assetCount + 2);
    expect(await keptFiles(page)).toBe(2);
    await resetDemo(page);
    expect(await keptFiles(page)).toBe(0);
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    for (const tab of [page, secondTab]) {
      await waitForAuthoringRoute(tab, "Assets");
      await expect(assetFiles(tab).locator(".cms-asset-tile")).toHaveCount(context.assetCount);
    }
    expect(await secondTab.evaluate(async (url) => (await fetch(url)).status, authoringUrl)).toBe(404);
    expect(localEndpointRequests, localEndpointRequests.join("\n")).toEqual([]);
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

if (context.name === "blog") test("Where this appears omits cards that match a tag only for filtering", async ({ page }) => {
  await page.goto("/sitemapper?provider=sitemap-filesystem&sitemap=margin-notes-sitemap&page=article&visitor=%2Farticles%2Freading-slowly-on-purpose");
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  const tag = livePage(page).getByRole("list", { name: "Tags" }).getByRole("link", { name: "Craft" });
  await tag.click();
  await expect(page).toHaveURL(/field=tags-name/);
  await page.getByRole("button", { name: "All locations" }).click();
  const dialog = page.getByRole("dialog", { name: "Where this appears" });
  await expect(dialog).toBeVisible();
  const paths = await dialog.locator("h3 code").allTextContents();
  expect(paths).toContain("/articles/reading-slowly-on-purpose");
  expect(paths).toContain("/craft");
  // Craft is a secondary filter tag on an Attention card. No card on
  // /attention displays Craft as its primary label.
  expect(paths).not.toContain("/attention");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

if (context.name === "shop") test("the Sitemap follows page order independently of the catalog chips", async ({ page }) => {
  await openSitemap(page);
  const shelves = rail(page).getByRole("link", { name: /^(Desk|Carry|Light)$/ });
  await expect(shelves).toHaveText(["Desk", "Carry", "Light"]);
});
