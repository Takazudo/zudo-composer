/**
 * Outline tree — no row moves (epic #156, issue #162).
 *
 * The insert affordance is the whole reason this spec exists. Between every
 * pair of sibling rows sits a container that is 0px high on fine pointers; its hit
 * zone, dashed line, `+` tile and inline editor are all absolutely positioned
 * on the row boundary. That technique is only worth anything if it is true in a
 * real browser, so the proof is the one thing a unit test cannot give:
 * Coarse pointers reserve a dedicated 44px insertion row. The proof compares
 * `getBoundingClientRect()` of every row, before and after hovering a gap and
 * while its inline editor is open.
 *
 * The `.responsive.pw.ts` suffix is load-bearing — `playwright.dev.config.ts`
 * routes it to BOTH the desktop and the coarse project, which is what #162
 * asks for. Renaming the file silently drops the coarse half.
 *
 * The Sitemapper route adopted `OutlineTree` in issue #165, which is what made
 * this spec live. A missing tree now fails: every current host must retain the
 * approved shared outline; absence cannot silently skip its acceptance proof.
 */

import { expectOutlineConnectors } from "../outline-connectors";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { ensureDevWorkspace } from "./workspace-bootstrap";

const TREE = ".cms-tree";
/** Every element that draws a row. Their boxes are the layout contract. */
const ROWS = ".cms-tree-cat__row, .cms-tree-group__header, .cms-tree-leaf-wrap, .cms-tree-add-wrap";
/** A boundary between two siblings — any one of them proves the invariant. */
const GAP = ".cms-tree-insert";
/** The terminal add row of the root category, used only to seed two siblings. */
const ADD_ROW = ".cms-tree-cat > .cms-tree-children > .cms-tree-add-wrap .cms-tree-add";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TreeGeometry {
  tree: Box;
  /** `label` only names the row in a failure message; `box` is the assertion. */
  rows: { label: string; box: Box }[];
  scrollX: number;
  scrollY: number;
}

/**
 * Every row box in one pass, normalized to the tree's origin, plus the tree's
 * own size and page scroll. EditorChrome can move its inner viewport while a
 * pointer enters an absolutely positioned boundary; that is not a tree layout
 * shift. Relative boxes still catch any row, gap, width or height movement.
 */
async function readGeometry(page: Page): Promise<TreeGeometry> {
  return page.evaluate(
    ({ tree: treeSelector, rows: rowSelector }) => {
      const round = (value: number) => Math.round(value * 100) / 100;
      const box = (element: Element): Box => {
        const rect = element.getBoundingClientRect();
        return { x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height) };
      };
      const tree = document.querySelector(treeSelector);
      if (tree === null) throw new Error("The outline tree left the page mid-measurement.");
      const treeBox = box(tree);
      return {
        tree: { ...treeBox, x: 0, y: 0 },
        rows: [...tree.querySelectorAll(rowSelector)].map((row) => {
          const rowBox = box(row);
          return {
            label: (row.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 48),
            box: { ...rowBox, x: round(rowBox.x - treeBox.x), y: round(rowBox.y - treeBox.y) },
          };
        }),
        scrollX: round(window.scrollX),
        scrollY: round(window.scrollY),
      };
    },
    { tree: TREE, rows: ROWS },
  );
}

async function opacityOf(locator: Locator): Promise<number> {
  return Number(await locator.evaluate((element) => getComputedStyle(element).opacity));
}

