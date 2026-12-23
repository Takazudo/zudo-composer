/**
 * The preview document and the delivery notices stay isolated from the
 * authoring shell on the source-authority host: no shell stylesheet, no shell
 * module and no shell chrome tokens, on a direct load and on a reload.
 */
import { expect, test, type Page } from "@playwright/test";
import { watchRuntimeFailures } from "../runtime-failures";

/** Shell-only module paths, which Vite names by source path in development. */
const SHELL_MODULES = [
  "/src/style.css",
  "/src/App.tsx",
  "/src/app/shell",
  "/src/app/rail",
  "/src/app/topbar",
  "/src/components/library-page",
  "/src/components/editor-chrome",
  "/src/components/outline-tree",
] as const;

/** The editor chrome's own height token; a document without the editor sheet resolves it to "". */
function editorTopbarToken(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--zc-topbar-h").trim());
}

function readStyleSheets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.styleSheets].map((sheet) => {
      const owner = sheet.ownerNode as Element | null;
      return sheet.href ?? owner?.getAttribute("data-vite-dev-id") ?? owner?.getAttribute("href") ?? "";
    }),
  );
}

function expectNoShell(sheets: readonly string[], requested: readonly string[]): void {
  for (const shellModule of SHELL_MODULES) {
    expect(sheets.filter((href) => href.includes(shellModule)), `${shellModule} stylesheet`).toEqual([]);
    expect(requested.filter((url) => url.includes(shellModule)), `${shellModule} module`).toEqual([]);
  }
}

test("the isolated preview document loads no shell stylesheet and no shell module", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));
  await page.goto("/composer/preview");
  await expect(page.locator("html")).toHaveAttribute("data-composer-preview-doc", "");
  expect(await editorTopbarToken(page)).toBe("");
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-composer-preview-doc", "");
  const sheets = await readStyleSheets(page);
  // The preview styles itself, so "no shell stylesheet" cannot pass by having no stylesheets.
  expect(sheets.some((href) => href.includes("/preview.css"))).toBe(true);
  expectNoShell(sheets, requested);
  expect(failures).toEqual([]);
});

test("/site and /website-preview answer a source host with notices that load no shell", async ({ page }) => {
  const failures = watchRuntimeFailures(page);
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));
  const notices = [
    ["/site", "Activated release preview unavailable"],
    ["/website-preview", "Use the saved host page preview"],
    ["/website-preview/about", "Use the saved host page preview"],
  ] as const;
  for (const [path, heading] of notices) {
    for (const load of ["direct", "reload"] as const) {
      if (load === "direct") await page.goto(path); else await page.reload();
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
      expect(await editorTopbarToken(page), `${path} (${load})`).toBe("");
    }
  }
  expectNoShell(await readStyleSheets(page), requested);
  expect(failures).toEqual([]);
});
