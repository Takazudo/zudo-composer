/**
 * The read-only source-authority shell on a host whose `styles` entry ships no
 * preflight (`fixtures/source-host/README.md`, #1106, #1107).
 *
 * `scripts/run-host-browser.mjs` builds that host for every spec in this lane.
 * Every other host's pack brings Tailwind preflight, so this is the only lane
 * where the chrome has to stand on its own reset.
 */

import { expect, type Page } from "@playwright/test";
import { test, type DocumentReady } from "./host-test";
import { watchRuntimeFailures } from "../runtime-failures";

async function openSitemap(page: Page, documentReady: DocumentReady, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await documentReady({
    id: `source-shell-sitemapper-${width}`, kind: "goto",
    transition: ({ remainingMs }) => page.goto("/sitemapper", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first())
        .toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
}

test("the chrome's own reset applies without a pack preflight and stays below host layers", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const styles = await page.evaluate(() => {
    const read = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      return getComputedStyle(element);
    };
    const body = read("body");
    const title = read("h1.cms-pane__title");
    // A host layer declared after the chrome reset must beat it.
    const probe = document.createElement("blockquote");
    // A bare paragraph inside the chrome: only a reset removes its UA margin.
    const paragraph = document.createElement("p");
    paragraph.textContent = "Probe";
    const main = document.querySelector("main");
    if (!main) throw new Error("Missing main");
    main.append(probe, paragraph);
    const probeMargin = getComputedStyle(probe).marginTop;
    const paragraphMargin = getComputedStyle(paragraph).marginBlock;
    probe.remove();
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
    return {
      bodyLineHeight: body.lineHeight,
      titleSize: title.fontSize, titleWeight: title.fontWeight, titleMargin: title.marginTop,
      paragraphMargin,
      probeMargin, firstLayer: layers[0], layers: [...new Set(layers)],
    };
  });
  expect(styles.bodyLineHeight).toBe("24px");
  expect(styles.titleSize).toBe("12px");
  expect(styles.titleWeight).toBe("650");
  expect(styles.titleMargin).toBe("0px");
  expect(styles.paragraphMargin).toBe("0px");
  expect(styles.firstLayer).toBe("zc-chrome-preflight");
  expect(styles.layers).toContain("source-host-probe");
  expect(styles.probeMargin).toBe("7px");
});

/** Every row hint and slug is legible (whole, or an ellipsis with room for text) or out of the visual row. */
async function strayMetadata(page: Page): Promise<string[]> {
  return page.locator("main[aria-label='Source structure'] .cms-source-navigation").evaluate((tree) => {
    const stray: string[] = [];
    for (const meta of Array.from(tree.querySelectorAll<HTMLElement>(".cms-tree-hint, .cms-tree-slug"))) {
      const style = getComputedStyle(meta);
      const box = meta.getBoundingClientRect();
      if (style.display === "none" || (style.clipPath === "inset(50%)" && box.width <= 1)) continue;
      const text = box.width - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      if (meta.scrollWidth <= meta.clientWidth) continue;
      if (style.textOverflow === "ellipsis" && text >= 24) continue;
      stray.push(`${meta.className} "${meta.textContent}" ${text.toFixed(1)}px of ${meta.scrollWidth}px`);
    }
    return stray;
  });
}

for (const width of [1280, 1100]) {
  test(`tree hints and slugs never clip to stray glyphs at ${width}px`, async ({ page, documentReady }) => {
    await openSitemap(page, documentReady, width);
    const tree = page.getByRole("main", { name: "Source structure" }).locator(".cms-source-navigation");
    await expect(tree.locator(".cms-tree-hint").first()).toBeAttached();
    expect(await strayMetadata(page)).toEqual([]);
    // Hidden metadata stays in the row's accessible name.
    const about = tree.getByRole("treeitem", { name: /^About/ });
    expect(await about.textContent()).toContain("about");
  });
}

