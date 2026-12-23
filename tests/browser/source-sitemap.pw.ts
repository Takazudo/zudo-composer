/**
 * Sitemap tools on the read-only source structure (#1137): search, branch
 * filter and counts in the page tree; the auto-laid-out map with zoom, fit,
 * minimap and collection nodes; the page details panel; and the drafted
 * structure changes copied for an agent, since the structure is code-owned.
 */

import { expect, type Page } from "@playwright/test";
import { test, type DocumentReady } from "./host-test";

async function openSitemap(page: Page, documentReady: DocumentReady, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await documentReady({
    id: `source-sitemap-${width}`, kind: "goto",
    transition: ({ remainingMs }) => page.goto("/sitemapper", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      const main = page.getByRole("main", { name: "Source structure" });
      // Below 1050px the page tree lives in a drawer, so the page heading is what proves the view is ready.
      await expect(width < 1050 ? main.locator(".cms-source-structure__page h2") : main.getByRole("treeitem").first())
        .toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
}

const view = (page: Page) => page.getByRole("main", { name: "Source structure" });
const tree = (page: Page) => view(page).locator(".cms-source-navigation").getByRole("tree");

test("search and the branch filter narrow the page tree and report matches", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const navigation = view(page).locator(".cms-source-navigation");
  const allRows = await tree(page).getByRole("treeitem").count();
  expect(allRows).toBeGreaterThan(3);

  await navigation.getByRole("searchbox", { name: "Search pages" }).fill("serv");
  await expect(navigation.getByRole("status")).toHaveText("1 matching page");
  await expect(tree(page).getByRole("treeitem", { name: /^Services/ })).toBeVisible();
  await expect(tree(page).getByRole("treeitem", { name: /^About/ })).toHaveCount(0);

  await navigation.getByRole("searchbox", { name: "Search pages" }).fill("no such page");
  await expect(navigation.getByText("No page matches this search.")).toBeVisible();
  await navigation.getByRole("searchbox", { name: "Search pages" }).fill("");

  await navigation.getByRole("combobox", { name: "Show branch" }).selectOption({ label: "Journal (2)" });
  await expect(tree(page).getByRole("treeitem", { name: /^About/ })).toHaveCount(0);
  await expect(tree(page).getByRole("treeitem", { name: /^Journal/ }).first()).toBeVisible();
  await navigation.getByRole("combobox", { name: "Show branch" }).selectOption({ label: "All branches" });
  await expect(tree(page).getByRole("treeitem")).toHaveCount(allRows);
});

test("the map zooms, fits, shows a minimap and a stacked collection node", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  await view(page).getByRole("button", { name: /^Map$/ }).click();
  const map = view(page).locator(".cms-source-map");
  const zoom = map.getByRole("toolbar", { name: "Map view" }).getByRole("status");
  await expect(zoom).toHaveText(/%$/);
  const start = await zoom.textContent();
  await map.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom).not.toHaveText(start!);
  await map.getByRole("button", { name: "Reset zoom to 100%" }).click();
  await expect(zoom).toHaveText("100%");
  await map.getByRole("button", { name: "Zoom out" }).click();
  await expect(zoom).toHaveText("83%");
  await map.getByRole("button", { name: "Fit" }).click();
  await expect(map.getByRole("img", { name: /Minimap/ })).toBeVisible();
  expect(await map.locator(".cms-source-map-view__minimap rect").count()).toBeGreaterThan(3);

  const collection = map.locator(".cms-source-map-node[data-kind='collection']");
  await expect(collection).toHaveCount(1);
  await expect(collection).toContainText("entries");
  await expect(map.locator(".cms-source-map-node[data-kind='home'] svg").first()).toBeVisible();

  await collection.getByRole("button").click();
  const details = map.getByRole("complementary", { name: "Page details" });
  await expect(details).toContainText("Collection");
  await expect(details).toContainText("One page per entry");
  await expect(details.getByRole("region", { name: "Bound content" }).getByRole("link").first()).toBeVisible();
  await expect(map.locator(".cms-source-map-view__minimap rect[data-selected='true']")).toHaveCount(1);
});

