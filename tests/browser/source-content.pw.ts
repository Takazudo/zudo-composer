/**
 * Content entry lifecycle on the source-authority host (#1030). Entries are
 * data, so authors can unpublish one, but never while the saved project still
 * needs it. Runs serially on its own disposable host: the second test changes
 * an entry's lifecycle.
 */
import { expect, test, type Page } from "@playwright/test";
import { requireHostRoot } from "./isolated-host";

requireHostRoot(process.env);

const heading$ = (page: Page) => page.getByRole("textbox", { name: /^Heading/ });

async function openEntry(page: Page, model: string, entry: string, heading: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/content?${new URLSearchParams({ provider: "content-filesystem", model, entry })}`);
  await expect(heading$(page)).toHaveValue(heading, { timeout: 60_000 });
  return page;
}

async function confirmUnpublish(page: Page, editor: Page) {
  await editor.getByRole("button", { name: "Unpublish…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Unpublish this entry?" });
  await expect(dialog).toContainText("Template code that names the entry directly is not checked.");
  await dialog.getByRole("button", { name: "Unpublish", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("unpublishing is refused while a single-entry page mapping shows the entry", async ({ page }) => {
  const editor = await openEntry(page, "about-content", "about-entry", "A studio built around useful clarity");
  await confirmUnpublish(page, editor);
  await expect(page.getByText('Still used by Mapping "About page mapping". Remove those references in the site source first.')).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(editor.getByRole("button", { name: "Unpublish…" })).toBeVisible({ timeout: 60_000 });
});

test("an unused journal article is unpublished, stays a draft after reload and keeps its values", async ({ page }) => {
  const editor = await openEntry(page, "journal-articles", "article-small-loops", "Review in small loops");
  await confirmUnpublish(page, editor);
  await expect(page.getByText("Entry unpublished. The next release leaves it out.")).toBeVisible({ timeout: 60_000 });
  await expect(editor.getByRole("button", { name: "Unpublish…" })).toHaveCount(0);
  await page.reload();
  await expect(heading$(page)).toHaveValue("Review in small loops", { timeout: 60_000 });
  await expect(editor.getByText("Draft", { exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Unpublish…" })).toHaveCount(0);
});