test("the saved page preview keeps Refresh at its intrinsic width beside a status chip", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const view = page.getByRole("main", { name: "Source structure" });
  await view.getByRole("treeitem", { name: /^About/ }).click();
  const preview = view.locator(".cms-source-structure__preview");
  const status = preview.getByRole("status");
  await expect(status).toHaveText("Saved snapshot rendered", { timeout: 20_000 });
  await expect(status).toHaveClass(/\bcms-status\b/);
  await expect(status).toHaveClass(/\bcms-status--ok\b/);
  const refresh = preview.getByRole("button", { name: "Refresh preview", exact: true });
  await expect(refresh).toHaveClass(/\bcms-btn--sm\b/);
  const geometry = await refresh.evaluate((button) => {
    const pane = button.closest(".cms-pane__body");
    const statusElement = button.parentElement?.querySelector("[role='status']");
    if (!pane || !statusElement) throw new Error("Missing preview layout");
    const rect = button.getBoundingClientRect();
    const statusRect = statusElement.getBoundingClientRect();
    return { width: rect.width, scrollWidth: button.scrollWidth, pane: pane.getBoundingClientRect().width,
      sameRow: Math.abs((rect.top + rect.bottom) / 2 - (statusRect.top + statusRect.bottom) / 2) < 4, statusAfter: statusRect.left > rect.right };
  });
  expect(geometry.width).toBeLessThan(geometry.pane / 2);
  expect(Math.abs(geometry.width - geometry.scrollWidth)).toBeLessThan(2.5);
  expect(geometry.sameRow).toBe(true);
  expect(geometry.statusAfter).toBe(true);
});

test("the Compositions view leaves no empty column when no composition is chosen", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-compositions-unchosen", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer?native=1", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("alert")).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const gap = await page.getByRole("main", { name: "Source structure" }).evaluate((main) => {
    const panes = Array.from(main.children).filter((child) => child.getBoundingClientRect().width > 0);
    const last = panes[panes.length - 1];
    if (!last) throw new Error("No panes");
    return main.getBoundingClientRect().right - last.getBoundingClientRect().right;
  });
  expect(gap).toBeLessThanOrEqual(1);
});

test("the Structure tab shows the source-owned placement tree under a read-only banner", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const view = page.getByRole("main", { name: "Source structure" });
  await view.getByRole("treeitem", { name: /^About/ }).click();
  await expect(view.locator(".cms-page-toolbar__route").last()).toHaveText(/^\/.+/);
  await view.getByRole("tab", { name: "Structure", exact: true }).click();
  const region = view.getByRole("region", { name: "Page structure" });
  await expect(region.getByRole("note")).toContainText("Managed in source code");
  const tree = region.getByRole("tree", { name: "Page structure" });
  await expect(tree).toBeVisible();
  const rows = await tree.getByRole("treeitem").allTextContents();
  expect(rows.length).toBeGreaterThan(1);
  expect(rows[0]).toContain("Page");
  const banner = await region.getByRole("note").evaluate((note) => {
    const style = getComputedStyle(note);
    return { display: style.display, border: style.borderTopWidth, radius: style.borderTopLeftRadius };
  });
  expect(banner).toEqual({ display: "flex", border: "1px", radius: "8px" });
});

test("the Map button swaps the page view for a read-only visual sitemap", async ({ page, documentReady }) => {
  await openSitemap(page, documentReady);
  const view = page.getByRole("main", { name: "Source structure" });
  const toggle = view.getByRole("button", { name: /^Map$/ });
  await toggle.click();
  const map = view.locator(".cms-source-map");
  await expect(map).toBeVisible();
  await expect(view.locator(".cms-source-structure__page")).toBeHidden();
  await expect(map).toContainText("Read only");
  const nodes = map.locator(".cms-source-map-node");
  await expect(nodes.first()).toBeVisible();
  expect(await nodes.count()).toBeGreaterThan(2);
  const geometry = await map.evaluate((pane) => {
    const scroll = pane.querySelector(".cms-source-map-view__scroll")!.getBoundingClientRect();
    return { width: scroll.width, height: scroll.height };
  });
  expect(geometry.width).toBeGreaterThan(400);
  expect(geometry.height).toBeGreaterThan(300);
  await map.getByRole("button", { name: /^About, / }).click();
  const details = map.getByRole("complementary", { name: "Page details" });
  await expect(details.getByRole("heading", { name: "About" })).toBeVisible();
  await details.getByRole("button", { name: "Open page" }).click();
  await expect(view.locator(".cms-source-structure__page")).toBeVisible();
  await expect(view.locator(".cms-source-structure__page h2")).toHaveText(/About/);
});

