/**
 * Editing Content: what is typed shows on the page at once and is written only
 * by "Save draft"; two tabs meet only over the same field; an Entry can be
 * added, unpublished, trashed and restored, but never taken from a page that
 * needs it. Runs serially on its own disposable host: later tests find what the
 * earlier ones saved.
 */

import { expect, type Page } from "@playwright/test";
import { expectAccessible } from "./accessibility";
import { test, type DocumentReady } from "./host-test";
import { livePage, middle, openStudio, rail, title } from "./studio";

const field = (page: Page, name: string) => middle(page).getByRole("textbox", { name, exact: true });
const saveDraft = (page: Page) => middle(page).getByRole("button", { name: "Save draft" });
const state = (page: Page, text: "Published" | "Unsaved" | "Draft saved") => middle(page).getByText(text, { exact: true });

const openEntry = (page: Page, documentReady: DocumentReady, model: string, entry: string) =>
  openStudio(page, documentReady, `/content?${new URLSearchParams({ provider: "content-filesystem", model, entry })}`, { height: 900 });

/** Every write into an Entry carries the key of its operation. */
function watchSaves(page: Page): readonly string[] {
  const saves: string[] = [];
  page.on("request", (request) => {
    const body = request.method() === "POST" ? request.postData() ?? "" : "";
    if (body.includes('"operationKey"')) saves.push(body);
  });
  return saves;
}

/** Wait for the write under the test deadline before checking the resulting UI.
 * Conflict resolution can finish without writing, so it checks the dialog directly. */
async function saveAndExpectDraft(page: Page): Promise<void> {
  const [response] = await Promise.all([
    page.waitForResponse((reply) => reply.request().headers()["x-zudo-composer-operation"] === "editorial-save"),
    saveDraft(page).click(),
  ]);
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ ok: true, result: { ok: true } });
  await expect(state(page, "Draft saved")).toBeVisible();
}

/** The number of the newest saved version. */
async function newestVersion(page: Page): Promise<number> {
  await middle(page).getByRole("button", { name: "History" }).click();
  const history = page.getByRole("dialog", { name: "History" });
  const newest = parseInt(await history.getByRole("listitem").first().innerText(), 10);
  await history.getByRole("button", { name: "Close" }).click();
  return newest;
}

test("typing shows on the page at once, and only Save draft writes, once", async ({ page, documentReady }) => {
  await openEntry(page, documentReady, "home-content", "home-entry");
  const heading = livePage(page).getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Home");
  const live = page.getByRole("region", { name: "Preview", exact: true });
  const published = await field(page, "Heading").inputValue();
  const saves = watchSaves(page);

  await field(page, "Heading").fill("");
  await field(page, "Heading").pressSequentially("Clear work for small teams");
  await expect(livePage(page).getByText("Clear work for small teams")).toBeVisible();
  await expect(state(page, "Unsaved")).toBeVisible();
  await live.getByRole("button", { name: "Original" }).click();
  await expect(livePage(page).getByText(published)).toBeVisible();
  expect(saves).toHaveLength(0);

  await openEntry(page, documentReady, "home-content", "home-entry");
  await expect(field(page, "Heading")).toHaveValue("Clear work for small teams");
  await expect(state(page, "Unsaved")).toBeVisible();
  await expect(rail(page).getByRole("button", { name: "Local drafts 1" })).toBeVisible();
  await saveAndExpectDraft(page);
  await expect(saveDraft(page)).toBeDisabled();
  expect(saves).toHaveLength(1);
  const version = await newestVersion(page);
  await field(page, "Lead").pressSequentially(" And a little more.");
  await saveAndExpectDraft(page);
  expect(saves).toHaveLength(2);
  expect(await newestVersion(page)).toBe(version + 1);
});

test("a click on the page opens the field it shows", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper", { width: 1440, height: 900, opens: "Home" });
  await rail(page).getByRole("link", { name: "Services" }).click();
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Services");
  await page.getByRole("button", { name: "Show editable areas" }).click();
  await livePage(page).getByText(/^We bill a fixed fee per cycle/).click();
  await expect(middle(page).getByRole("button", { name: "Back to content" })).toBeVisible();
  await expect(field(page, "Billing")).toBeFocused();
  await page.goBack();
  await expect(middle(page).getByRole("tab", { name: "Content" })).toHaveAttribute("aria-selected", "true");
  await expect(title(page)).toHaveText("Services");
});

test("on a phone the editor is a sheet over the page it changes", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/sitemapper?provider=sitemap-filesystem&sitemap=sample-studio-sitemap&page=services-node", { width: 390, height: 844, opens: "Services" });
  await page.getByRole("button", { name: "Open preview" }).click();
  const underneath = page.getByRole("button", { name: "Show editable areas" });
  await expect(underneath).toBeVisible();
  await livePage(page).getByText(/^We bill a fixed fee per cycle/).click();
  const sheet = page.getByRole("dialog", { name: "Edit content" });
  const billing = sheet.getByRole("textbox", { name: "Billing", exact: true });
  await expect(billing).toBeFocused();
  await expect(underneath).toBeHidden();
  await expectAccessible(page, "the sheet");
  await billing.fill("One fee for every cycle.");
  await expect(livePage(page).getByText("One fee for every cycle.")).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog", { name: "Discard unsaved changes?" }).getByRole("button", { name: "Discard changes" }).click();
  await expect(sheet).toBeHidden();
  await expect(underneath).toBeVisible();
  await expect(livePage(page).getByText(/^We bill a fixed fee per cycle/)).toBeVisible();
});

