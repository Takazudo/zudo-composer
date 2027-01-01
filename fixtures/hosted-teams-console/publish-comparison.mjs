import assert from "node:assert/strict";
import { join } from "node:path";
import { build } from "vite";

// Use the repo's normal JSX, theme and CSS build. Only the synthetic origin
// can serve the in-memory comparison assets, never a visitor or editor build.
export const widths = [390, 600, 601, 768, 859, 860, 1440];
export const screenTime = Date.UTC(2026, 0, 1, 12);

export async function buildComparison() {
  const { output } = await build({ publicDir: false, build: { write: false,
    rolldownOptions: { input: "fixtures/hosted-teams-console/publish-comparison.tsx" } } });
  const script = output.find(file => file.isEntry).code;
  const style = output.find(file => file.fileName.endsWith(".css")).source;
  return async (browser, dir, locale, provider) => {
    const page = await browser.newPage({ locale });
    const metrics = [];
    const origin = "https://editor.test";
    const entries = provider.entries.filter(row => /^faq-\d+$/.test(row.id));
    assert.equal(entries.length, 194);
    try {
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        switch (url.pathname) {
          case "/": return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><div id="app"></div><script type="module" src="/comparison.js"></script>' });
          case "/style.css": return route.fulfill({ contentType: "text/css", body: style });
          case "/comparison.js": return route.fulfill({ contentType: "text/javascript", body: script });
          case "/faq.json": return route.fulfill({ json: { model: provider.models.find(model => model.id === "faq"), entries } });
          default: return route.abort();
        }
      });
      await page.clock.setFixedTime(screenTime);
      await page.goto(origin);
      const action = locale === "ja" ? "公開" : "Publish";
      const summary = locale === "ja" ? "公開すると、194件のエントリーに変更が反映されます。" : "194 entries change in the published content.";
      const dialog = page.getByRole("dialog", { name: action, exact: true });
      const trigger = page.locator("#review");
      const publish = dialog.getByRole("button", { name: action, exact: true });
      const open = async () => {
        await trigger.press("Enter");
        await dialog.getByText(summary, { exact: true }).waitFor();
        await dialog.getByText("Question 193", { exact: true }).waitFor();
        assert.ok(await publish.isEnabled());
      };
      const closed = async () => {
        await dialog.waitFor({ state: "detached" });
        await page.locator("#review:focus").waitFor();
        assert.equal(await page.locator("body").getAttribute("data-publish-calls"), "0");
      };
      for (const theme of ["light", "dark"]) for (const width of widths) {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
        await open();
        await page.keyboard.press("Tab");
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
        const tag = [locale, "editor-publish", theme, width].join("-");
        const measures = await publish.evaluate(button => {
          const css = window.getComputedStyle(button);
          const root = document.documentElement;
          const rows = document.querySelector(".cms-rows");
          const panel = button.closest('[role="dialog"],dialog');
          return { lang: root.lang, title: button.innerText, width: root.scrollWidth, client: window.innerWidth,
            count: rows.children.length, clipped: [panel, rows, button].some(el => el.scrollWidth > el.clientWidth + 1),
            focus: document.activeElement.tagName, focusInside: panel.contains(document.activeElement),
            box: button.getBoundingClientRect().height, bounds: panel.getBoundingClientRect().toJSON(),
            font: css.fontFamily, size: css.fontSize, color: css.color, bg: css.getPropertyValue("--color-bg") };
        });
        assert.equal(measures.lang, locale, tag);
        assert.equal(measures.count, 194, tag);
        assert.equal(measures.width, width, tag);
        assert.ok(measures.focusInside && !measures.clipped && measures.box >= 36, tag);
        await page.screenshot({ path: join(dir, tag + ".png") });
        await dialog.getByRole("button", { name: locale === "ja" ? "キャンセル" : "Cancel", exact: true }).click();
        await closed();
        await open();
        await page.keyboard.press("Escape");
        await closed();
        metrics.push({ tag, ...measures, screenTime, cancelFocusRestored: true, escapeFocusRestored: true, publishCalls: 0 });
      }
    } finally { await page.close(); }
    return metrics;
  };
}