async function openSitemapper(page: Page, name: string): Promise<void> {
  await ensureDevWorkspace(page);
  await page.goto("/sitemapper");
  await expect(page.getByRole("heading", { name: "Sitemaps", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "New sitemap" }).click();
  const dialog = page.getByRole("dialog", { name: "Create sitemap" });
  await dialog.getByRole("textbox", { name: "Sitemap name" }).fill(name);
  await dialog.getByRole("button", { name: "Create sitemap" }).click();
  // Creating navigates to the record's own URL, so the editor is reached the
  // same way a deep link reaches it.
  await expect(page).toHaveURL(/\/sitemapper\?provider=sitemap-filesystem&sitemap=/);
  await expect(page.getByRole("textbox", { name: "Sitemap name" })).toHaveValue(name);
}

/**
 * A brand-new sitemap holds a single root page, so there is no boundary between
 * siblings to hover yet. The tree's own terminal add row makes two — which also
 * exercises the inline editor against the host's real add command.
 */
async function ensureSiblingGap(page: Page): Promise<Locator> {
  if ((await page.locator(GAP).count()) === 0) {
    for (const title of ["Layout probe alpha", "Layout probe beta"]) {
      // Fixture setup only: the canvas can keep re-centering and reclaiming
      // focus while CI renders its graph. Invoke the existing button handler
      // directly; the later unforced insertion-tile click is the pointer proof.
      const add = page.locator(ADD_ROW).first();
      await add.evaluate((button: HTMLButtonElement) => button.click());
      const input = page.locator(".cms-tree-add-wrap .cms-tree-inline input").first();
      await expect(input).toBeVisible();
      await input.fill(title);
      await input.press("Enter");
      await expect(page.getByRole("treeitem", { name: title })).toBeVisible();
    }
  }
  const gap = page.locator(GAP).first();
  await expect(gap).toBeAttached();
  return gap;
}

test("outline insertion preserves IME input, Escape focus and the exact first sibling index", async ({ page }, info) => {
  await openSitemapper(page, `Exact insertion ${info.project.name}`);
  const pane = page.getByRole("radiogroup", { name: "Pane" });
  if (await pane.isVisible()) await pane.getByRole("radio").first().click();
  const gap = await ensureSiblingGap(page), trigger = gap.locator(".cms-tree-insert__btn");
  await trigger.focus(); await trigger.press("Enter");
  const input = page.locator(".cms-tree-inline input"); await expect(input).toBeFocused();
  await input.fill("未確定"); await input.dispatchEvent("compositionstart", { data: "未確定" });
  await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Escape", code: "Escape", keyCode: 229 });
  // Independently prove compositionstart/end tracking, not only key flags.
  await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: false });
  await input.dispatchEvent("keydown", { key: "Escape", code: "Escape", isComposing: false });
  await expect(input).toHaveValue("未確定"); await expect(input).toBeFocused();
  await input.dispatchEvent("compositionend", { data: "未確定" }); await input.press("Escape");
  await expect(input).toHaveCount(0); await expect(trigger).toBeFocused();
  await trigger.press("Enter"); await input.fill("Exact first sibling"); await input.press("Enter");
  await expect(page.getByRole("treeitem", { name: /^Exact first sibling/ })).toBeVisible();
  await expect(page.locator(".cms-topbar__status")).toContainText("Saved");
  const titles = await page.evaluate(async () => {
    const path = "/src/app/provider-integration.ts";
    const { createProductionProviderIntegration } = await import(path);
    const integration = createProductionProviderIntegration(); await integration.initialization.initialize();
    const record = await integration.sitemapProvider.store.get(new URLSearchParams(location.search).get("sitemap"));
    if (record.status !== "loaded") throw new Error("Inserted Sitemap was not persisted.");
    return record.record.document.root[0].children.map((node: { title: string }) => node.title);
  });
  expect(titles).toEqual(["Exact first sibling", "Layout probe alpha", "Layout probe beta"]);
});

