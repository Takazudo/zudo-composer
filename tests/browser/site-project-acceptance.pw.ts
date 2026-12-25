import { expect, test, type Page, type Response } from "@playwright/test";
import { watchRuntimeFailures } from "../runtime-failures";

// The guarded runner supplies routes from the verified Studio artifact.
const SITE_ROUTES: string[] = JSON.parse(process.env.SITE_PROJECT_LANE_ROUTES ?? "null");
if (!Array.isArray(SITE_ROUTES) || SITE_ROUTES.length === 0
  || !SITE_ROUTES.includes("/site") || new Set(SITE_ROUTES).size !== SITE_ROUTES.length
  || SITE_ROUTES.some((route) => typeof route !== "string" || (route !== "/site" && !route.startsWith("/site/")))) {
  throw new Error("Use test:browser:site-project with prepared demo:build-sites artifacts.");
}

async function useTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    localStorage.setItem("zudo-composer-theme", value);
    document.documentElement.dataset.theme = value;
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

// The tool draws no navigation at /site any more: the site's own global
// template owns its chrome, and the only tool UI is the strip, whose contents
// live in an open shadow root that Playwright's CSS engine pierces.
const stripSelect = (page: Page) => page.locator(".zc-preview-strip select");

async function expectSiteChrome(page: Page, route: string) {
  await expect(page.locator("main#main-content")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
  const picker = stripSelect(page);
  await expect(picker).toBeVisible();
  await expect
    .poll(async () => (await picker.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).slice().sort())
    .toEqual([...SITE_ROUTES].sort());
  await expect(picker).toHaveValue(route);
}

async function expectRouteContent(page: Page, route: string) {
  const headings: Record<string, string> = {
    "/site": "Clear ideas, carefully shaped",
    "/site/about": "A studio built around useful clarity",
    "/site/services": "Ways to work together",
    "/site/journal": "Working notes",
    "/site/journal/map-the-moving-parts": "Map the moving parts",
    "/site/journal/review-in-small-loops": "Review in small loops",
    "/site/journal/start-with-the-question": "Start with the question",
  };
  await expect(page.getByRole("heading", { name: headings[route]!, exact: true })).toBeVisible();
  if (route === "/site/about") await expect(page.getByText("Who we are", { exact: true })).toBeVisible();
  if (route === "/site/journal/map-the-moving-parts") await expect(page.getByText("Draw the relationships", { exact: true })).toBeVisible();
  if (route === "/site/journal/review-in-small-loops") await expect(page.getByText("Share something concrete", { exact: true })).toBeVisible();
  if (route === "/site/journal/start-with-the-question") await expect(page.getByText("Begin with purpose", { exact: true })).toBeVisible();
}

test("the activated site opens in every part of the editor", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  const rail = page.getByRole("complementary", { name: "Workspace navigation" });
  const title = page.getByRole("main").getByRole("heading", { level: 1 });
  await page.goto("/sitemapper");
  // The first unbundled editor route loads the whole module graph.
  await expect(title).toHaveText("Home", { timeout: 60_000 });
  await expect(page.frameLocator(".cms-sheet__frame").getByRole("heading", { name: "Clear ideas, carefully shaped" })).toBeVisible();
  for (const name of ["About", "Services", "Journal 3"]) await expect(rail.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(rail.getByRole("heading", { name: "Pages" })).toBeVisible();

  await page.goto("/content");
  await expect(title).toHaveText("Home content");
  for (const name of ["About content", "Journal articles 3", "Page copy 4", "Services content"]) await expect(rail.getByRole("link", { name, exact: true })).toBeVisible();

  await page.goto("/composer");
  await expect(title).toHaveText("Home");
  await expect(page.getByRole("heading", { level: 2, name: "Page composition" })).toBeVisible();

  await page.goto("/mapping");
  for (const name of [/^About page mapping/, /^Journal entry mapping/]) await expect(rail.getByRole("link", { name })).toBeVisible();
  expect(failures).toEqual([]);
});

test("crawls every emitted SiteProject route with refresh, Entry content, chrome, and internal links", async ({ page }) => {
  test.setTimeout(180_000);
  const failures = watchRuntimeFailures(page);
  for (const route of SITE_ROUTES) {
    failures.length = 0;
    const response = await page.goto(route);
    expect(response?.status(), `${route} direct navigation`).toBe(200);
    await expectRouteContent(page, route);
    await expectSiteChrome(page, route);
    await page.reload();
    await expectRouteContent(page, route);
    await expectSiteChrome(page, route);

    const hrefs = await page.locator('a[href^="/site"]').evaluateAll((anchors) => anchors.map((anchor) => {
      const href = anchor.getAttribute("href")!;
      return new URL(href, window.location.origin).pathname;
    }));
    const unique = [...new Set(hrefs)];
    expect(unique.every((href) => (SITE_ROUTES as readonly string[]).includes(href)), `${route} internal links`).toBe(true);
    for (const href of unique) expect((await page.request.get(href, { headers: { accept: "text/html" } })).status(), `${route} -> ${href}`).toBe(200);
    expect(failures, `${route} runtime failures`).toEqual([]);
  }
});

test("missing SiteProject routes show an accessible not-found state", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  const response = await page.goto("/site/does-not-exist");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
  await expect(page.getByText("This page is not present in the selected delivery snapshot.", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toHaveCount(0);
  expect(failures).toEqual([]);
});

test("SiteDelivery remains usable at desktop and mobile widths in both themes", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/site/journal/map-the-moving-parts");
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    await expect(page.locator("main#main-content")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page);
  const picker = stripSelect(page);
  await picker.focus();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveCSS("outline-width", "2px");
  expect(failures).toEqual([]);
});

test("dev virtual source contains the CLI-activated project", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  const virtualResponses: Response[] = [];
  page.on("response", (response) => {
    // Match the bare module name, not `virtual:…`: Vite serves a virtual id as
    // `/@id/__x00__virtual:<name>` and may percent-encode the colon, and `/site`
    // is now its own visitor document that also pulls `virtual:zudo-composer-pack`.
    if (response.url().includes("site-project-source")) virtualResponses.push(response);
  });
  await page.goto("/site");
  await expect(page.locator("main#main-content")).toBeVisible();
  await expect.poll(() => virtualResponses.length).toBeGreaterThan(0);
  const source = await virtualResponses[0]!.text();
  expect(source).toContain('"sample-studio-site"');
  expect(source).toContain('"Sample Studio"');
  expect(failures).toEqual([]);
});
