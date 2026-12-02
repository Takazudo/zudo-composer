// Mapping browser coverage: focused Mapping evaluation and drift repair, plus
// the direct-preview isolation that the Mapping preview iframe depends on.
// Content-owned coverage lives in `content.pw.ts`.
import { test } from "./host-test";
import { expect, type Locator, type Page, type Response } from "@playwright/test";
import { watchRuntimeFailures } from "../runtime-failures";

const JOURNAL_MAPPING = "/mapping?provider=mapping-filesystem&mapping=journal-entry-mapping";

async function selectOptionMatching(select: Locator, label: RegExp) {
  const value = await select.locator("option").filter({ hasText: label }).first().getAttribute("value");
  expect(value).not.toBeNull();
  await select.selectOption(value!);
}

/** Re-pick one side of the Mapping through its toolbar picker dialog. */
async function pick(page: Page, trigger: RegExp, dialogName: string, record: string) {
  await page.getByRole("button", { name: trigger }).click();
  const dialog = page.getByRole("dialog", { name: dialogName });
  await dialog.getByRole("button", { name: `Select ${record}`, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Binding rows whose status chip reports a broken definition. */
function blockedRows(page: Page): Locator {
  return page.locator('.cms-mapping-status[data-status="blocked"]');
}

test("provider-qualified Journal Mapping evaluates each seeded Entry", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  await documentReady({
    id: "mapping-30", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/mapping", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("row").filter({ hasText: "Journal entry mapping" })).toContainText("Journal articles", { timeout: remainingMs() });
      await expect(page.getByRole("row").filter({ hasText: "Journal entry mapping" })).toContainText("Journal entry page", { timeout: remainingMs() });
      await expect(page.getByRole("row").filter({ hasText: "Journal entry mapping" }).getByText("Ready", { exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });

  // The library row is a real deep link, so opening a Mapping is a navigation.
  const row = page.getByRole("row").filter({ hasText: "Journal entry mapping" });
  await expect(row).toContainText("Journal articles");
  await expect(row).toContainText("Journal entry page");
  await expect(row.getByText("Ready", { exact: true })).toBeVisible();
  await row.getByRole("link", { name: "Journal entry mapping" }).click();
  await expect(page).toHaveURL(new RegExp(`${JOURNAL_MAPPING.replace("?", "\\?")}$`));

  // One row per binding, and nothing broken.
  await expect(page.locator(".cms-mapping-status")).toHaveCount(4);
  await expect(page.locator('.cms-mapping-status[data-status="ready"]')).toHaveCount(4);
  await expect(page.locator(".cms-table__detail-row")).toHaveCount(0);

  const entry = page.getByRole("combobox", { name: "Sample Entry" });
  await selectOptionMatching(entry, /Start with the question.*article-first-question/);
  const frame = page.frameLocator('iframe[title="Resolved Mapping preview"]');
  await expect(frame.getByRole("heading", { name: "Start with the question", exact: true })).toBeVisible();
  await expect(frame.getByText("Begin with purpose", { exact: true })).toBeVisible();

  // Test reports into the Diagnostics tab; there is no Mapping test modal.
  const diagnostics = page.getByRole("tab", { name: /^Diagnostics/ });
  await expect(diagnostics).toHaveAttribute("aria-selected", "false");
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(diagnostics).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Inspector" }).getByText("No diagnostics")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Mapping test" })).toHaveCount(0);

  expect(failures).toEqual([]);
});

test("collection query settings and ordered pins survive a Mapping reload", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  await documentReady({
    id: "mapping-64", kind: "goto",
    transition: ({ remainingMs }) => page.goto(JOURNAL_MAPPING, { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("combobox", { name: "Mapping mode" })).toHaveValue("collection", { timeout: remainingMs() });
      await expect(page.getByText("Effective records", { exact: true })).toBeVisible({ timeout: remainingMs() });
      await expect(page.locator(".cms-mapping-query__result li")).toHaveCount(3, { timeout: remainingMs() });
    },
    settle: "shell",
  });

  await expect(page.getByRole("combobox", { name: "Mapping mode" })).toHaveValue("collection");
  await expect(page.getByText("Effective records", { exact: true })).toBeVisible();
  await expect(page.locator(".cms-mapping-query__result li")).toHaveCount(3);

  await page.getByRole("button", { name: "Choose" }).click();
  const pins = page.getByRole("dialog", { name: "Choose ordered pins" });
  const firstPin = pins.getByRole("checkbox").first();
  // This is deliberately an ordinary pointer-backed check, not a forced DOM
  // mutation: the decorative box must never intercept the native input.
  await firstPin.check();
  await expect(firstPin).toBeChecked();
  await pins.getByRole("button", { name: "Save pins" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".cms-topbar__status")).toHaveAttribute("data-state", "saved");
  await documentReady({
    id: "mapping-80", kind: "reload",
    transition: ({ remainingMs }) => page.reload({ timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.locator(".cms-mapping-query__pins li").first()).toContainText("article-", { timeout: remainingMs() });
    },
    settle: "shell",
  });

  await expect(page.locator(".cms-mapping-query__pins li").first()).toContainText("article-");
  await expect(page.locator(".cms-mapping-query__result li")).toHaveCount(3);
  expect(failures).toEqual([]);
});

test("focused Mapping source and target drift remains visible and can be repaired", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  await documentReady({
    id: "mapping-89", kind: "goto",
    transition: ({ remainingMs }) => page.goto(JOURNAL_MAPPING, { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("textbox", { name: "Mapping name" })).toHaveValue("Journal entry mapping", { timeout: remainingMs() });
    },
    settle: "shell",
  });
  const title = page.getByRole("textbox", { name: "Mapping name" });
  await title.fill("Uncommitted Mapping title");
  await title.press("Escape");
  await expect(title).toHaveValue("Journal entry mapping");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

  // A model with none of these fields: every binding breaks, and every binding
  // keeps the source id it was authored with rather than being dropped.
  await pick(page, /^Content model: /, "Choose a Content model", "About content");
  await expect(blockedRows(page)).toHaveCount(4);
  await expect(page.getByRole("table", { name: "Bindings" })).toContainText("article-heading-field");
  await expect(page.locator(".cms-table__detail-row")).toHaveCount(4);

  await pick(page, /^Content model: /, "Choose a Content model", "Journal articles");
  await expect(blockedRows(page)).toHaveCount(0);

  // The same for the target side.
  await pick(page, /^Composition: /, "Choose a Composition", "About page");
  await expect(blockedRows(page)).toHaveCount(4);
  await expect(page.getByRole("table", { name: "Bindings" })).toContainText("journal-entry-heading.heading");

  await pick(page, /^Composition: /, "Choose a Composition", "Journal entry page");
  await expect(blockedRows(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.getByRole("region", { name: "Inspector" }).getByText("No diagnostics")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect(failures).toEqual([]);
});

test("an unbound target binds from its chip's compatible-source menu", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  await documentReady({
    id: "mapping-118", kind: "goto",
    transition: ({ remainingMs }) => page.goto(JOURNAL_MAPPING, { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("button", { name: /^Bind SectionHeading\.eyebrow/ })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });

  // `SectionHeading.eyebrow` is the one text prop of the heading node that the
  // seeded Mapping leaves alone.
  const chip = page.getByRole("button", { name: /^Bind SectionHeading\.eyebrow/ });
  await expect(chip).toBeVisible();
  await chip.click();

  const menu = page.getByRole("menu", { name: "Bind SectionHeading.eyebrow to…" });
  // A text prop keeps all five string-producing fields and additionally
  // offers the read-only selected Entry identity. No field disappeared.
  await expect(menu.getByRole("menuitem")).toHaveCount(6);
  for (const label of ["Heading", "Introduction", "Published on", "Body", "Slug"]) {
    await expect(menu.getByRole("menuitem").filter({ has: page.getByText(label, { exact: true }) })).toHaveCount(1);
  }
  await expect(menu.getByRole("menuitem").filter({ hasText: "Entry identity" })).toContainText("Selected record ID · text");
  await menu.getByRole("menuitem").filter({ hasText: "Slug" }).click();

  await expect(page.locator(".cms-mapping-status")).toHaveCount(5);
  await expect(page.locator('.cms-mapping-status[data-status="ready"]')).toHaveCount(5);
  await expect(chip).toHaveCount(0);

  // Preserve the field-binding proof above, then exercise the metadata branch
  // on the same target through ordinary UI actions.
  await page.getByRole("button", { name: "Binding actions for Slug → SectionHeading.eyebrow", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove binding", exact: true }).click();
  await expect(page.locator(".cms-mapping-status")).toHaveCount(4);
  await chip.click();
  await menu.getByRole("menuitem").filter({ hasText: "Entry identity" }).click();
  const identityRow = page.getByRole("table", { name: "Bindings" }).getByRole("row").filter({ hasText: "Read-only record metadata" });
  await expect(identityRow).toHaveCount(1);
  await expect(identityRow).toContainText("Entry identity · unchanged");
  await expect(identityRow.getByRole("combobox")).toHaveCount(0);
  await expect(page.locator('.cms-mapping-status[data-status="ready"]')).toHaveCount(5);

  // Binding edits use explicit Save. Persist this before changing mode,
  // whose attachment-coordinated mutation deliberately flushes on its own.
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(page.locator(".cms-topbar__status")).toHaveAttribute("data-state", "saved");

  const entry = page.getByRole("combobox", { name: "Sample Entry" });
  const frame = page.frameLocator('iframe[title="Resolved Mapping preview"]');
  // Collection preview intentionally renders every matching entry. Verify
  // each identity there, then use Single mode to prove sample replacement.
  for (const id of ["article-first-question", "article-moving-parts", "article-small-loops"]) {
    await expect(frame.getByText(id, { exact: true })).toHaveCount(1);
  }
  const mode = page.getByRole("combobox", { name: "Mapping mode", exact: true });
  await mode.selectOption("single");
  await selectOptionMatching(entry, /article-first-question/);
  await expect(frame.getByText("article-first-question", { exact: true })).toBeVisible();
  await expect(page.locator(".cms-topbar__status")).toHaveAttribute("data-state", "saved");
  await expect(save).toBeDisabled();
  await documentReady({
    id: "mapping-entry-identity-reload", kind: "reload",
    transition: ({ remainingMs }) => page.reload({ timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(identityRow).toContainText("Entry identity · unchanged", { timeout: remainingMs() });
      await expect(page.locator('.cms-mapping-status[data-status="ready"]')).toHaveCount(5, { timeout: remainingMs() });
    },
    settle: "shell",
  });
  await expect(identityRow.getByRole("combobox")).toHaveCount(0);
  await expect(mode).toHaveValue("single");
  await expect(chip).toHaveCount(0);
  await selectOptionMatching(entry, /article-first-question/);
  await expect(frame.getByText("article-first-question", { exact: true })).toBeVisible();
  await selectOptionMatching(entry, /article-small-loops/);
  await expect(frame.getByText("article-small-loops", { exact: true })).toBeVisible();
  await expect(frame.getByText("article-first-question", { exact: true })).toHaveCount(0);
  expect(failures).toEqual([]);
});

test("direct preview is refreshable and isolated from every host product", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  const responses: Response[] = [];
  page.on("response", (response) => responses.push(response));
  await documentReady({
    id: "mapping-142", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer/preview", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByText("This is the Composer's preview canvas. It only renders inside the Composer.", { exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "none",
  });
  await expect(page.locator("#app")).toBeAttached();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await expect(page.locator(".app-shell, .cms-rail, .cms-topbar, .sg-content-app, .cms-mapping-root, .sg-sitemapper-root")).toHaveCount(0);
  await documentReady({
    id: "mapping-146", kind: "reload",
    transition: ({ remainingMs }) => page.reload({ timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByText("This is the Composer's preview canvas. It only renders inside the Composer.", { exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "none",
  });
  await expect(page.locator("#app")).toBeAttached();
  await expect(page.getByText(/Content authoring|Mappings|Sitemaps/)).toHaveCount(0);
  const previewDocuments = responses.filter((response) => response.request().isNavigationRequest() && new URL(response.url()).pathname === "/composer/preview");
  expect(previewDocuments).toHaveLength(2);
  expect(previewDocuments.every((response) => response.ok())).toBe(true);
  expect(failures).toEqual([]);
});
