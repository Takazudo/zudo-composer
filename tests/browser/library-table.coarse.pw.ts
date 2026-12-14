/**
 * The library table on a touch screen (epic #156, issue #174).
 *
 * `ui.css`'s coarse block makes two promises about a table that nothing could
 * check until now, because checking them needs a coarse pointer AND a populated
 * library at the same time:
 *
 *   .cms-table th, .cms-table td { height: 44px }   (40px / 34px on a fine pointer)
 *   .cms-table__actions > * { opacity: 1 }          (0 until hover, and there is no hover here)
 *
 * The dev lane activates no SiteProject, so no library there ever renders a
 * table. The host lane does — its runner activates the sample into the host
 * before the server starts — and `playwright.host.config.ts` routes this file
 * to a coarse project of its own. The `.coarse.pw.ts` suffix is load-bearing,
 * and renaming it would run these assertions on a fine pointer where every rule
 * they check is switched off and all of them would pass while proving nothing.
 */

import { test, type DocumentReady } from "./host-test";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

const SAMPLE_SITEMAP = "Sample Studio sitemap";

/** What the coarse block raises `th`'s 34px and `td`'s 40px to. */
const COARSE_HEIGHT = 44;

async function openSitemapLibrary(page: Page, documentReady: DocumentReady): Promise<void> {
  await documentReady({
    id: "library-table.coarse-sitemapper", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/sitemapper", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("heading", { name: "Sitemaps", exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  await expect(page.getByRole("heading", { name: "Sitemaps", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: SAMPLE_SITEMAP, exact: true })).toHaveCount(1);
}

async function openMappingLibrary(page: Page, documentReady: DocumentReady): Promise<void> {
  await documentReady({
    id: "library-table.coarse-mapping", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/mapping", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("heading", { name: "Mappings", exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  await expect(page.getByRole("heading", { name: "Mappings", exact: true })).toBeVisible();
  await expect(page.locator(".cms-table-scroll-shell")).toHaveCount(1);
  await expect(page.locator('.cms-table tbody a[href*="journal-entry-mapping"]')).toBeVisible();
}

test("the coarse lane is genuinely coarse, or nothing below proves anything", async ({ page, documentReady }) => {
  await documentReady({
    id: "library-table.coarse-overview", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)\.$/ })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  expect(
    await page.evaluate(() => ({
      coarse: window.matchMedia("(pointer: coarse)").matches,
      fine: window.matchMedia("(pointer: fine)").matches,
      hover: window.matchMedia("(hover: hover)").matches,
      width: window.innerWidth,
    })),
  ).toEqual({ coarse: true, fine: false, hover: false, width: 390 });
});

test("every library table cell is a 44px touch target", async ({ page, documentReady }) => {
  await openSitemapLibrary(page, documentReady);

  const cells = await page.evaluate(() => {
    const table = document.querySelector(".cms-table");
    if (!table) return null;
    // The `height` the rule sets, read back off the box: a row's hairline rule
    // adds a pixel to every cell except the last row's, which drops it, so the
    // raw rect alternates between 44 and 45 and says nothing on its own.
    const measure = (selector: string) =>
      [...table.querySelectorAll<HTMLElement>(selector)]
        .filter((cell) => cell.getBoundingClientRect().height > 0)
        .map((cell) => Math.round(cell.getBoundingClientRect().height - parseFloat(getComputedStyle(cell).borderBottomWidth)));
    return { th: measure("th"), td: measure("tbody tr:not(.cms-table__empty-row) td") };
  });

  expect(cells, "the sitemap library rendered no table").not.toBeNull();
  expect(cells!.th.length, "header cells").toBeGreaterThan(0);
  expect(cells!.td.length, "body cells").toBeGreaterThan(0);
  // Exact, not a floor. A floor would be met by the fine-pointer 34 and 40 the
  // moment some tall control grew a cell, and would then pass on a lane where
  // the coarse block never applied at all.
  expect([...new Set(cells!.th)], "header cell heights").toEqual([COARSE_HEIGHT]);
  expect([...new Set(cells!.td)], "body cell heights").toEqual([COARSE_HEIGHT]);
});

test("row actions are visible without a hover that this screen cannot produce", async ({ page, documentReady }) => {
  await openSitemapLibrary(page, documentReady);

  const trigger = page.getByRole("button", { name: `More actions for ${SAMPLE_SITEMAP}` });
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveCSS("opacity", "1");

  // And it is operable by touch, not merely painted: the menu it owns opens.
  await trigger.tap();
  await expect(page.getByRole("menu", { name: `${SAMPLE_SITEMAP} actions` })).toBeVisible();
});

test("the library does not scroll sideways at 390px — the table scrolls inside its wrapper", async ({ page, documentReady }) => {
  await openSitemapLibrary(page, documentReady);

  await expect(page.locator(".cms-table-wrap")).toHaveCSS("overflow-x", "auto");
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    if (root.scrollWidth <= root.clientWidth) return null;
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      culprits: [...document.querySelectorAll<HTMLElement>("body *")]
        .filter((element) => Math.round(element.getBoundingClientRect().right) > root.clientWidth + 1)
        .slice(0, 6)
        .map((element) => `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join("")}`),
    };
  });
  expect(overflow, "the sitemap library scrolls horizontally").toBeNull();
});

test("the mapping table signals each horizontal scroll edge without blocking its sticky header", async ({ page, documentReady }) => {
  await openMappingLibrary(page, documentReady);

  const shell = page.locator(".cms-table-scroll-shell");
  const scrollport = page.locator(".cms-table-wrap");
  await expect(shell).toHaveAttribute("data-scroll-edge", "end");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  const hit = await page.evaluate(() => {
    const shellElement = document.querySelector<HTMLElement>(".cms-table-scroll-shell");
    const headers = [...document.querySelectorAll<HTMLElement>(".cms-table th")];
    if (!shellElement || headers.length === 0) return null;
    const shellRect = shellElement.getBoundingClientRect();
    const headerRect = headers[0]!.getBoundingClientRect();
    const x = shellRect.right - 12;
    const y = headerRect.top + headerRect.height / 2;
    const hitHeader = document.elementFromPoint(x, y)?.closest("th");
    const index = hitHeader ? headers.indexOf(hitHeader as HTMLElement) : -1;
    // Read the same painted cell in this frame. A later locator resolution
    // can see a replacement row after the initial library refresh.
    const box = hitHeader?.getBoundingClientRect();
    return { index, x, y, box: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null };
  });
  expect(hit, "no sticky header cell was hit beneath the end fade").not.toBeNull();
  expect(hit!.index, "the end fade intercepted sticky-header hit testing").toBeGreaterThanOrEqual(0);
  const hitHeader = page.locator(".cms-table th").nth(hit!.index);
  const hitHeaderBox = hit!.box;
  expect(hitHeaderBox).not.toBeNull();
  expect(hitHeaderBox!.width).toBeGreaterThan(0);
  expect(hitHeaderBox!.height).toBeGreaterThan(0);
  await expect(hitHeader).toBeVisible();
  await hitHeader.click({
    position: { x: hit!.x - hitHeaderBox!.x, y: hit!.y - hitHeaderBox!.y },
  });

  await scrollport.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await expect(shell).toHaveAttribute("data-scroll-edge", "start");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(shell).toHaveAttribute("data-scroll-edge", "none");
});
