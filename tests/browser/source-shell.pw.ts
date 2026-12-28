/**
 * The editor frame on an installed source host: the bar, the page list, search,
 * the guide and the panes. The host's `styles` entry ships no preflight
 * (`fixtures/source-host/README.md`), so the frame stands on its own reset here.
 */

import { expect } from "@playwright/test";
import { test } from "./host-test";
import { assetDetails, assetList, assetTile, livePage, middle, openStudio, rail, title } from "./studio";
import { watchRuntimeFailures } from "../runtime-failures";

test("the editor brings its own reset and loads none of the host's styles", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper");
  const styles = await page.evaluate(() => {
    const quote = document.createElement("blockquote");
    const paragraph = document.createElement("p");
    paragraph.textContent = "Probe";
    document.querySelector("main")!.append(quote, paragraph);
    const margins = { quote: getComputedStyle(quote).marginTop, paragraph: getComputedStyle(paragraph).marginTop };
    quote.remove();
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
    return { ...margins, first: layers[0], layers };
  });
  expect(styles).toMatchObject({ quote: "0px", paragraph: "0px", first: "zc-chrome-preflight" });
  expect(styles.layers).not.toContain("source-host-probe");
});

test("every destination names what is open once, beside the page it shows", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { opens: "Home" });
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Home");
  const destinations = page.getByRole("navigation", { name: "Main" });
  for (const [destination, opens] of [["Content", "Home content"], ["Compositions", "Home"], ["Assets", "Assets"], ["Sitemap", "Home"]] as const) {
    await destinations.getByRole("link", { name: destination }).click();
    await expect(title(page)).toHaveText(opens);
    await expect(destinations.getByRole("link", { name: destination })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  }
  await expect(page).toHaveTitle("Home · Sample Studio · zudo-composer");
  await rail(page).getByRole("link", { name: "Services" }).click();
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Services");
  await expect(page).toHaveTitle("Services · Sample Studio · zudo-composer");
});

test("the lists on the left open with the current row in sight", async ({ page, documentReady }) => {
  const low = { height: 380 };
  const rows = rail(page).locator(".cms-rail-tree a");
  for (const destination of ["/sitemapper", "/content", "/mapping"]) {
    await openStudio(page, documentReady, destination, low);
    await expect(rows.last()).not.toBeInViewport({ ratio: 1 });
    await openStudio(page, documentReady, (await rows.last().getAttribute("href"))!, low);
    await expect(rows.last()).toHaveAttribute("aria-current", "page");
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
  }
});

test("search opens from the keyboard, goes to pages and entries, and leaves other layers alone", async ({ page, documentReady }) => {
  // Journal numbers follow the current list order, including newly added drafts.
  const journal = "/content?provider=content-filesystem&model=journal-articles";
  const article = journal + "&entry=article-small-loops";
  await openStudio(page, documentReady, journal, { opens: "Journal articles" });
  const position = await middle(page).locator(".cms-entry").evaluateAll(
    (rows, href) => rows.findIndex((row) => row.getAttribute("href") === href), article,
  );
  expect(position).toBeGreaterThanOrEqual(0);
  const ordinal = String(position + 1).padStart(2, "0");

  await openStudio(page, documentReady, "/sitemapper", { opens: "Home" });
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Home");
  const search = page.getByRole("dialog", { name: "Search Sample Studio" });

  await page.keyboard.press("Control+k");
  await expect(search.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();

  await page.keyboard.press("/");
  await search.getByRole("searchbox").fill("services");
  await expect(search.getByRole("link", { name: /^Services\s*\/services$/ })).toBeVisible();
  await search.getByRole("searchbox").fill("review in small");
  const result = search.getByRole("link").and(page.locator(`a[href="${article}"]`));
  await expect(result.locator(".cms-entry__title")).toHaveText("Review in small loops");
  await expect(result).toHaveAccessibleName(new RegExp(`^${ordinal} Review in small loops\\b`));
  await result.click();
  await expect(page).toHaveURL(article);
  await expect(search).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Heading", exact: true })).toHaveValue("Review in small loops");

  // A slash belongs to the field being typed in, and a dialog that is already open keeps the keyboard.
  await rail(page).getByRole("searchbox", { name: "Filter content types" }).pressSequentially("a/b");
  await expect(rail(page).getByRole("searchbox", { name: "Filter content types" })).toHaveValue("a/b");
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Guide" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(search).toBeHidden();
});

test("Search has one name and keeps its shortcut inside the hit area", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { width: 1440 });
  const button = page.locator(".cms-find");
  const hint = page.locator(".cms-find-wrap kbd");
  const dialog = page.getByRole("dialog", { name: "Search Sample Studio" });
  await expect(button).toHaveText("Search");
  await expect(button).toHaveAccessibleName("Search pages and content");
  await expect(button).toHaveAccessibleDescription("");
  await expect(button).toHaveAttribute("aria-keyshortcuts", "Meta+K Control+K /");
  await expect(hint).toHaveText("⌘ K");
  await expect(hint).toHaveAttribute("aria-hidden", "true");
  const box = await hint.boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(hint).toBeVisible({ visible: width === 1440 });
    await expect(button).toHaveAccessibleName("Search pages and content");
    await page.locator(".cms-bar__theme").focus();
    await page.keyboard.press("Shift+Tab");
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("searchbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  }
});

