/**
 * The read-only source-authority shell on a host whose `styles` entry ships no
 * preflight (`fixtures/source-host/README.md`, #1106, #1107).
 *
 * `scripts/run-host-browser.mjs` gives every `source-*.pw.ts` spec that host
 * variant. No other host in this repository uses source authority, and every
 * other host's pack brings Tailwind preflight, so this is the only lane where
 * the chrome has to stand on its own reset.
 */

import { expect, type Page } from "@playwright/test";
import { test, type DocumentReady } from "./host-test";

async function openSitemap(page: Page, documentReady: DocumentReady, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await documentReady({
    id: `source-shell-sitemapper-${width}`, kind: "goto",
    transition: ({ remainingMs }) => page.goto("/sitemapper", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first())
        .toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
}

test("the chrome's own reset applies without a pack preflight and stays below host layers", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const styles = await page.evaluate(() => {
    const read = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      return getComputedStyle(element);
    };
    const body = read("body");
    const title = read("h1.cms-pane__title");
    // A host layer declared after the chrome reset must beat it.
    const probe = document.createElement("blockquote");
    // A bare paragraph inside the chrome: only a reset removes its UA margin.
    const paragraph = document.createElement("p");
    paragraph.textContent = "Probe";
    const main = document.querySelector("main");
    if (!main) throw new Error("Missing main");
    main.append(probe, paragraph);
    const probeMargin = getComputedStyle(probe).marginTop;
    const paragraphMargin = getComputedStyle(paragraph).marginBlock;
    probe.remove();
    paragraph.remove();
    const layers: string[] = [];
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSLayerStatementRule) layers.push(...rule.nameList);
        else if (rule instanceof CSSLayerBlockRule) layers.push(rule.name);
        else if (rule instanceof CSSImportRule && rule.layerName !== null) layers.push(rule.layerName);
        if (rule instanceof CSSGroupingRule && !(rule instanceof CSSLayerBlockRule)) walk(rule.cssRules);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules);
    return {
      bodyLineHeight: body.lineHeight,
      titleSize: title.fontSize, titleWeight: title.fontWeight, titleMargin: title.marginTop,
      paragraphMargin,
      probeMargin, firstLayer: layers[0], layers: [...new Set(layers)],
    };
  });
  expect(styles.bodyLineHeight).toBe("24px");
  expect(styles.titleSize).toBe("12px");
  expect(styles.titleWeight).toBe("650");
  expect(styles.titleMargin).toBe("0px");
  expect(styles.paragraphMargin).toBe("0px");
  expect(styles.firstLayer).toBe("zc-chrome-preflight");
  expect(styles.layers).toContain("source-host-probe");
  expect(styles.probeMargin).toBe("7px");
});

/** Every row hint and slug is legible (whole, or an ellipsis with room for text) or out of the visual row. */
async function strayMetadata(page: Page): Promise<string[]> {
  return page.locator("main[aria-label='Source structure'] .cms-source-navigation").evaluate((tree) => {
    const stray: string[] = [];
    for (const meta of Array.from(tree.querySelectorAll<HTMLElement>(".cms-tree-hint, .cms-tree-slug"))) {
      const style = getComputedStyle(meta);
      const box = meta.getBoundingClientRect();
      if (style.display === "none" || (style.clipPath === "inset(50%)" && box.width <= 1)) continue;
      const text = box.width - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      if (meta.scrollWidth <= meta.clientWidth) continue;
      if (style.textOverflow === "ellipsis" && text >= 24) continue;
      stray.push(`${meta.className} "${meta.textContent}" ${text.toFixed(1)}px of ${meta.scrollWidth}px`);
    }
    return stray;
  });
}

for (const width of [1280, 1100]) {
  test(`tree hints and slugs never clip to stray glyphs at ${width}px`, async ({ page, documentReady }) => {
    await openSitemap(page, documentReady, width);
    const tree = page.getByRole("main", { name: "Source structure" }).locator(".cms-source-navigation");
    await expect(tree.locator(".cms-tree-hint").first()).toBeAttached();
    expect(await strayMetadata(page)).toEqual([]);
    // Hidden metadata stays in the row's accessible name.
    const about = tree.getByRole("treeitem", { name: /^About/ });
    expect(await about.textContent()).toContain("about");
  });
}

