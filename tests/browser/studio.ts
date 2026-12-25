import { expect, type Page } from "@playwright/test";
import type { DocumentReady } from "./host-test";

/** The page on show in the live preview; a newer one loads hidden beside it until it is drawn. */
export const livePage = (page: Page) => page.frameLocator(".cms-sheet__frame:not(.cms-sheet__frame--waiting)");

export const middle = (page: Page) => page.getByRole("region", { name: "Workspace", exact: true });
export const rail = (page: Page) => page.getByRole("complementary", { name: "Workspace navigation" });
export const title = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });

export interface StudioWindow {
  width?: number;
  height?: number;
  /** The title the route opens with; any title counts as open without it. */
  opens?: string | RegExp;
}

/** Load an editor route and wait until it names what is open. */
export async function openStudio(page: Page, documentReady: DocumentReady, path: string, { width = 1280, height = 800, opens = /\S/ }: StudioWindow = {}): Promise<void> {
  await page.setViewportSize({ width, height });
  await documentReady({
    id: `studio ${path} ${width}`, kind: "goto",
    transition: ({ remainingMs }) => page.goto(path, { timeout: remainingMs() }),
    ready: ({ remainingMs }) => expect(title(page)).toHaveText(opens, { timeout: remainingMs() }),
    settle: "shell",
  });
}