test("Compositions lists pages and shows the chosen page's composition beside its preview", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-compositions-pages", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first()).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const view = page.getByRole("main", { name: "Source structure" });
  await expect(view.getByRole("tree", { name: "Compositions" }).getByRole("treeitem", { name: /^About/ })).toBeVisible();
  await view.getByRole("tree", { name: "Compositions" }).getByRole("treeitem", { name: /^About/ }).click();
  const pane = view.locator(".cms-composition-page");
  await expect(pane.locator("h2")).toHaveText(/About/);
  await expect(pane.getByRole("note")).toContainText("Managed in source code");
  expect(await pane.getByRole("tree", { name: "Page composition" }).getByRole("treeitem").count()).toBeGreaterThan(1);
  await expect(pane.getByRole("tree", { name: "Page composition" }).getByText("Site frame", { exact: true })).toBeVisible();
  await expect(view.locator(".cms-composition-preview")).toBeVisible();
  const columns = await view.evaluate((main) => Array.from(main.children)
    .filter((child) => child.getBoundingClientRect().width > 0).map((child) => Math.round(child.getBoundingClientRect().width)));
  expect(columns).toHaveLength(3);
  for (const width of columns) expect(width).toBeGreaterThan(200);
});

test("Ctrl+K opens search beside a loaded page preview, but not over the full inspection", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-search-beside-preview", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first()).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const preview = page.getByRole("main", { name: "Source structure" }).locator(".cms-composition-preview");
  await expect(preview.getByText("Saved snapshot rendered")).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Go to" });

  await page.keyboard.press("Control+k");
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  await preview.getByRole("button", { name: "Full inspection" }).click();
  await expect(preview.getByRole("button", { name: "Close inspection" })).toBeVisible();
  await page.keyboard.press("Control+k");
  // A palette above the inspection would make this button inert.
  await preview.getByRole("button", { name: "Close inspection" }).click();
  await expect(preview.getByRole("button", { name: "Full inspection" })).toBeVisible();
  await expect(palette).toBeHidden();
});

test("narrow Compositions stacks its panes at their own height so the route scrolls, not a small inner box", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await documentReady({
    id: "source-shell-compositions-narrow", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first()).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const view = page.getByRole("main", { name: "Source structure" });
  await expect(view.getByRole("tree", { name: "Page composition" }).getByText("Site frame", { exact: true })).toBeVisible();
  await expect(view.locator(".cms-composition-preview").getByText("Saved snapshot rendered")).toBeVisible();
  const panes = await view.evaluate((main) => Array.from(main.querySelectorAll<HTMLElement>(".cms-pane__body"))
    .map((body) => ({ scrolls: body.scrollHeight > body.clientHeight + 1, height: body.clientHeight })));
  expect(panes.length).toBeGreaterThan(1);
  for (const pane of panes) expect(pane.scrolls).toBe(false);
  expect(await view.evaluate((main) => main.scrollHeight > main.clientHeight)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("the Content type list keeps one line per type with its kind counts", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-content-types", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/content", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.locator(".personal-model__open").first()).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const list = page.getByRole("region", { name: "Content types" });
  await expect(list.getByRole("heading", { name: "Content types" })).toBeVisible();
  const rows = await list.locator(".personal-model").evaluateAll((items) => items.map((row) => {
    const position = row.querySelector(".personal-model__position")!;
    return { height: row.getBoundingClientRect().height, positionHidden: getComputedStyle(position).opacity === "0" };
  }));
  expect(rows.length).toBeGreaterThan(1);
  const tops = await list.locator(".personal-model").evaluateAll((items) => items.map((row) => row.getBoundingClientRect()));
  for (let index = 1; index < tops.length; index++) expect(tops[index]!.top - tops[index - 1]!.bottom).toBeLessThanOrEqual(4);
  for (const row of rows) {
    expect(row.height).toBeLessThan(44);
    expect(row.positionHidden).toBe(true);
  }
  await expect(page.getByPlaceholder("Untitled Entry")).toHaveCount(0);
});

test("narrow Content leaves the Preview pane to the pane switch instead of a column toggle", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await documentReady({
    id: "source-shell-content-narrow", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/content", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("radiogroup", { name: "Pane" })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeHidden();
  await page.getByRole("radiogroup", { name: "Pane" }).getByRole("radio", { name: "Preview" }).click();
  await expect(page.getByText("No Entry selected")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeVisible();
});

test("Assets lists the host's committed site files in a read-only folder", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-assets-site-files", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/assets", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("button", { name: /Site files/ })).toContainText("1", { timeout: remainingMs() });
    },
    settle: "shell",
  });
  await page.getByRole("button", { name: /Site files/ }).click();
  const library = page.getByRole("region", { name: "Site files" });
  await expect(page.getByRole("region", { name: "Assets library" })).toBeHidden();
  await expect(library.getByText("read-only here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "New folder" })).toBeDisabled();
  await library.getByRole("button", { name: "Inspect images/site-photo.png" }).click();
  const details = page.getByRole("complementary", { name: "Asset details" });
  await expect(details.getByRole("heading", { name: "site-photo.png" })).toBeVisible();
  await expect(details.getByText("/images/site-photo.png", { exact: true })).toBeVisible();
  await expect(details.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/images/site-photo.png");
  // Page uses come from rendering every saved page; no fixture page shows this file.
  await expect(details.getByText("No saved page shows this file. Only page HTML is checked, so a stylesheet or script may still use it.")).toBeVisible({ timeout: 30_000 });
  await expect(library.getByText("Not in pages", { exact: true })).toBeVisible();
  const image = await library.locator("img").evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth);
  expect(image).toBe(1);
});

