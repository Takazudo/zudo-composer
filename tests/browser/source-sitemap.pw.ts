/**
 * The Sitemap: the filtered page list, the map that is dragged, scrolled and
 * zoomed like any map, what a review leaves on it (marks, notes, requests, since
 * pages are set in source code), and a page's Metadata and Structure.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { test, type DocumentReady } from "./host-test";
import { livePage, middle, openStudio, rail, title } from "./studio";

const map = (page: Page) => middle(page).getByRole("group", { name: /^Map of pages\./ });
const node = (page: Page, path: string) => map(page).locator(`[data-page="${path}"]`);
const details = (page: Page) => page.getByRole("complementary", { name: "Page details" });
const percent = (page: Page) => middle(page).getByRole("group", { name: "Zoom" }).getByRole("button", { name: /%/ });

async function openMap(page: Page, documentReady: DocumentReady, width = 1280): Promise<void> {
  await openStudio(page, documentReady, "/sitemapper", { width, opens: "Home" });
  if (width < 1050) await page.getByRole("button", { name: "Open navigation" }).click();
  await rail(page).getByRole("button", { name: "Map", exact: true }).click();
  await expect(node(page, "/about")).toBeVisible();
}

const place = async (target: Locator) => {
  const { x, y } = (await target.boundingBox())!;
  return { x: Math.round(x), y: Math.round(y) };
};

test("the filter narrows the page list, and says when nothing is left", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { opens: "Home" });
  const filter = rail(page).getByRole("searchbox", { name: "Filter pages" });
  await filter.fill("small loops");
  await expect(rail(page).getByRole("link", { name: "Review in small loops" })).toBeVisible();
  await expect(rail(page).getByRole("link", { name: "About" })).toHaveCount(0);
  await filter.fill("no such page");
  await expect(rail(page).getByText("No matching pages")).toBeVisible();
  await filter.fill("");
  await expect(rail(page).getByRole("link", { name: "About" })).toBeVisible();
});

test("dragging anywhere on the map moves the whole map, and opens nothing", async ({ page, documentReady }) => {
  await openMap(page, documentReady);
  const address = page.url();
  const before = { about: await place(node(page, "/about")), journal: await place(node(page, "/journal")) };
  const drag = async (from: { x: number; y: number }, by: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
    await page.mouse.up();
  };
  const surface = (await map(page).boundingBox())!;
  await drag({ x: surface.x + 20, y: surface.y + surface.height - 90 }, { x: 70, y: -45 });
  await expect.poll(() => place(node(page, "/about"))).toEqual({ x: before.about.x + 70, y: before.about.y - 45 });
  expect(await place(node(page, "/journal"))).toEqual({ x: before.journal.x + 70, y: before.journal.y - 45 });

  // A drag that starts on a page is still a drag of the map.
  await drag({ x: before.about.x + 100, y: before.about.y - 25 }, { x: -40, y: 30 });
  await expect.poll(() => place(node(page, "/about"))).toEqual({ x: before.about.x + 30, y: before.about.y - 15 });
  expect(page.url()).toBe(address);
  await node(page, "/about").getByRole("link").click();
  await expect(title(page)).toHaveText("About");
  await expect(middle(page).getByRole("tab", { name: "Content" })).toHaveAttribute("aria-selected", "true");
});

test("the wheel scrolls the map, Ctrl and the wheel zoom it, and the keyboard does both", async ({ page, documentReady }) => {
  await openMap(page, documentReady);
  const start = await place(node(page, "/about"));
  const fitted = await percent(page).textContent();
  const surface = (await map(page).boundingBox())!;
  await page.mouse.move(surface.x + surface.width / 2, surface.y + surface.height / 2);
  await page.mouse.wheel(30, 60);
  await expect.poll(() => place(node(page, "/about"))).toEqual({ x: start.x - 30, y: start.y - 60 });
  expect(await percent(page).textContent()).toBe(fitted);

  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(() => percent(page).textContent().then((text) => parseInt(text!, 10))).toBeGreaterThan(parseInt(fitted!, 10));

  await map(page).focus();
  await page.keyboard.press("0");
  await expect(percent(page)).toHaveText(fitted!);
  await expect.poll(() => place(node(page, "/about"))).toEqual(start);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await place(node(page, "/about"))).x).toBeLessThan(start.x);
  await page.keyboard.press("+");
  await expect(percent(page)).not.toHaveText(fitted!);
});

test("fingers move and pinch the map", async ({ page, documentReady }) => {
  await openMap(page, documentReady);
  const start = await place(node(page, "/about"));
  const fitted = parseInt((await percent(page).textContent())!, 10);
  const surface = (await map(page).boundingBox())!;
  const middleOf = { x: surface.x + surface.width / 2, y: surface.y + surface.height / 2 };
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: { x: number; y: number }[]) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((point, id) => ({ ...point, id })) });

  await touch("touchStart", middleOf);
  for (const step of [20, 40, 60]) await touch("touchMove", { x: middleOf.x + step, y: middleOf.y });
  await touch("touchEnd");
  await expect.poll(async () => (await place(node(page, "/about"))).x).toBe(start.x + 60);

  const apart = (gap: number) => [{ x: middleOf.x - gap, y: middleOf.y }, { x: middleOf.x + gap, y: middleOf.y }];
  await touch("touchStart", ...apart(50));
  for (const gap of [60, 80, 100]) await touch("touchMove", ...apart(gap));
  await touch("touchEnd");
  await expect.poll(() => percent(page).textContent().then((text) => parseInt(text!, 10))).toBeGreaterThan(fitted);
});

test("the small map appears once part of the map is out of view, and branches fold", async ({ page, documentReady }) => {
  await openMap(page, documentReady);
  const small = middle(page).locator(".cms-minimap");
  await expect(small).toHaveCount(0);
  const zoom = middle(page).getByRole("group", { name: "Zoom" });
  for (let press = 0; press < 5; press += 1) await zoom.getByRole("button", { name: "Zoom in" }).click();
  await expect(small).toBeVisible();
  await zoom.getByRole("button", { name: "Fit to view", exact: true }).click();
  await expect(small).toHaveCount(0);

  await map(page).getByRole("button", { name: "Fold the pages under Journal" }).click();
  await expect(node(page, "/journal/review-in-small-loops")).toHaveCount(0);
  await expect(node(page, "/journal").getByRole("button", { name: "Show the 3 pages under Journal" })).toBeVisible();
  await middle(page).getByRole("button", { name: "Map options" }).click();
  await page.getByRole("menuitem", { name: "Unfold all branches" }).click();
  await expect(node(page, "/journal/review-in-small-loops")).toBeVisible();
});

test("requested changes are copied for whoever maintains the code, and survive a reload", async ({ page, documentReady, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openMap(page, documentReady);
  await middle(page).getByRole("button", { name: "Page details" }).click();
  await node(page, "/about").getByRole("link").click();
  await expect(details(page).getByRole("heading", { name: "About" })).toBeVisible();

  await details(page).getByRole("button", { name: "Add a page under this…" }).click();
  const added = page.getByRole("dialog", { name: "Request a new page" });
  await added.getByRole("button", { name: "Add to requests" }).click();
  await expect(added.getByRole("alert")).toBeVisible();
  await added.getByRole("textbox", { name: "Title" }).fill("Careers");
  await added.getByRole("textbox", { name: "Slug" }).fill("careers");
  await added.getByRole("button", { name: "Add to requests" }).click();
  await expect(added).toBeHidden();

  await details(page).getByRole("button", { name: "Move…" }).click();
  const moved = page.getByRole("dialog", { name: "Request a move" });
  await moved.getByRole("combobox", { name: "New place under" }).selectOption("journal-node");
  await moved.getByRole("button", { name: "Add to requests" }).click();
  await expect(moved).toBeHidden();

  await middle(page).getByRole("button", { name: "Requests 2" }).click();
  const requests = page.getByRole("dialog", { name: "Requested changes" });
  await expect(requests.getByRole("listitem")).toHaveText([/Add “Careers” under About/, /Move About under Journal/]);
  await requests.getByRole("button", { name: "Copy requests" }).click();
  await expect(requests.getByRole("status")).toContainText("Copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const set = JSON.parse(copied.slice(copied.indexOf("{"))) as { format: string; changes: { op: string; route?: string }[] };
  expect(set.format).toBe("zudo-composer/structure-changes-v1");
  expect(set.changes.map((change) => change.op)).toEqual(["add-page", "move-page"]);
  expect(set.changes[1]!.route).toBe("/about");
  await requests.getByRole("button", { name: "Remove request 1" }).click();
  await expect(requests.getByRole("listitem")).toHaveCount(1);

  await openMap(page, documentReady);
  await expect(middle(page).getByRole("button", { name: "Requests 1" })).toBeVisible();
});

test("marks survive a reload, light up their pages, and a note previews as Markdown", async ({ page, documentReady }) => {
  await openMap(page, documentReady);
  await middle(page).getByRole("button", { name: "Page details" }).click();
  await node(page, "/about").getByRole("link").click();
  await details(page).getByRole("group", { name: "Marks on this page" }).getByRole("button", { name: "Content missing" }).click();
  await expect(node(page, "/about").getByRole("img", { name: "Content missing" })).toBeVisible();

  await details(page).getByRole("button", { name: "Leave a note…" }).click();
  const note = page.getByRole("dialog", { name: "Leave a note" });
  await note.getByRole("textbox", { name: "Note" }).fill("## Todo\n- [ ] add **team** photo\n- see [guide](https://example.com)");
  const preview = note.getByRole("region", { name: "Note preview" });
  await expect(preview.getByRole("listitem")).toHaveCount(2);
  await expect(preview.locator("strong")).toHaveText("team");
  await expect(preview.getByRole("link", { name: "guide" })).toHaveAttribute("rel", "noopener noreferrer");
  await note.getByRole("button", { name: "Add to requests" }).click();

  await openMap(page, documentReady);
  await expect(node(page, "/about").getByRole("img", { name: "Content missing" })).toBeVisible();
  await middle(page).getByRole("button", { name: "Map options" }).click();
  await page.getByRole("menuitem", { name: "Highlight a mark" }).click();
  await page.getByRole("menuitemradio", { name: /^Content missing/ }).click();
  await expect(map(page).locator(".cms-map-page--dim")).toHaveCount(await map(page).locator("[data-page]").count() - 1);
  await middle(page).getByRole("button", { name: "Requests 1" }).click();
  await expect(page.getByRole("textbox", { name: "Text to hand over" })).toHaveValue(/"marks": \[\s*"Content missing"/);
});

for (const width of [1280, 768]) {
  test(`the map and the page details share the window at ${width}px`, async ({ page, documentReady }) => {
    await openMap(page, documentReady, width);
    await middle(page).getByRole("button", { name: "Page details" }).click();
    await node(page, "/services").getByRole("link").click();
    await expect(details(page).getByRole("heading", { name: "Services" })).toBeVisible();
    const surface = (await map(page).boundingBox())!;
    const panel = (await details(page).boundingBox())!;
    expect(surface.width).toBeGreaterThan(300);
    expect(surface.height).toBeGreaterThan(250);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("search runs the map's actions and says why one cannot run", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { opens: "Home" });
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Home");
  const search = page.getByRole("dialog", { name: "Search Sample Studio" });
  const run = async (text: string, action: RegExp) => {
    await page.keyboard.press("Control+k");
    await search.getByRole("searchbox").fill(text);
    await search.getByRole("button", { name: action }).click();
    await expect(search).toBeHidden();
  };
  await run("map and page", /^Switch between map and page view/);
  await expect(node(page, "/about")).toBeVisible();
  const fitted = await percent(page).textContent();
  await middle(page).getByRole("button", { name: "Zoom in" }).click();
  await expect(percent(page)).not.toHaveText(fitted!);
  await run("fit map", /^Fit map to view/);
  await expect(percent(page)).toHaveText(fitted!);

  await page.keyboard.press("Control+k");
  await search.getByRole("searchbox").fill("copy requested");
  await expect(search.getByRole("button", { name: /^Copy requested changes/ })).toBeDisabled();
  await expect(search.getByRole("button", { name: /^Copy requested changes/ })).toContainText("Request a change first.");
  await search.getByRole("searchbox").fill("open requested");
  await search.getByRole("button", { name: /^Open requested changes/ }).click();
  await expect(page.getByRole("dialog", { name: "Requested changes" })).toBeVisible();
});

test("a page's metadata is typed beside the cards it changes, and saved as a draft", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { width: 1440, height: 900, opens: "Home" });
  await rail(page).getByRole("link", { name: "Services" }).click();
  await middle(page).getByRole("tab", { name: "Metadata" }).click();
  const description = middle(page).getByRole("textbox", { name: "Description", exact: true });
  const published = await description.inputValue();
  const cards = page.getByRole("region", { name: "Metadata preview" });
  await expect(cards).toContainText(published);
  await description.fill("Small sessions with clear next steps.");
  await expect(cards).toContainText("Small sessions with clear next steps.");
  await expect(rail(page).getByRole("button", { name: "Local drafts 1" })).toBeVisible();
  await middle(page).getByRole("button", { name: "Save draft" }).click();
  await expect(middle(page).getByRole("button", { name: "Save draft" })).toBeDisabled();

  await openStudio(page, documentReady, page.url(), { width: 1440, height: 900, opens: "Services" });
  await expect(description).toHaveValue("Small sessions with clear next steps.");
  await cards.getByRole("button", { name: "Original" }).click();
  await expect(cards).toContainText(published);
});

test("Structure names the parts of a page and points at one in the preview", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { opens: "Home" });
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Home");
  await middle(page).getByRole("tab", { name: /^Structure/ }).click();
  const structure = middle(page).getByRole("tabpanel", { name: /^Structure/ });
  await expect(structure.getByText("Managed in source code")).toBeVisible();
  const hero = structure.locator("details").first();
  await hero.locator("summary").click();
  await hero.getByRole("button", { name: "Locate in preview" }).click();
  await expect(livePage(page).locator("[data-zc-spot]")).toHaveCount(1);
  await expect(livePage(page).locator("[data-zc-spot]")).toHaveCount(0);
  await expect(structure.getByRole("textbox")).toHaveCount(0);
});