test("another author's save only asks something where both changed the same field", async ({ page, context, documentReady }) => {
  await openEntry(page, documentReady, "services-content", "services-entry");
  await field(page, "Heading").fill("How we help");
  // Tabs of one browser share its unsaved edits, so the other author works in a browser of their own.
  const author = await context.browser()!.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1280, height: 900 } });
  const elsewhere = await author.newPage();
  const saveElsewhere = async (model: string, entry: string, name: string, value: string) => {
    await elsewhere.goto(`/content?${new URLSearchParams({ provider: "content-filesystem", model, entry })}`);
    await field(elsewhere, name).fill(value);
    await saveAndExpectDraft(elsewhere);
  };
  await saveElsewhere("about-content", "about-entry", "Heading", "Four people and a kettle");
  await saveAndExpectDraft(page);

  await field(page, "Heading").fill("What we do for you");
  await saveElsewhere("services-content", "services-entry", "Heading", "What we offer");
  await saveDraft(page).click();
  const clash = page.getByRole("dialog", { name: "Changed in two places" });
  await expect(clash.getByRole("radio", { name: /What we do for you/ })).toBeChecked();
  await clash.getByRole("radio", { name: /What we offer/ }).check();
  await clash.getByRole("button", { name: "Save draft" }).click();
  await expect(clash).toBeHidden();
  await expect(field(page, "Heading")).toHaveValue("What we offer");
  await author.close();
});

test("a new entry gets its place in the lists and its own page at once", async ({ page, documentReady }) => {
  await openStudio(page, documentReady, "/content?provider=content-filesystem&model=journal-articles", { height: 900, opens: "Journal articles" });
  await middle(page).getByRole("button", { name: /^Add entry/ }).click();
  await expect(field(page, "Heading")).toBeFocused();
  await field(page, "Heading").fill("Write the ending first");
  await field(page, "Slug").fill("write-the-ending-first");
  await expect(livePage(page).getByText("Write the ending first", { exact: true })).toBeVisible();
  await middle(page).getByRole("button", { name: "All locations" }).click();
  await page.getByRole("dialog", { name: "Where this appears" }).getByRole("button", { name: /Body/ }).click();
  await expect(livePage(page).getByRole("heading", { level: 1 })).toHaveText("Write the ending first");
  await saveAndExpectDraft(page);
  await middle(page).getByRole("button", { name: "Back to content" }).click();
  await expect(middle(page).getByRole("link", { name: /Write the ending first/ })).toBeVisible();
  await expect(rail(page).getByRole("link", { name: /^Journal articles .*4$/ })).toBeVisible();
});

const more = async (page: Page, action: string) => {
  await middle(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: action }).click();
};

test("an entry a page is made from cannot be unpublished", async ({ page, documentReady }) => {
  await openEntry(page, documentReady, "about-content", "about-entry");
  await more(page, "Unpublish…");
  const kept = page.getByRole("dialog", { name: "This entry has to stay" });
  await expect(kept).toContainText("Only a change to the source code can remove it.");
  await kept.getByRole("button", { name: "Close", exact: true }).last().click();
  await more(page, "Unpublish…");
  await expect(kept).toBeVisible();
});

test("an article is unpublished, published again, trashed and restored with its values", async ({ page, documentReady }) => {
  await openEntry(page, documentReady, "journal-articles", "article-small-loops");
  const unpublish = page.getByRole("alertdialog", { name: "Unpublish this entry?" });
  await more(page, "Unpublish…");
  await expect(unpublish).toContainText("Template code that names the entry directly is not checked.");
  await unpublish.getByRole("button", { name: "Unpublish", exact: true }).click();
  await expect(unpublish).toBeHidden();
  await openEntry(page, documentReady, "journal-articles", "article-small-loops");
  await expect(field(page, "Heading")).toHaveValue("Review in small loops");
  await more(page, "Publish again");
  await expect(state(page, "Published")).toBeVisible();
  await expect(page.getByText("No rendered location for this entry")).toHaveCount(0);

  await more(page, "Unpublish…");
  await unpublish.getByRole("button", { name: "Unpublish", exact: true }).click();
  await expect(unpublish).toBeHidden();
  await more(page, "Move to trash…");
  const trash = page.getByRole("alertdialog", { name: /move/i });
  await trash.getByRole("button", { name: /trash$/i }).click();
  await expect(trash).toBeHidden();
  await openStudio(page, documentReady, "/content?provider=content-filesystem&model=journal-articles", { height: 900, opens: "Journal articles" });
  await expect(middle(page).getByRole("link", { name: /Map the moving parts/ })).toBeVisible();
  await expect(middle(page).getByRole("link", { name: /Review in small loops/ })).toHaveCount(0);

  await middle(page).getByRole("button", { name: "List options and field definitions" }).click();
  await page.getByRole("dialog", { name: "List options" }).getByRole("button", { name: /^Trash/ }).click();
  const trashed = page.getByRole("dialog", { name: "Trash · Journal articles" });
  await trashed.getByRole("listitem").filter({ hasText: "Review in small loops" }).getByRole("button", { name: /^Restore/ }).click();
  await expect(middle(page).getByRole("link", { name: /Review in small loops/ })).toBeVisible();
  await openEntry(page, documentReady, "journal-articles", "article-small-loops");
  await expect(field(page, "Heading")).toHaveValue("Review in small loops");
  await expect(field(page, "Introduction")).toHaveValue("Small reviews turn abstract agreement into specific, timely feedback.");
});
