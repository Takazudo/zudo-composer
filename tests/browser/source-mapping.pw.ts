/**
 * The read-only Mapping rules view on the installed source host (#1141).
 * Bindings live in code; the route shows each rule and, for a collection
 * query, the in-memory impact preview (#1031).
 */

import { expect, type Page } from "@playwright/test";
import { test, type DocumentReady } from "./host-test";

async function openRules(page: Page, documentReady: DocumentReady, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 400 ? 844 : 900 });
  await documentReady({
    id: `source-mapping-${width}`, kind: "goto",
    transition: ({ remainingMs }) => page.goto("/mapping", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first())
        .toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
}

for (const width of [1440, 390]) {
  test(`a collection rule shows its impact preview without editing controls at ${width}px`, async ({ page, documentReady }, info) => {
    await openRules(page, documentReady, width);
    const rules = page.getByRole("main", { name: "Source structure" });
    await rules.getByRole("treeitem", { name: /^Journal entry mapping/ }).click();
    const rule = page.getByRole("region", { name: "Mapping rule" });
    await expect(rule.getByText("Journal entry mapping", { exact: true })).toBeVisible();
    await expect(rule.getByText("Collection query", { exact: false })).toBeVisible();
    await expect(rule.getByRole("region", { name: "Before membership" })).toBeVisible();
    await expect(rule.getByRole("region", { name: "After membership" })).toBeVisible();
    await expect(rule.getByRole("button", { name: "Save" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await rule.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    // Narrow: the chosen rule takes its own height below a bounded rule list, rather than a sliver at the bottom.
    if (width < 400) expect(await rule.evaluate((node) => Array.from(node.querySelectorAll<HTMLElement>("*"))
      .every((element) => element.scrollHeight <= element.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(element).overflowY)))).toBe(true);
    await page.screenshot({ path: info.outputPath(`mapping-rule-${width}.png`) });

    await rules.getByRole("treeitem", { name: /^About page mapping/ }).click();
    await expect(rule.getByText("Impact preview applies to collection queries.")).toBeVisible();
  });
}
