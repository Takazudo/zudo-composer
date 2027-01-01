// Run with node verification/content-editorial/blog-markdown-startup.mjs on a free port 4179.
/* global document, innerHeight, innerWidth, MutationObserver, process, requestAnimationFrame */
import { chromium, expect } from "@playwright/test";
import { startBlogHost } from "./blog-host.mjs";

const host = await startBlogHost({ port: 4179, assistant: { provider: "fake", permission: "apply" } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.BLOG_CHROMIUM });
  const warm = await browser.newPage();
  await warm.goto(host.origin + "/website-preview", { waitUntil: "networkidle" });
  await warm.close();
  for (const width of [1400, 390, 768, 1440]) await visit(width, true);
  await visit(1400, false);
} finally {
  try { await browser?.close(); } finally { await host.stop(); }
}

async function visit(width, early) {
  const page = await browser.newPage({ viewport: { width, height: 1600 }, locale: "en-US", colorScheme: "light" });
  const sourceUrl = /\/markdown-source\.ts(?:\?|$)/;
  const source = Promise.withResolvers(), scope = Promise.withResolvers();
  const isScope = (request) => request.headers()["x-zudo-composer-operation"] === "content-ai-scope";
  try {
    await page.route(sourceUrl, async (route) => {
      await source.promise;
      await route.continue();
    });
    await page.route("**/__zudo_composer_content_provider", async (route) => {
      if (isScope(route.request())) await scope.promise;
      await route.continue();
    });
    const [, request] = await Promise.all([
      page.waitForRequest(sourceUrl),
      page.waitForRequest(isScope),
      page.goto(host.origin + "/content?provider=content-filesystem&model=articles&entry=article-the-quiet-hour"),
    ]);
    expect(request.postDataJSON().entry.recordId).toBe("article-the-quiet-hour");
    const waiting = page.locator(".sg-content-markdown-editor__waiting");
    await expect(waiting).toHaveText(/\S/);
    const painted = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const ready = async () => {
      source.resolve();
      await expect(page.locator(".cm-content")).toBeEditable();
      await expect(waiting).toHaveCount(0);
      await painted();
    };
    if (!early) await ready();
    const more = page.getByRole("button", { name: "More", exact: true });
    const menu = page.getByRole("menu", { name: "More actions" });
    const item = menu.getByRole("menuitem", { name: /Unpublish/ });
    const proposal = menu.getByRole("menuitem", { name: "AI proposal" });
    if (early) await more.click();
    else await more.press("Enter");
    await expect(item).toBeFocused();

    // A final bounding box alone misses the layout read between mounting
    // CodeMirror and removing the waiting text in the next reactive flush.
    const trace = await more.evaluateHandle((button) => {
      const focused = document.activeElement, panel = focused.closest('[role="menu"]');
      const scroll = button.closest(".cms-edit-scroll");
      const height = (part) => document.querySelector(".sg-content-markdown-editor__" + part)?.offsetHeight ?? 0;
      const samples = [];
      function record() {
        const rect = button.getBoundingClientRect(), clip = scroll.getBoundingClientRect();
        samples.push({
          y: rect.y, top: scroll.scrollTop, total: scroll.scrollHeight,
          visible: rect.top >= Math.max(0, clip.top) && rect.bottom <= Math.min(innerHeight, clip.bottom) && rect.right <= innerWidth,
          workspace: height("workspace"), waiting: height("waiting"), mount: height("mount"),
          open: panel.isConnected && button.getAttribute("aria-controls") === panel.id && button.getAttribute("aria-expanded") === "true",
          focused: document.activeElement === focused,
        });
      }
      const observer = new MutationObserver(record);
      observer.observe(document.body, { childList: true, subtree: true });
      document.addEventListener("focusin", record);
      scroll.addEventListener("scroll", record);
      record();
      return () => {
        record();
        observer.disconnect();
        document.removeEventListener("focusin", record);
        scroll.removeEventListener("scroll", record);
        return samples;
      };
    });
    if (early) await ready();
    await expect(item).toBeFocused();
    scope.resolve();
    const response = await request.response();
    expect(response.ok()).toBe(true);
    const answer = await response.json();
    expect(answer).toMatchObject({ ok: true, result: { ok: true } });
    expect(answer.result.value.length).toBeGreaterThan(0);
    await expect(proposal).toBeVisible();
    await painted();
    const samples = await trace.evaluate((finish) => finish());
    const first = samples[0];
    for (const sample of samples) {
      expect(sample).toMatchObject({ workspace: first.workspace, top: first.top, y: first.y, open: true, focused: true, visible: true });
    }
    await expect(item).toBeFocused();
    await expect(item).toBeInViewport();
    if (!early) {
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
      await more.click();
      await expect(proposal).toBeFocused();
      await page.locator(".cms-edit-scroll").evaluate((element) => { element.scrollTop = 0; });
      await expect(more).not.toBeInViewport();
      await expect(menu).toHaveCount(0);
      return;
    }
    await page.keyboard.press("ArrowUp");
    await expect(proposal).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "AI proposal" })).toContainText("Changes only Title and Body.");
  } finally {
    source.resolve();
    scope.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
  }
}
