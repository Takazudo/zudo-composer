import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page } from "@playwright/test";
import type axe from "axe-core";

const source = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** What axe reports although it is right. */
const ACCEPTED: readonly (readonly [rule: string, element: string])[] = [
  // The keys drawn beside the word "Search" are not part of the button's name.
  ["label-content-name-mismatch", ".cms-find"],
  // The text that scrolls takes the focus itself; axe does not count editable elements.
  ["scrollable-region-focusable", ".cm-scroller"],
  // A menu lies on a layer over the page, outside its landmarks.
  ["region", "[data-zfb-island-skip-ssr='OverlayLayer']"],
];

/** Has axe read the editor as it stands. The pages it shows in frames are the site's own. */
export async function expectAccessible(page: Page, at: string): Promise<void> {
  await page.evaluate(source);
  const found = await page.evaluate(async (accepted) => {
    const { violations } = await (window as unknown as { axe: typeof axe }).axe.run(document, {
      iframes: false,
      resultTypes: ["violations"],
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
    });
    return violations.flatMap(({ id, help, nodes }) => nodes
      .map(({ target }) => target.join(" "))
      .filter((target) => !accepted.some(([rule, element]) => rule === id && document.querySelector(target)?.matches(element)))
      .map((target) => `${id}: ${help} (${target})`));
  }, ACCEPTED);
  expect(found, at).toEqual([]);
}
