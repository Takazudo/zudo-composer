/**
 * Content rules on the installed source host: what each rule takes and where it
 * shows, with the page beside it. A rule lives in source code, so nothing on
 * this screen writes; "What if" only answers what a changed value would do.
 */

import { expect } from "@playwright/test";
import { test } from "./host-test";
import { livePage, middle, openStudio, rail, title } from "./studio";

for (const width of [1440, 390]) {
  test(`a rule says what it takes and where that shows at ${width}px`, async ({ page, documentReady }) => {
    await openStudio(page, documentReady, "/mapping", { width, height: width < 400 ? 844 : 900 });
    const choose = async (name: string | RegExp) => {
      if (width < 1050) await page.getByRole("button", { name: "Open navigation" }).click();
      await rail(page).getByRole("link", { name }).click();
    };
    await choose(/^Journal entry mapping/);
    await expect(title(page)).toHaveText("Journal entry mapping");
    const rule = middle(page);
    await expect(rule.getByRole("definition").filter({ hasText: "Published on, descending" })).toBeVisible();
    await expect(rule.getByRole("button", { name: /^Map the moving parts/ })).toBeVisible();
    await expect(rule.getByRole("button", { name: /save/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await rule.evaluate((pane) => pane.scrollWidth <= pane.clientWidth + 1)).toBe(true);

    await choose(/^About page mapping/);
    await expect(rule.getByRole("button", { name: /^About/ })).toBeVisible();
    if (width >= 860) await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("About");
  });
}
