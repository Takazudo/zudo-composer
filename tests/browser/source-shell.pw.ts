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
