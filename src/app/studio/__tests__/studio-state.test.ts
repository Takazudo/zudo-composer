import { getScope } from "@takazudo/zfb/zudo-react";
import { describe, expect, it } from "vitest";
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
    const { studio } = await open({ children: (state) => { bindStudioKeys(getScope(), state); return null; } });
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
