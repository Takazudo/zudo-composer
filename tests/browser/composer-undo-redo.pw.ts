import { expectOutlineConnectors } from "../outline-connectors";
import { test } from "./host-test";
import { expect, type Locator } from "@playwright/test";
import { watchRuntimeFailures } from "../runtime-failures";

/**
 * `.cms-tree-acts` is `width: 0; opacity: 0` until its row is hovered or
 * focus-within, so an OutlineTree row action is in the accessibility tree but
 * has no box — Playwright's actionability check waits on it forever. Focus the
 * owning row first; focus-within is deterministic where hover is not.
 */
async function treeRowAction(structure: Locator, action: string): Promise<void> {
  const button = structure.getByRole("button", { name: action, exact: true });
  // The action lives in `.cms-tree-acts`, a SIBLING of the treeitem inside the
  // row — not a descendant, whatever the accessibility tree's nesting suggests.
  // Focusing the button itself is enough: `focus()` runs no actionability check,
  // and it makes the row `:focus-within`, which gives the button its box.
  await button.focus();
  await button.click();
}


test("Composer composes, edits, and recovers through toolbar and canvas history", async ({ page, documentReady }) => {
  test.setTimeout(120_000);
  const failures = watchRuntimeFailures(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await documentReady({
    id: "composer-26",
    kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: ({ remainingMs }) => expect(page.getByRole("heading", { name: "Compositions", exact: true })).toBeVisible({ timeout: remainingMs() }),
    settle: "shell",
  });
  await expect(page.getByRole("heading", { name: "Compositions" })).toBeVisible();
  // A library row's name is the link that opens it.
  await documentReady({
    id: "composer-27",
    kind: "route-action",
    transition: ({ remainingMs }) => page.getByRole("link", { name: "About page", exact: true }).click({ timeout: remainingMs() }),
    ready: ({ remainingMs }) => expect(page.frameLocator('iframe[title="Composer preview canvas"]').getByRole("heading", { name: "Static about heading", exact: true })).toBeVisible({ timeout: remainingMs() }),
    settle: "shell",
  });

  // The editor toolbar has no role of its own, so it is scoped by class: "Undo"
  // and "Add component" both also exist inside the canvas iframe and the rails.
  const toolbar = page.locator(".cms-editor__toolbar");
  const undo = toolbar.getByRole("button", { name: "Undo" });
  const redo = toolbar.getByRole("button", { name: "Redo" });
  const mode = toolbar.getByRole("radiogroup", { name: "Composer mode" });
  const structure = page.locator(".cms-editor__region--nav");
  const inspector = page.locator(".cms-editor__region--insp");
  const canvas = page.frameLocator('iframe[title="Composer preview canvas"]');

  await expect(toolbar).toBeVisible();
  await expect(canvas.getByText("Static about heading", { exact: true })).toBeVisible();
  // A fresh controller is at both ends of an empty history stack.
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  // Compose a real provider node through the production chooser.
  await treeRowAction(structure, "Add component to the document");
  const chooser = page.getByRole("dialog", { name: /Add to Main content/i });
  await expect(chooser).toBeVisible();
  await chooser.getByRole("button", { name: "SectionHeading", exact: true }).click();
  await expect(canvas.getByRole("heading", { name: "Our approach", exact: true })).toBeVisible();
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();

  // Toolbar undo/redo must move the composed node itself through the stack.
  await undo.click();
  await expect(canvas.getByRole("heading", { name: "Our approach", exact: true })).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(canvas.getByRole("heading", { name: "Our approach", exact: true })).toBeVisible();
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();

  // An outline row's accessible name is its title then its hint, separated by a
  // space — accname inserts one between the spans even though `textContent`
  // runs them together ("SectionHeadingOur approach"). Verified against a live
  // page: /^SectionHeading Our approach/ matches, /^SectionHeadingOur/ does not.
  const addedRow = structure.getByRole("treeitem", { name: /^SectionHeading Our approach/ });
  await expect(addedRow).toHaveCount(1);
  await addedRow.click();
  await expectOutlineConnectors(structure.getByRole("tree", { name: "Structure" }));

  // Edit a real prop, then prove the toolbar restores and re-applies that value.
  const heading = page.getByRole("textbox", { name: "Heading", exact: true });
  await expect(heading).toHaveValue("Our approach");
  await heading.fill("Toolbar history heading");
  await heading.blur();
  await expect(canvas.getByRole("heading", { name: "Toolbar history heading", exact: true })).toBeVisible();
  await undo.click();
  await expect(canvas.getByRole("heading", { name: "Our approach", exact: true })).toBeVisible();
  await expect(canvas.getByRole("heading", { name: "Toolbar history heading", exact: true })).toHaveCount(0);
  await redo.click();
  await expect(canvas.getByRole("heading", { name: "Toolbar history heading", exact: true })).toBeVisible();

  // A second prop edit is undone and redone from a control focused inside the
  // actual canvas iframe. This is the regression-sensitive relay path.
  const intro = page.getByRole("textbox", { name: "Intro", exact: true });
  await expect(intro).toHaveValue("A short supporting sentence.");
  await intro.fill("Keyboard history intro");
  await intro.blur();
  await expect(canvas.getByText("Keyboard history intro", { exact: true })).toBeVisible();

  const canvasMenu = canvas.getByRole("button", { name: "Open menu for SectionHeading" });
  await canvasMenu.focus();
  await expect(canvasMenu).toBeFocused();
  await page.keyboard.press("Control+z");
  // Wait for the iframe to commit the restored snapshot before asserting the
  // node-menu focus. The keyed node chrome should retain its DOM identity;
  // this synchronization keeps the assertion on the settled render.
  await expect(canvas.getByText("A short supporting sentence.", { exact: true })).toBeVisible();
  await expect(canvasMenu).toBeFocused();
  await expect(canvas.getByText("Keyboard history intro", { exact: true })).toHaveCount(0);
  await expect(redo).toBeEnabled();

  await canvasMenu.focus();
  await expect(canvasMenu).toBeFocused();
  await page.keyboard.press("Control+Shift+z");
  await expect(canvas.getByText("Keyboard history intro", { exact: true })).toBeVisible();

  // The row is named after the heading, which the edits above changed, so
  // `addedRow` no longer matches it — and a count of 0 on that stale locator
  // would pass whether the row was deleted or merely renamed. Track the current
  // name so both this assertion and the undo below mean what they say.
  const renamedRow = structure.getByRole("treeitem", { name: /^SectionHeading Toolbar history heading/ });
  await expect(renamedRow).toHaveCount(1);

  // Removal is a single direct action now that confirmation is retired; its
  // previous document is recoverable from the same history stack.
  await inspector.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(renamedRow).toHaveCount(0);
  await expect(canvas.getByRole("heading", { name: "Toolbar history heading", exact: true })).toHaveCount(0);
  await expect(page.locator("dialog:visible")).toHaveCount(0);

  await undo.click();
  await expect(renamedRow).toHaveCount(1);
  await expect(canvas.getByRole("heading", { name: "Toolbar history heading", exact: true })).toBeVisible();
  await expect(canvas.getByText("Keyboard history intro", { exact: true })).toBeVisible();
  await expect(page.locator("dialog:visible")).toHaveCount(0);

  // Redo reaches the latest stack end; undo is then the only enabled history action.
  await redo.click();
  await expect(renamedRow).toHaveCount(0);
  await expect(redo).toBeDisabled();
  await expect(undo).toBeEnabled();

  // Restore the node so Preview can prove read-only history controls while a
  // real authored component remains visible.
  await undo.click();
  await expect(renamedRow).toHaveCount(1);
  await mode.getByRole("radio", { name: "Preview", exact: true }).click();
  await expect(mode.getByRole("radio", { name: "Preview", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await expect(page.getByText("Preview mode — properties are read-only.", { exact: true })).toBeVisible();
  await expect(structure.getByRole("button", { name: "Add component to the document" })).toHaveCount(0);

  expect(failures).toEqual([]);
});

test("Hero structured actions persist, render, export, and undo structural edits", async ({ page, documentReady }) => {
  test.setTimeout(120_000);
  const failures = watchRuntimeFailures(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await documentReady({
    id: "composer-156",
    kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: ({ remainingMs }) => expect(page.getByRole("heading", { name: "Compositions", exact: true })).toBeVisible({ timeout: remainingMs() }),
    settle: "shell",
  });
  await documentReady({
    id: "composer-157",
    kind: "route-action",
    transition: ({ remainingMs }) => page.getByRole("link", { name: "About page", exact: true }).click({ timeout: remainingMs() }),
    ready: ({ remainingMs }) => expect(page.frameLocator('iframe[title="Composer preview canvas"]').getByRole("heading", { name: "Static about heading", exact: true })).toBeVisible({ timeout: remainingMs() }),
    settle: "shell",
  });
  const structure = page.locator(".cms-editor__region--nav");
  await treeRowAction(structure, "Add component to the document");
  const chooser = page.getByRole("dialog", { name: /Add to Main content/i });
  await chooser.getByRole("button", { name: "Hero", exact: true }).click();

  const toolbar = page.locator(".cms-editor__toolbar");
  const undo = toolbar.getByRole("button", { name: "Undo" });
  const redo = toolbar.getByRole("button", { name: "Redo" });
  const canvas = page.frameLocator('iframe[title="Composer preview canvas"]');
  const hero = canvas.getByRole("region", { name: "Hero" });
  const actions = page.locator('[data-sg-inspector-list="actions"]');
  const first = actions.locator('[data-sg-inspector-list-item="0"]');

  await expect(actions).toBeVisible();
  await first.getByRole("button", { name: "Get started", exact: true }).click();
  await first.getByRole("textbox", { name: "Label", exact: true }).fill("Read docs");
  await first.getByRole("textbox", { name: "Label", exact: true }).blur();
  await first.getByRole("textbox", { name: "URL", exact: true }).fill("/docs");
  await first.getByRole("textbox", { name: "URL", exact: true }).blur();

  await actions.getByRole("button", { name: "Add item", exact: true }).click();
  const second = actions.locator('[data-sg-inspector-list-item="1"]');
  await second.getByRole("textbox", { name: "Label", exact: true }).fill("Contact us");
  await second.getByRole("textbox", { name: "Label", exact: true }).blur();
  await second.getByRole("textbox", { name: "URL", exact: true }).fill("/contact");
  await second.getByRole("textbox", { name: "URL", exact: true }).blur();
  await second.getByRole("button", { name: "Add Variant", exact: true }).click();
  await second.getByRole("combobox", { name: "Variant", exact: true }).selectOption("secondary");

  await expect(hero.getByRole("link")).toHaveText([/^Read docs/, /^Contact us/]);
  await toolbar.getByRole("button", { name: "Export JSX" }).click();
  const exportDialog = page.getByRole("dialog", { name: /Export — About page/i });
  await expect(exportDialog).toContainText("Read docs");
  await expect(exportDialog).toContainText("Contact us");
  await expect(exportDialog).toContainText("secondary");
  await exportDialog.getByRole("button", { name: "Close" }).click();

  await second.getByRole("button", { name: "Move up", exact: true }).click();
  await expect(hero.getByRole("link")).toHaveText([/^Contact us/, /^Read docs/]);
  await undo.click();
  await expect(hero.getByRole("link")).toHaveText([/^Read docs/, /^Contact us/]);
  await redo.click();
  await expect(hero.getByRole("link")).toHaveText([/^Contact us/, /^Read docs/]);

  await actions.locator('[data-sg-inspector-list-item="0"]').getByRole("button", { name: "Remove", exact: true }).click();
  await expect(hero.getByRole("link")).toHaveText([/^Read docs/]);
  await undo.click();
  await expect(hero.getByRole("link")).toHaveText([/^Contact us/, /^Read docs/]);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await documentReady({
    id: "composer-208",
    kind: "reload",
    transition: ({ remainingMs }) => page.reload({ timeout: remainingMs() }),
    ready: ({ remainingMs }) => expect(canvas.getByRole("region", { name: "Hero" }).getByRole("link")).toHaveText([/^Contact us/, /^Read docs/], { timeout: remainingMs() }),
    settle: "shell",
  });
  await expect(canvas.getByRole("region", { name: "Hero" }).getByRole("link")).toHaveText([/^Contact us/, /^Read docs/]);
  expect(failures).toEqual([]);
});