test("drafted structure changes are copied for an agent and survive a reload", async ({ page, documentReady, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSitemap(page, documentReady);
  await view(page).getByRole("button", { name: /^Map$/ }).click();
  const map = view(page).locator(".cms-source-map");
  await map.getByRole("button", { name: /^About, / }).click();
  const details = map.getByRole("complementary", { name: "Page details" });

  await details.getByRole("button", { name: "Add child page…" }).click();
  const draft = page.getByRole("dialog", { name: "Draft a child page" });
  await draft.getByRole("button", { name: "Add to changes" }).click();
  await expect(draft.getByText("Enter a page title.")).toBeVisible();
  await draft.getByRole("textbox", { name: "Title" }).fill("Careers");
  await draft.getByRole("textbox", { name: /^Slug/ }).fill("careers");
  await draft.getByRole("button", { name: "Add to changes" }).click();
  await expect(draft).toBeHidden();

  await details.getByRole("button", { name: "Move…" }).click();
  const move = page.getByRole("dialog", { name: "Draft a move" });
  await move.getByRole("combobox", { name: "New parent page" }).selectOption("journal-node");
  await move.getByRole("button", { name: "Add to changes" }).click();
  await expect(move).toBeHidden();

  await map.getByRole("button", { name: "Changes (2)" }).click();
  const changes = page.getByRole("dialog", { name: "Changes for an agent" });
  await expect(changes.getByRole("list", { name: "Drafted changes" }).getByRole("listitem")).toHaveText([
    /Add "Careers" under About/, /Move About under Journal/,
  ]);
  await changes.getByRole("button", { name: "Copy changes for an agent" }).click();
  await expect(changes.getByRole("status")).toContainText("Copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const set = JSON.parse(copied.slice(copied.indexOf("{"))) as { format: string; changes: { op: string; route?: string }[] };
  expect(set.format).toBe("zudo-composer/structure-changes-v1");
  expect(set.changes.map((change) => change.op)).toEqual(["add-page", "move-page"]);
  expect(set.changes[1]!.route).toBe("/about");
  await changes.getByRole("button", { name: "Remove change 1" }).click();
  await expect(changes.getByRole("list", { name: "Drafted changes" }).getByRole("listitem")).toHaveCount(1);
  await changes.getByRole("button", { name: "Close" }).click();

  await openSitemap(page, documentReady);
  await expect(view(page).getByRole("button", { name: "Changes for an agent (1)" })).toBeVisible();
});

for (const width of [1280, 768]) {
  test(`the map and details stay inside the viewport at ${width}px`, async ({ page, documentReady }) => {
    await openSitemap(page, documentReady, width);
    if (width < 1050) {
      await view(page).getByRole("button", { name: "Pages", exact: true }).first().click();
      await page.getByRole("dialog", { name: "Page navigation" }).getByRole("button", { name: /^Map$/ }).click();
    } else {
      await view(page).getByRole("button", { name: /^Map$/ }).click();
    }
    const map = view(page).locator(".cms-source-map");
    await map.getByRole("button", { name: /^Services, / }).click();
    const details = map.getByRole("complementary", { name: "Page details" });
    await expect(details.getByRole("heading", { name: "Services" })).toBeVisible();
    const boxes = await map.evaluate((pane) => {
      const rect = (selector: string) => pane.querySelector(selector)!.getBoundingClientRect();
      return { scroll: rect(".cms-source-map-view__scroll"), details: rect(".cms-source-details"), width: window.innerWidth };
    });
    expect(boxes.scroll.width).toBeGreaterThan(300);
    expect(boxes.scroll.height).toBeGreaterThan(250);
    expect(boxes.details.right).toBeLessThanOrEqual(boxes.width + 1);
  });
}

test("the Ctrl+K palette runs Sitemap actions and says why one cannot run", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const palette = page.getByRole("dialog", { name: "Go to" });
  const search = palette.getByRole("searchbox", { name: "Search destinations" });
  const actions = palette.getByRole("list", { name: "Actions" });

  await page.keyboard.press("Control+k");
  await search.fill("fit map");
  await expect(actions.getByRole("button", { name: /Fit map to view/ })).toBeDisabled();
  await expect(actions.getByRole("button", { name: /Fit map to view/ })).toContainText("Switch to the map first.");
  await search.fill("map and page");
  await actions.getByRole("button", { name: /Switch between map and page view/ }).click();
  await expect(palette).toBeHidden();
  await expect(view(page).locator(".cms-source-map")).toBeVisible();

  await page.keyboard.press("Control+k");
  await search.fill("copy changes");
  await expect(actions.getByRole("button", { name: /Copy changes for an agent/ })).toContainText("Draft a structure change first.");
  await search.fill("fit map");
  await expect(actions.getByRole("button", { name: /Fit map to view/ })).toBeEnabled();
  await search.press("Enter");
  await expect(palette).toBeHidden();
  await expect(view(page).locator(".cms-source-map").getByRole("toolbar", { name: "Map view" }).getByRole("status")).toHaveText(/%$/);

  await page.keyboard.press("Control+k");
  await search.fill("drafted structure");
  await actions.getByRole("button", { name: /Open drafted structure changes/ }).click();
  await expect(page.getByRole("dialog", { name: "Changes for an agent" })).toBeVisible();
});

test("color marks highlight pages, survive a reload and notes preview as Markdown", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  await view(page).getByRole("button", { name: /^Map$/ }).click();
  const map = view(page).locator(".cms-source-map");
  await map.getByRole("button", { name: /^About, / }).click();
  const details = map.getByRole("complementary", { name: "Page details" });
  await details.getByRole("group", { name: "Marks on this page" }).getByRole("button", { name: "Content missing" }).click();
  await expect(details.getByRole("group", { name: "Marks on this page" }).getByRole("button", { name: "Content missing" })).toHaveAttribute("aria-pressed", "true");
  await expect(map.getByRole("button", { name: /^About, .*marked Content missing$/ })).toBeVisible();
  const legend = map.getByRole("group", { name: "Marks", exact: true });
  await legend.getByRole("button", { name: "Content missing, 1 page" }).click();
  await expect(map.locator(".cms-source-map-node[data-dimmed='true']")).toHaveCount(await map.locator(".cms-source-map-node").count() - 1);
  await legend.getByRole("button", { name: "Content missing, 1 page" }).click();
  await expect(map.locator(".cms-source-map-node[data-dimmed='true']")).toHaveCount(0);

  await details.getByRole("button", { name: "Add note…" }).click();
  const note = page.getByRole("dialog", { name: "Draft a note" });
  await note.getByRole("textbox", { name: /^Note/ }).fill("## Todo\n- [ ] add **team** photo\n- see [guide](https://example.com)");
  const preview = note.getByRole("region", { name: "Note preview" });
  await expect(preview.getByRole("listitem")).toHaveCount(2);
  await expect(preview.locator("strong")).toHaveText("team");
  await expect(preview.getByRole("link", { name: "guide" })).toHaveAttribute("rel", "noopener noreferrer");
  await note.getByRole("button", { name: "Add to changes" }).click();

  await openSitemap(page, documentReady);
  await view(page).getByRole("button", { name: /^Map$/ }).click();
  await expect(map.getByRole("button", { name: /^About, .*marked Content missing$/ })).toBeVisible();
  await map.getByRole("button", { name: /^Changes \(/ }).click();
  await expect(page.getByRole("dialog", { name: "Changes for an agent" }).getByRole("textbox", { name: "Text for the agent" })).toHaveValue(/"marks": \[\s*"Content missing"/);
});