test("no outline row moves when a gap is hovered or its inline editor is open", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const coarseLane = testInfo.project.name === "coarse";

  await openSitemapper(page, `Outline layout probe ${testInfo.project.name}`);

  const tree = page.locator(TREE).first();
  await expect(tree, "The approved Sitemap outline must be present; absence is a regression.").toBeAttached();
  // Below 64rem `EditorChrome` shows one pane at a time behind a "Pane" switch,
  // and the navigator is not the default — so the tree is in the DOM but hidden
  // on the coarse lane. Select the first pane (the navigator) by position rather
  // than by label: the host names its panes freely (Sitemapper calls them
  // Pages / Canvas / Inspect), and this spec covers the component, not the route.
  const paneSwitch = page.getByRole("radiogroup", { name: "Pane" });
  if (await paneSwitch.isVisible().catch(() => false)) {
    await paneSwitch.getByRole("radio").first().click();
  }
  await expect(tree).toBeVisible();

  // A coarse project that is not actually coarse would make the second half of
  // #162's acceptance vacuous, so the lane proves itself before anything else.
  await expect
    .poll(() => page.evaluate(() => window.matchMedia("(pointer: coarse)").matches))
    .toBe(coarseLane);

  // `outline-tree.css` reveals the insertion tile from `@media (hover: hover)`,
  // so that query — not the pointer type — is what the hover half of this test
  // actually depends on. A desktop project running on a browser that reports no
  // hovering pointer cannot reveal the tile at all, and would otherwise fail
  // several steps later as an unexplained invisible element. Assert the
  // capability where it can still be read as a lane fact.
  await expect
    .poll(() => page.evaluate(() => window.matchMedia("(hover: hover)").matches), {
      message: "The desktop project must report a hovering pointer; the tile is revealed from @media (hover: hover).",
    })
    .toBe(!coarseLane);

  const gap = await ensureSiblingGap(page);
  const hit = gap.locator(".cms-tree-insert__hit");
  const tile = gap.locator(".cms-tree-insert__btn");

  await test.step("fine pointers use a boundary; coarse pointers reserve a dedicated insertion row", async () => {
    expect(await gap.evaluate((element) => element.getBoundingClientRect().height)).toBe(coarseLane ? 44 : 0);
    const hitBox = await hit.boundingBox();
    expect(hitBox).not.toBeNull();
    // ±0.55rem on a fine pointer; the full reserved row on a coarse pointer.
    expect(hitBox!.height).toBeGreaterThanOrEqual(coarseLane ? 40 : 16);
    if (coarseLane) {
      const tileBox = await tile.boundingBox();
      expect(tileBox!.height).toBeGreaterThanOrEqual(44);
      expect(tileBox!.width).toBeGreaterThanOrEqual(44);
      const gapBox = await gap.boundingBox();
      expect(tileBox!.y).toBeGreaterThanOrEqual(gapBox!.y);
      expect(tileBox!.y + tileBox!.height).toBeLessThanOrEqual(gapBox!.y + gapBox!.height);
    }
  });

  await hit.scrollIntoViewIfNeeded();
  const baseline = await readGeometry(page);
  await expectOutlineConnectors(tree);
  expect(baseline.rows.length).toBeGreaterThan(1);

  await test.step("hovering the gap reveals the tile and moves nothing", async () => {
    // Fixture setup retains the Create sitemap pointer position while layout
    // and scrolling can put a gap under it. Move outside the gap for rest;
    // leave focus and insertion state intact so either can still fail the poll.
    await page.mouse.move(0, 0);
    // On a coarse pointer the line and tile stay visible at 0.55 instead of
    // waiting for a hover that will never arrive.
    //
    // Polled rather than sampled once, the way the closing assertion of this
    // test already reads the same value: the fixture above closes an inline
    // editor, and the resting opacity is what this step means — not whatever
    // the style engine happens to report in the frame after that.
    if (coarseLane) await expect.poll(() => opacityOf(tile)).toBeGreaterThan(0);
    else await expect.poll(() => opacityOf(tile)).toBe(0);

    // Exercise the expanded hover strip away from the semantic tile at center.
    // No forced action: Playwright must resolve the real hit target. Its
    // actionability scroll is intentionally filtered by tree-relative geometry.
    await hit.hover({ position: { x: 4, y: 4 } });
    await expect.poll(() => opacityOf(tile)).toBeGreaterThan(0);
    expect(await readGeometry(page)).toEqual(baseline);
  });

  await test.step("the open inline editor floats on the boundary and moves nothing", async () => {
    // This remains an ordinary, unforced click: Playwright's actionability
    // check is the browser-level proof that decoration does not intercept it.
    await tile.click();
    const editor = gap.locator(".cms-tree-inline");
    await expect(editor).toBeVisible();
    await expect(gap).toHaveClass(/\bis-active\b/u);
    expect(await editor.evaluate((element) => getComputedStyle(element).position)).toBe("absolute");

    const input = editor.locator("input");
    await expect(input).toBeFocused();
    expect(await readGeometry(page)).toEqual(baseline);

    // A filled editor is wider than an empty one; still nothing may move.
    await expectOutlineConnectors(tree);
    await input.fill("Layout probe insert");
    expect(await readGeometry(page)).toEqual(baseline);

    await input.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(tile).toBeFocused();
    expect(await readGeometry(page)).toEqual(baseline);
  });

  await test.step("the affordance hides again and leaves the rows where they were", async () => {
    await page.mouse.move(0, 0);
    await page.getByRole("treeitem").first().focus();
    if (!coarseLane) await expect.poll(() => opacityOf(tile)).toBe(0);
    expect(await readGeometry(page)).toEqual(baseline);
  });

  await test.step("trunks survive disclosure, hidden metadata and rename", async () => {
    const root = tree.getByRole("treeitem").first();
    await root.press("ArrowLeft");
    await expect(tree.locator(".cms-tree-vline")).toHaveCount(0);
    await expect(root).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(root).toBeFocused();
    await checkBranchFocus(page, tree, root);
    for (const name of ["Show slug", "Show count"]) {
      await tree.getByRole("switch", { name }).press("Space");
    }
    await expect(tree.locator(".cms-tree-slug").first()).toBeHidden();
    await expectOutlineConnectors(tree);
    const row = tree.getByRole("treeitem", { name: /^Layout probe alpha/ });
    await row.press("F2");
    const rename = tree.locator(".cms-tree-rename input");
    await expect(rename).toBeFocused();
    await expectOutlineConnectors(tree);
    await rename.press("Escape");
    await expect(row).toBeFocused();
  });
});

