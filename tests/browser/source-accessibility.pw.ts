/**
 * What opens over the screens, and the screens the design does not draw, read
 * by axe in both themes. The other screens are read where
 * `source-design.pw.ts` measures them.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./accessibility";
import { test } from "./host-test";
import { assetDetails, middle, openStudio, rail } from "./studio";

const SITEMAP = "/sitemapper?provider=sitemap-filesystem&sitemap=sample-studio-sitemap";
const ARTICLES = "/content?provider=content-filesystem&model=journal-articles";
const PORTRAIT = "/assets?provider=asset-files&asset=assets-73126e8e-0797-47b4-b609-d260e231f234";

type Step = readonly [name: string, open: (page: Page) => Promise<void>, shows: (page: Page) => Locator];

const press = (name: string) => (page: Page) => page.getByRole("button", { name, exact: true }).click();
const dialog = (name: string | RegExp) => (page: Page) => page.getByRole("dialog", { name, exact: true });
const menu = (name: string) => (page: Page) => page.getByRole("menu", { name, exact: true });

const PLACES: Readonly<Record<string, { path: string; steps: readonly Step[] }>> = {
  "a page": { path: `${SITEMAP}&page=journal-node`, steps: [
    ["the guide", press("Help"), dialog("Guide")],
    ["the drafts", (page) => rail(page).getByRole("button", { name: /^Local drafts/ }).click(), dialog("Local drafts")],
  ] },
  "the page's metadata": { path: `${SITEMAP}&page=journal-node&view=metadata`, steps: [
    ["its template", (page) => page.getByTitle("View template rules").click(), dialog(/template$/)],
  ] },
  "the map": { path: `${SITEMAP}&page=journal-node&view=map`, steps: [
    ["the map's options", press("Map options"), menu("Map options")],
    ["the marks", async (page) => { await press("Map options")(page); await page.getByRole("menuitem", { name: "Edit mark labels…" }).click(); }, dialog("Mark labels")],
    ["the requests", async (page) => { await press("Map options")(page); await page.getByRole("menuitem", { name: "Requested changes…" }).click(); }, dialog("Requested changes")],
    ["a page's details", press("Page details"), (page) => page.getByRole("complementary", { name: "Page details" })],
  ] },
  "a list": { path: ARTICLES, steps: [
    ["the order of the types", press("Sidebar order"), dialog("Sidebar order")],
    ["the place of a type", press("Move Journal articles"), dialog("Move content type")],
    ["the list's options", press("List options and field definitions"), dialog("List options")],
  ] },
  "an entry": { path: `${ARTICLES}&entry=article-small-loops`, steps: [
    ["its fields", press("Fields"), dialog("Journal articles")],
    ["its relationships", press("Relationships"), dialog("Relationships")],
    ["its values", press("Raw"), dialog("Entry values")],
    ["its versions", press("History"), dialog("History")],
    ["its other actions", press("More"), menu("More actions")],
  ] },
  "a file": { path: PORTRAIT, steps: [
    ["the file itself", (page) => assetDetails(page).getByTitle("View file").click(), dialog(/./)],
    ["its details", press("Edit file details"), dialog("Edit file details")],
    ["its other actions", press("More file actions"), menu("More file actions")],
    ["a new folder", press("New folder"), dialog("New folder")],
  ] },
  "the compositions": { path: "/composer", steps: [["the open page", async () => {}, middle]] },
  "the content rules": { path: "/mapping", steps: [["the open rule", async () => {}, middle]] },
};

for (const [place, { path, steps }] of Object.entries(PLACES)) {
  test(`axe finds nothing in what opens on ${place}`, async ({ page, documentReady }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await openStudio(page, documentReady, path, { width: 1440, height: 900 });
    for (const [name, open, shows] of steps) {
      await open(page);
      await expect(shows(page)).toBeVisible();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expectAccessible(page, `${name}, ${colorScheme}`);
      }
      await page.keyboard.press("Escape");
    }
  });
}
