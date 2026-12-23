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

test("the activated graph appears in every authoring library", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  await page.goto("/composer");
  // The first unbundled Composer route loads the full provider module graph.
  // Match the established dev-route readiness contract without inflating the
  // warm library assertions that follow.
  await expect(page.getByRole("heading", { name: "Compositions" })).toBeVisible({ timeout: 60_000 });
  for (const name of ["About page", "Home page", "Journal entry page", "Journal index page", "Services page", "Site frame"]) {
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  }

  await page.goto("/content");
  // Content's library is its navigator since issue #169: one `»` category per
  // model, carrying its id, Entry count and `single` tag.
  const contentTree = page.getByRole("tree", { name: "Content" });
  await expect(contentTree).toBeVisible();
  const aboutModel = contentTree.getByRole("treeitem", { name: /^About content/ });
  await expect(aboutModel).toBeVisible();
  await expect(aboutModel).toContainText("single");
  await expect(contentTree.getByRole("treeitem", { name: /^Journal articles/ })).toBeVisible();

  await page.goto("/mapping");
  await expect(page.getByRole("heading", { name: "Mappings" })).toBeVisible();
  // Issue #171 put the Mapping library on `LibraryPage`: the name is a link and
  // readiness is a column, so each row is found by its link and then read.
  for (const name of ["About page mapping", "Journal entry mapping"]) {
    const row = page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
    await expect(row.getByText("Ready", { exact: true })).toBeVisible();
  }

  await page.goto("/sitemapper");
  await expect(page.getByRole("heading", { name: "Sitemaps", exact: true })).toBeVisible();
  // The Sitemap library became a `DataTable` in issue #165: the record is
  // reached through the name link, and its page count is a column of its own
  // rather than part of one button's accessible name.
  const sitemapRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: "Sample Studio sitemap", exact: true }) });
  await expect(sitemapRow).toHaveCount(1);
  await expect(sitemapRow.getByRole("cell").filter({ hasText: /^5$/ })).toHaveCount(1);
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

test("review stages A while newer working B survives local activation and reload", async ({ page }, info) => {
  const failures = watchRuntimeFailures(page);
  await page.goto("/content");
  const contentTree = page.getByRole("tree", { name: "Content" });
  await contentTree.getByRole("treeitem", { name: /^About content/ }).click();
  await contentTree.getByRole("treeitem", { name: /^A studio built around useful clarity/ }).click();
  // #170 moved "required" onto the control as an attribute; the field's name
  // is its label alone, and the kind hint beside it is decorative.
  const heading = page.getByRole("textbox", { name: "Heading", exact: true });
  await heading.fill("A browser-edited studio");
  await heading.blur();
  // The route publishes its save state through `useEditorStatus`; the shell
  // draws it in the topbar.
  await expect(page.locator(".cms-topbar__status")).toContainText("Saved");
  await page.getByRole("link", { name: "Review & release", exact: true }).click();
  await page.getByRole("checkbox", { name: /changed:.*about/ }).check();
  await page.getByRole("button", { name: "Run release checks", exact: true }).click();
  await page.getByRole("button", { name: "Approve reviewed candidate", exact: true }).click();
  await page.getByRole("button", { name: "Apply / stage exact candidate", exact: true }).click();
  await expect(page.getByRole("button", { name: "Build staged candidate", exact: true })).toBeEnabled();
  await page.getByRole("link", { name: "Content", exact: true }).click();
  await contentTree.getByRole("treeitem", { name: /^About content/ }).click();
  await contentTree.getByRole("treeitem", { name: /^A browser-edited studio/ }).click();
  await heading.fill("Newer working B"); await heading.blur();
  await page.getByRole("link", { name: "Review & release", exact: true }).click();
  await page.getByRole("button", { name: "Preview staged pages" }).click();
  await page.getByLabel("Staged visitor path").selectOption("/about");
  const preview = page.frameLocator('iframe[title="Staged visitor page"]');
  await expect(preview.getByText("A browser-edited studio", { exact: true })).toBeVisible();
  await expect(preview.locator("body")).not.toContainText("Newer working B");
  await expect(preview.locator("main#main-content[inert]")).toBeVisible();
  await expect(preview.getByRole("button", { name: "Open source" })).toHaveCount(0);
  const frame = page.locator('iframe[title="Staged visitor page"]');
  await expect(frame).toHaveCSS("pointer-events", "auto");
  await frame.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("staged-about.png") });
  await page.getByRole("button", { name: "Close staged preview" }).click();
  await expect(page.getByLabel("Staged visitor path")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Preview staged pages" })).toBeFocused();
  await page.getByRole("button", { name: "Build staged candidate", exact: true }).click();
  await page.getByRole("button", { name: "Activate locally", exact: true }).click();
  await expect(page.getByText(/Activated locally\. Publication reconciliation/)).toBeVisible();
  await page.goto("/content?provider=content-filesystem&model=about-content&entry=about-entry");
  await expect(heading).toHaveValue("Newer working B");
  expect(failures).toEqual([]);
});

test("review groups changes by owner with field diffs and invalidates a stale approval", async ({ page }, info) => {
  const failures = watchRuntimeFailures(page);
  await page.goto("/content");
  const contentTree = page.getByRole("tree", { name: "Content" });
  await contentTree.getByRole("treeitem", { name: /^About content/ }).click();
  await contentTree.getByRole("treeitem", { name: /^Newer working B/ }).click();
  const heading = page.getByRole("textbox", { name: "Heading", exact: true });
  await heading.fill("Grouped review C"); await heading.blur();
  await expect(page.locator(".cms-topbar__status")).toContainText("Saved");
  await page.getByRole("link", { name: "Review & release", exact: true }).click();
  await page.getByRole("checkbox", { name: /changed:.*about/ }).check();
  await page.getByRole("button", { name: "Run release checks", exact: true }).click();
  const owner = page.locator(".cms-release__owner[data-owner-domain=content-entry]").filter({ hasText: "about-entry" });
  await expect(owner).toBeVisible();
  const row = owner.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Heading" }) });
  // Activated A on the left, the reviewed candidate on the right; private B never activated.
  await expect(row.locator("[data-diff=before]")).toHaveText("A browser-edited studio");
  await expect(row.locator("[data-diff=after]")).toHaveText("Grouped review C");
  await expect(row.getByRole("link", { name: "Heading" })).toHaveAttribute("href", /field=/);
  await expect(owner.getByRole("link", { name: "Open source" })).toHaveAttribute("href", /entry=about-entry/);
  for (const [width, scheme] of [[1280, "light"], [1280, "dark"], [390, "light"], [390, "dark"]] as const) {
    await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme: scheme });
    await owner.scrollIntoViewIfNeeded();
    await owner.screenshot({ path: info.outputPath(`owner-${scheme}-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Approve reviewed candidate", exact: true }).click();
  await expect(page.getByRole("button", { name: "Apply / stage exact candidate", exact: true })).toBeEnabled();
  await page.getByRole("link", { name: "Content", exact: true }).click();
  await contentTree.getByRole("treeitem", { name: /^About content/ }).click();
  await contentTree.getByRole("treeitem", { name: /^Grouped review C/ }).click();
  await heading.fill("After approval D"); await heading.blur();
  await expect(page.locator(".cms-topbar__status")).toContainText("Saved");
  await page.getByRole("link", { name: "Review & release", exact: true }).click();
  await expect(page.getByRole("button", { name: "Apply / stage exact candidate", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Approve reviewed candidate", exact: true })).toBeDisabled();
  expect(failures).toEqual([]);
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