/** Use keyboard.press after initial focus. Locator.press would silently restore lost focus. */
async function checkBranchFocus(page: Page, tree: Locator, parent: Locator) {
  await expect(parent).toHaveAttribute("aria-expanded", "true");
  const branch = tree.getByRole("group", { name: await parent.locator(".cms-tree-title").innerText(), exact: true });
  const child = branch.locator('[role="treeitem"][aria-level="2"]').first();
  await expect(child).toBeVisible();
  const title = await child.locator(".cms-tree-title").innerText();
  const selected = tree.locator('[role="treeitem"][aria-selected="true"] .cms-tree-title');
  const before = await selected.allTextContents();
  await parent.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(parent).toHaveAttribute("aria-expanded", "false");
  await expect(parent).toBeFocused();
  await expect(parent).toHaveAttribute("tabindex", "0");
  await expect(child).toHaveCount(0);
  await expect(branch.locator(".cms-tree-vline")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(parent).toHaveAttribute("aria-expanded", "true");
  await expect(parent).toBeFocused();
  await expect(child.locator(".cms-tree-title")).toHaveText(title);
  await page.keyboard.press("ArrowRight");
  await expect(child).toBeFocused();
  await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1);
  await expect(child).toHaveAttribute("tabindex", "0");
  expect(await selected.allTextContents()).toEqual(before);
  await expectOutlineConnectors(tree);
  await expect(child).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tree.getByRole("treeitem").first()).toBeFocused();
}

async function openNavigator(page: Page, name: string) {
  const tree = page.getByRole("tree", { name, exact: true });
  if (page.viewportSize()!.width < 1024) {
    await page.getByRole("radiogroup", { name: "Pane", exact: true }).getByRole("radio").first().click({ timeout: 30_000 });
  }
  await expect(tree).toBeVisible({ timeout: 30_000 });
  return tree;
}

test("Content rebuilds just the active model and preserves collection and Single elbows", async ({ page }) => {
  test.setTimeout(120_000);
  await ensureDevWorkspace(page);
  await page.goto("/content");
  const tree = await openNavigator(page, "Content");
  const journal = tree.getByRole("treeitem", { name: /^Journal articles/ });
  await journal.click();
  await expect(tree.getByRole("button", { name: "Add entry" })).toBeVisible();
  await expect(tree.locator(".cms-tree-insert")).toHaveCount(0);
  await checkBranchFocus(page, tree, journal);
  const about = tree.getByRole("treeitem", { name: /^About content/ });
  await about.click();
  await expect(about).toHaveAttribute("aria-expanded", "true");
  await expect(tree.getByRole("group")).toHaveCount(1);
  await expect(tree.locator(".cms-tree-add-wrap, .cms-tree-insert")).toHaveCount(0);
  await checkBranchFocus(page, tree, about);
});

test("Composer restores nested structure and keyboard focus without changing selection", async ({ page }) => {
  test.setTimeout(120_000);
  await ensureDevWorkspace(page);
  await page.goto("/composer?provider=files&composition=home-page");
  const tree = await openNavigator(page, "Structure");
  await expect(tree.getByRole("treeitem", { name: /^Hero(?:\s|$)/ })).toBeVisible();
  await checkBranchFocus(page, tree, tree.getByRole("treeitem").first());
});

test("Asset folder branches survive keyboard collapse and a committed rename", async ({ page }, info) => {
  test.setTimeout(120_000);
  await ensureDevWorkspace(page);
  await page.goto("/assets");
  const tree = page.getByRole("tree", { name: "Folder outline" });
  const suffix = info.project.name + "-" + Date.now();
  const create = async (name: string) => {
    await page.getByRole("button", { name: "New folder", exact: true }).click({ timeout: 30_000 });
    const dialog = page.getByRole("dialog", { name: "New folder" });
    await dialog.getByLabel("Folder name").fill(name);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    const item = tree.getByRole("treeitem").filter({ hasText: name });
    await expect(item).toBeVisible();
    return item;
  };
  const parent = await create("Parent " + suffix);
  await parent.click();
  await expect(parent).toHaveAttribute("aria-selected", "true");
  const child = await create("Child " + suffix);
  await expect(child).toHaveAttribute("aria-level", "2");
  await checkBranchFocus(page, tree, parent);
  await child.press("F2");
  const input = tree.locator(".cms-tree-rename input");
  await expect(input).toBeFocused();
  const name = "更新 " + suffix;
  await input.fill(name);
  await page.keyboard.press("Enter");
  const renamed = tree.getByRole("treeitem").filter({ hasText: name });
  await expect(renamed).toBeFocused();
  await expectOutlineConnectors(tree);
  await expect(renamed).toBeFocused();
});
