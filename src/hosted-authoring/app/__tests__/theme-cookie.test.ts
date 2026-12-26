// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createThemeController, type ThemeStorage } from "../../../theme/theme";
import { shareTheme } from "../theme-cookie";

function open(stored?: string) {
  const values = new Map(stored ? [["zudo-composer-theme", stored]] : []);
  const storage: ThemeStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value), removeItem: key => void values.delete(key) };
  const preference = stored === "dark" || stored === "light" ? stored : "system";
  return createThemeController({ preference, resolved: preference === "dark" ? "dark" : "light" }, { root: null, storage, matchMedia: null, eventTarget: null });
}

describe("the appearance shared with the CMS's other pages", () => {
  it("is written when the editor starts and at every change", () => {
    const page = { cookie: "" };
    const controller = open("dark");
    const stop = shareTheme(controller, page, true);
    expect(page.cookie).toBe("zudo-composer-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    controller.setPreference("light");
    expect(page.cookie).toMatch(/^zudo-composer-theme=light;/);
    controller.setPreference("system");
    expect(page.cookie).toMatch(/^zudo-composer-theme=system;/);
    stop();
    controller.setPreference("dark");
    expect(page.cookie).toMatch(/^zudo-composer-theme=system;/);
  });

  it("needs no secure page on a local CMS", () => {
    const page = { cookie: "" };
    shareTheme(open(), page, false);
    expect(page.cookie).toBe("zudo-composer-theme=system; Path=/; Max-Age=31536000; SameSite=Lax");
  });
});