test("the saved page preview keeps Refresh at its intrinsic width beside a status chip", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const view = page.getByRole("main", { name: "Source structure" });
  await view.getByRole("treeitem", { name: /^About/ }).click();
  const preview = view.locator(".cms-source-structure__preview");
  const status = preview.getByRole("status");
  await expect(status).toHaveText("Saved snapshot rendered", { timeout: 20_000 });
  await expect(status).toHaveClass(/\bcms-status\b/);
  await expect(status).toHaveClass(/\bcms-status--ok\b/);
  const refresh = preview.getByRole("button", { name: "Refresh preview", exact: true });
  await expect(refresh).toHaveClass(/\bcms-btn--sm\b/);
  const geometry = await refresh.evaluate((button) => {
    const pane = button.closest(".cms-pane__body");
    const statusElement = button.parentElement?.querySelector("[role='status']");
    if (!pane || !statusElement) throw new Error("Missing preview layout");
    const rect = button.getBoundingClientRect();
    const statusRect = statusElement.getBoundingClientRect();
    return { width: rect.width, scrollWidth: button.scrollWidth, pane: pane.getBoundingClientRect().width,
      sameRow: Math.abs((rect.top + rect.bottom) / 2 - (statusRect.top + statusRect.bottom) / 2) < 4, statusAfter: statusRect.left > rect.right };
  });
  expect(geometry.width).toBeLessThan(geometry.pane / 2);
  expect(Math.abs(geometry.width - geometry.scrollWidth)).toBeLessThan(2.5);
  expect(geometry.sameRow).toBe(true);
  expect(geometry.statusAfter).toBe(true);
});

test("the Compositions view leaves no empty column when no composition is chosen", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-compositions-unchosen", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer?native=1", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("alert")).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const gap = await page.getByRole("main", { name: "Source structure" }).evaluate((main) => {
    const panes = Array.from(main.children).filter((child) => child.getBoundingClientRect().width > 0);
    const last = panes[panes.length - 1];
    if (!last) throw new Error("No panes");
    return main.getBoundingClientRect().right - last.getBoundingClientRect().right;
  });
  expect(gap).toBeLessThanOrEqual(1);
});

test("the Structure tab lays each fact out as a label beside its value", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const view = page.getByRole("main", { name: "Source structure" });
  await view.getByRole("treeitem", { name: /^About/ }).click();
  await view.getByRole("tab", { name: "Structure", exact: true }).click();
  const facts = view.getByRole("region", { name: "Page structure" }).locator("dl");
  await expect(facts).toBeVisible();
  const layout = await facts.evaluate((list) => {
    const style = getComputedStyle(list);
    const rows = Array.from(list.querySelectorAll("dt")).map((term) => {
      const value = term.nextElementSibling;
      if (!(value instanceof HTMLElement) || value.tagName !== "DD") throw new Error("A term has no value");
      const termRect = term.getBoundingClientRect();
      const valueRect = value.getBoundingClientRect();
      return { sameRow: Math.abs(termRect.top - valueRect.top) < 1, valueRight: valueRect.left >= termRect.right - 0.5,
        label: term.textContent, valueLeft: Math.round(valueRect.left) };
    });
    return { display: style.display, borderWidth: style.borderTopWidth, rows };
  });
  expect(layout.display).toBe("grid");
  expect(layout.borderWidth).toBe("1px");
  expect(layout.rows.map((row) => row.label)).toEqual(expect.arrayContaining(["Page ID", "Source", "Child pages"]));
  for (const row of layout.rows) {
    expect(row.sameRow, `${row.label} sits beside its value`).toBe(true);
    expect(row.valueRight, `${row.label} value follows its label`).toBe(true);
  }
  expect(new Set(layout.rows.map((row) => row.valueLeft)).size, "values share one column").toBe(1);
});