test("direct preview route is isolated and refreshable", async ({ page, documentReady }) => {
  const failures = watchRuntimeFailures(page);
  await documentReady({
    id: "provider-217", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer/preview", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByText("This is the Composer's preview canvas. It only renders inside the Composer.", { exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "none",
  });
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await expect(page.locator("#app")).toBeAttached();
  await documentReady({
    id: "provider-220", kind: "reload",
    transition: ({ remainingMs }) => page.reload({ timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByText("This is the Composer's preview canvas. It only renders inside the Composer.", { exact: true })).toBeVisible({ timeout: remainingMs() });
    },
    settle: "none",
  });
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await expect(page.locator("#app")).toBeAttached();
  expect(failures).toEqual([]);
});

test("narrow header keeps the destinations on their own row beside legible controls", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await documentReady({
    id: "source-shell-header-narrow", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("main", { name: "Source structure" }).getByRole("treeitem").first()).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const geometry = await page.evaluate(() => {
    const box = (element: Element) => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }; };
    const links = [...document.querySelectorAll('nav[aria-label="Workspace"] a')].map(box);
    const controls = ["Search workspace", "Notifications"].map((label) => box(document.querySelector(`.cms-topbar button[aria-label="${label}"]`)!));
    controls.push(box(document.querySelector('.cms-topbar button[aria-label^="Theme:"]')!));
    return { links, controls, brand: box(document.querySelector(".cms-source-brand b")!), viewport: window.innerWidth };
  });
  expect(geometry.links).toHaveLength(4);
  expect(geometry.brand.width).toBeGreaterThan(0);
  for (const control of geometry.controls) {
    expect(control.width).toBeGreaterThanOrEqual(32);
    expect(control.right).toBeLessThanOrEqual(geometry.viewport);
  }
  const sorted = [...geometry.controls].sort((a, b) => a.left - b.left);
  for (let index = 1; index < sorted.length; index++) expect(sorted[index]!.left).toBeGreaterThanOrEqual(sorted[index - 1]!.right);
  for (const [index, link] of geometry.links.entries()) {
    expect(link.top).toBeGreaterThanOrEqual(Math.max(...geometry.controls.map((control) => control.bottom)) - 1);
    expect(link.right).toBeLessThanOrEqual(geometry.viewport);
    if (index > 0) expect(link.left).toBeGreaterThanOrEqual(geometry.links[index - 1]!.right);
  }
});

test("a clipped component id in the page composition reads in full while its row has focus", async ({ page, documentReady }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await documentReady({
    id: "source-shell-composition-ids", kind: "goto",
    transition: ({ remainingMs }) => page.goto("/composer", { timeout: remainingMs() }),
    ready: async ({ remainingMs }) => {
      await expect(page.getByRole("tree", { name: "Page composition" }).getByRole("treeitem").first()).toBeVisible({ timeout: remainingMs() });
    },
    settle: "shell",
  });
  const tree = page.getByRole("tree", { name: "Page composition" });
  // Only a slug drawn in the row counts; a row too narrow for any drops it from view (#1107).
  const clipped = await tree.locator(".cms-tree-slug").evaluateAll((slugs) => slugs.findIndex((slug) => slug.clientWidth >= 16 && slug.scrollWidth > slug.clientWidth + 1));
  expect(clipped, "the fixture's deepest rows must clip a component id at this width").toBeGreaterThanOrEqual(0);
  const slug = tree.locator(".cms-tree-slug").nth(clipped);
  await slug.locator("xpath=ancestor::*[@role='treeitem'][1]").focus();
  await expect.poll(() => slug.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
});