test("the theme button switches the editor and the choice survives a reload", async ({ page, documentReady }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openStudio(page, documentReady, "/sitemapper");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await openStudio(page, documentReady, "/content");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("dialog", { name: "Guide" }).getByRole("radio", { name: "Match system" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the full preview covers the editor, and Escape comes back to the same place", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { opens: "Home" });
  await rail(page).getByRole("link", { name: "About" }).click();
  await page.getByRole("button", { name: "Open preview" }).click();
  await expect(rail(page)).toBeHidden();
  await expect(middle(page)).toBeHidden();
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("About");
  const stage = await page.getByRole("region", { name: "Preview" }).boundingBox();
  expect(stage!.width).toBeGreaterThan(1200);
  await page.keyboard.press("Escape");
  await expect(rail(page)).toBeVisible();
  await expect(title(page)).toHaveText("About");
  await expect(page.getByRole("button", { name: "Open preview" })).toBeFocused();
  await page.getByRole("button", { name: "Full screen preview" }).press("Enter");
  await page.getByRole("button", { name: "Back to CMS" }).press("Enter");
  await expect(page.getByRole("button", { name: "Full screen preview" })).toBeFocused();
});

test("the list pane resizes from the keyboard and by dragging, within its limits", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper");
  const handle = page.getByRole("separator", { name: "Resize preview" });
  const width = () => middle(page).evaluate((pane) => Math.round(pane.getBoundingClientRect().width));
  const start = await width();
  await handle.press("ArrowRight");
  await expect.poll(width).toBe(start + 20);
  await handle.press("Home");
  await expect.poll(width).toBe(346);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(width).toBe(436);
  await handle.press("Enter");
  await expect.poll(width).toBe(start);
});

test("below 1050px the page list is a drawer that gives focus back", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { width: 1049, opens: "Home" });
  await expect(rail(page).getByRole("link", { name: "About" })).toBeHidden();
  const open = page.getByRole("button", { name: "Open navigation" });
  await open.click();
  await expect(rail(page).getByRole("link", { name: "About" })).toBeVisible();
  // What the drawer covers cannot take the focus.
  await expect(rail(page).getByRole("button", { name: "Collapse sidebar" })).toBeFocused();
  await open.focus();
  await expect(open).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rail(page).getByRole("link", { name: "About" })).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await rail(page).getByRole("link", { name: "About" }).click();
  await expect(title(page)).toHaveText("About");
  await expect(rail(page).getByRole("link", { name: "About" })).toBeHidden();
});

for (const width of [390, 320]) {
  test(`at ${width}px every destination stays reachable without scrolling sideways`, async ({ page, documentReady }) => {
    await openStudio(page, documentReady, "/sitemapper", { width, height: 740, opens: "Home" });
    for (const [destination, opens] of [["Content", "Home content"], ["Assets", "Assets"], ["Compositions", "Home"], ["Sitemap", "Home"]] as const) {
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: destination }).click();
      await expect(title(page)).toHaveText(opens);
      const bar = await page.getByRole("banner").evaluate((element) => {
        const boxes = Array.from(element.querySelectorAll("a, button")).map((control) => control.getBoundingClientRect()).filter((box) => box.width > 0);
        return { controls: boxes.length, outside: boxes.filter((box) => box.left < 0 || box.right > window.innerWidth).length };
      });
      expect(bar.controls).toBeGreaterThanOrEqual(5);
      expect(bar.outside).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), destination).toBe(true);
    }
    // The bar has no room for Help here, so the search offers it.
    await page.getByRole("button", { name: "Search pages and content" }).click();
    await page.getByRole("dialog", { name: "Search Sample Studio" }).getByRole("button", { name: /^Open the guide/ }).click();
    await expect(page.getByRole("dialog", { name: "Guide" })).toBeVisible();
  });
}

test("Assets lists the host's committed site files, which only its source code changes", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/assets", { opens: "Assets" });
  await assetList(page, "Site files", 1).click();
  const photo = assetTile(page, "site-photo.png");
  await expect.poll(() => photo.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(1);
  await photo.click();
  await expect(page).toHaveURL(/\/assets\?file=images%2Fsite-photo\.png$/);
  const details = assetDetails(page);
  await expect(details.getByRole("heading", { name: "site-photo.png" })).toBeVisible();
  // The uses come from the pages as the host draws them; no fixture page shows this file.
  await expect(details.getByText("No page shows this file. A stylesheet or script may still use it.")).toBeVisible({ timeout: 30_000 });
  for (const name of ["Edit file details", "Replace", "Move to Trash"]) await expect(details.getByRole("button", { name })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await details.getByRole("button", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("site-photo.png");
});

test("the document of formatted text leads to the editor when it is opened on its own, and again after a reload", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  const notice = page.getByRole("heading", { name: "Nothing to show here" });
  for (const kind of ["goto", "reload"] as const) {
    await documentReady({
      id: `formatted text ${kind}`, kind,
      transition: ({ remainingMs }) => kind === "goto" ? page.goto("/composer/preview", { timeout: remainingMs() }) : page.reload({ timeout: remainingMs() }),
      ready: ({ remainingMs }) => expect(notice).toBeVisible({ timeout: remainingMs() }),
      settle: "none",
    });
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  }
  expect(failures).toEqual([]);
});
