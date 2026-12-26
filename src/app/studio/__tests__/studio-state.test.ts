import { getScope } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import { brochurePack, brochurePresentation, brochureSite } from "../../../test/brochure-site";
import { openStudio, type OpenStudioOptions } from "../../../test/open-studio";
import { settle } from "../../../test/render";
import { entryKey } from "../entry-refs";
import { bindStudioKeys } from "../hotkeys";

const project = brochureSite();
const pack = createComposerComponentProvider(brochurePack);
const CONTENT = project.providers.content[0]!.id;
const open = (options: OpenStudioOptions = {}) => openStudio(project, { pack, components: brochurePresentation, ...options });
const key = (modelId: string, recordId: string) => entryKey({ providerId: CONTENT, modelId, recordId });
const course = (number: number) => key("course", `course-${number}`);

afterEach(() => { vi.unstubAllGlobals(); });

describe("studio state", () => {
  it("opens the home page, keeps the page across modes and gives each Entry an address of its own", async () => {
    const { studio, address, visit } = await open();
    expect([studio.mode.value, studio.page.value?.pathname, studio.view.value]).toEqual(["sitemap", "/", "content"]);
    studio.openPage("/courses/oil-painting");
    const page = address();
    studio.openEntry(course(2));
    expect([studio.entryKey.value, studio.version.value, studio.place.value?.pathname]).toEqual([course(2), "draft", "/courses/oil-painting"]);
    expect(address()).not.toBe(page);
    studio.closeEntry();
    expect([studio.entryKey.value, address()]).toEqual([null, page]);
    await visit("/composer");
    expect([studio.mode.value, studio.page.value?.pathname]).toEqual(["compositions", "/courses/oil-painting"]);
  });

  it("starts Content at the current page's own type, with a single Entry already open", async () => {
    const { studio, address } = await open({ at: "/content" });
    await settle();
    expect([studio.type.value?.name, studio.entryKey.value]).toEqual(["Home copy", key("home-copy", "home-copy")]);
    expect(address()).toContain("model=home-copy");
    studio.openType(`${CONTENT}/course`);
    expect([studio.type.value?.name, studio.entryKey.value]).toEqual(["Course", null]);
  });

  it("adds an Entry next to the ones on the page, opens it, and remembers it until it is saved", async () => {
    const { studio } = await open({ createLimits: { course: 4 } });
    const type = () => studio.site.index.value!.type(`${CONTENT}/course`)!;
    expect(studio.addBlocked(type())).toBeNull();
    studio.addEntry(type());
    const added = studio.entryKey.value!;
    expect(studio.site.drafts.get(added)).toMatchObject({ base: null, values: { "course-open": false, "course-order": 4 } });
    await studio.site.indexed();
    expect(type().entries).toHaveLength(4);
    expect(studio.addBlocked(type())).toEqual(expect.any(String));
  });

  it("numbers Entries added one right after the other", async () => {
    const { studio } = await open({ createLimits: { course: 9 } });
    const type = studio.site.index.value!.type(`${CONTENT}/course`)!;
    const numbers = [1, 2, 3].map(() => { studio.addEntry(type); return studio.site.drafts.get(studio.entryKey.value!)!.values["course-order"]; });
    expect(numbers).toEqual([4, 5, 6]);
  });

  it("gives an Entry added to a page's list what that list asks for", async () => {
    const { studio } = await open({ createLimits: { course: 4 } });
    const type = studio.site.index.value!.type(`${CONTENT}/course`)!;
    studio.addEntry(type, true);
    const added = studio.entryKey.value!;
    expect(studio.site.drafts.get(added)!.values).toEqual({ "course-open": true, "course-order": 4 });
    await studio.site.indexed();
    await settle();
    expect(studio.place.value).toEqual({ entry: added, pathname: "/", label: "Our courses" });
  });

  it.each([
    ["beside the editor", false],
    ["over the whole window where nothing fits beside the editor", true],
  ])("shows a chosen place %s", async (_, small) => {
    vi.stubGlobal("matchMedia", () => ({ matches: small, addEventListener: () => {}, removeEventListener: () => {} }));
    const { studio } = await open();
    studio.openEntry(course(1));
    const [here] = studio.site.index.value!.entry(course(1))!.placements;
    studio.turnToPlace(course(1), here!);
    expect(studio.frame.full.value).toBe(false);
    studio.locate(course(1), here!);
    expect([studio.frame.full.value, studio.entryKey.value]).toEqual([small, course(1)]);
  });

  it.each([
    ["a page", "/sitemapper?provider=PAGES&sitemap=SITE&page=gone&view=structure", { mode: "sitemap", page: "/", view: "structure" }, "This page does not exist any more."],
    ["an article", "/sitemapper?provider=PAGES&sitemap=SITE&page=course&visitor=%2Fcourses%2Fgone", { mode: "sitemap", page: "/", view: "content" }, "This page does not exist any more."],
    ["a Content type", "/content?provider=CONTENT&model=gone", { mode: "content", type: "Home copy" }, "This content type does not exist any more."],
    ["a Content rule", "/mapping?provider=RULES&mapping=gone", { mode: "rules", rule: "Home copy rule" }, "This content rule does not exist any more."],
    ["a Composition", "/composer?provider=files&composition=gone", { mode: "compositions", page: "/" }, "No page uses this composition any more."],
  ])("says that %s a link names is gone, and opens another one at its own address", async (_, link, shown, message) => {
    const sitemap = project.activeSitemap;
    const at = link.replace("PAGES", sitemap.providerId).replace("SITE", sitemap.recordId).replace("CONTENT", CONTENT).replace("RULES", project.providers.mappings[0]!.id);
    const { studio, address } = await open({ at });
    await settle();
    expect(studio.frame.toast.value).toBe(message);
    expect({ mode: studio.mode.value, page: studio.page.value?.pathname, view: studio.view.value, type: studio.type.value?.name, rule: studio.rule.value?.name }).toMatchObject(shown);
    expect(address()).not.toContain("gone");
  });

  it("goes to the page above when the open article is deleted", async () => {
    const { studio, address } = await open();
    studio.openPage("/courses/oil-painting");
    const link = address();
    studio.site.applySaved({ providerId: CONTENT, modelId: "course", recordId: "course-2" }, null);
    await studio.site.indexed();
    await settle();
    expect(studio.page.value?.pathname).toBe("/");
    expect(address()).not.toBe(link);
    expect(studio.frame.toast.value).toBe("");
  });

  it("shows the whole page from the map and comes back to the page", async () => {
    const { studio } = await open();
    studio.setView("map");
    studio.frame.drawer.value = true;
    studio.setFull(true);
    expect([studio.view.value, studio.frame.full.value, studio.frame.drawer.value]).toEqual(["content", true, false]);
    studio.setFull(false);
    expect([studio.view.value, studio.frame.full.value]).toEqual(["content", false]);
  });

  it("steps back with Escape, the innermost open thing first", async () => {
    const { studio } = await open({ children: (state) => { bindStudioKeys(getScope(), state, null); return null; } });
    const escape = () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); };
    studio.openEntry(course(1));
    studio.setFull(true);
    studio.railFilter.value = "about";
    const seen = () => [studio.entryKey.value !== null, studio.frame.full.value, studio.railFilter.value];
    escape();
    expect(seen()).toEqual([false, true, "about"]);
    escape();
    expect(seen()).toEqual([false, false, "about"]);
    escape();
    expect(seen()).toEqual([false, false, ""]);
    const nothingLeft = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(nothingLeft);
    expect(nothingLeft.defaultPrevented).toBe(false);
  });
});
