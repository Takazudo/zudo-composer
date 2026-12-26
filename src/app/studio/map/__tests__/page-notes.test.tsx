import { expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import { brochurePack, brochureSite } from "../../../../test/brochure-site";
import { openStudio } from "../../../../test/open-studio";
import { settle } from "../../../../test/render";
import type { StudioState } from "../../studio-state";

const pack = createComposerComponentProvider(brochurePack);
const page = (studio: StudioState, path: string) => studio.site.index.value!.page(path)!;

it("marks one of the pages a node makes without marking the others", async () => {
  const { studio } = await openStudio(brochureSite(), { pack });
  const { notes } = studio.map;
  notes.toggleMark(page(studio, "/courses/oil-painting"), "red");
  notes.toggleMark(page(studio, "/about"), "green");
  expect(notes.marksOn(page(studio, "/courses/oil-painting"))).toEqual(["red"]);
  expect(notes.marksOn(page(studio, "/courses/figure-drawing"))).toEqual([]);
  notes.renameMarks({ red: "Photo missing", green: " " });
  notes.addRequest({ op: "note", pageId: "courses", entryId: "course-2", text: "Needs a new photo" });
  notes.addRequest({ op: "add-page", parentId: "about", title: "Team", slug: "team" });
  expect(notes.lines.value).toEqual(["Note on /courses/oil-painting: Needs a new photo", "Add “Team” under About"]);

  const text = notes.text();
  const set = JSON.parse(text.slice(text.indexOf("{")));
  expect(set).toMatchObject({
    sitemap: { sitemapId: "main", name: "Main" },
    changes: [{ op: "note", entryId: "course-2", route: "/courses/oil-painting" }, { op: "add-page", parentRoute: "/about", slug: "team" }],
    marks: [{ pageId: "about", route: "/about", marks: ["Ready"] }, { pageId: "courses", entryId: "course-2", route: "/courses/oil-painting", marks: ["Photo missing"] }],
  });
  notes.removeRequest(0);
  expect(notes.requests.value).toHaveLength(1);
  notes.clearRequests();
  expect(notes.lines.value).toEqual([]);
});

it("keeps marks and requests in the browser for the next visit", async () => {
  const first = await openStudio(brochureSite(), { pack });
  first.studio.map.notes.toggleMark(page(first.studio, "/about"), "blue");
  first.studio.map.notes.addRequest({ op: "rename-page", pageId: "about", title: "Who we are" });
  const kept = Object.entries({ ...window.localStorage });
  first.view.unmount();
  const second = await openStudio(brochureSite(), { pack, stored: Object.fromEntries(kept) });
  await settle();
  expect(second.studio.map.notes.marksOn(page(second.studio, "/about"))).toEqual(["blue"]);
  expect(second.studio.map.notes.lines.value).toEqual(["Rename About: title “Who we are”"]);
});

/** Another tab of the browser writes one of the lists. */
function elsewhere(prefix: string, change: (kept: string) => string) {
  const name = Object.keys({ ...window.localStorage }).find((candidate) => candidate.startsWith(prefix))!;
  window.localStorage.setItem(name, change(window.localStorage.getItem(name)!));
  window.dispatchEvent(new StorageEvent("storage", { key: name }));
}

it("follows what another tab of the browser writes, so neither takes the other's marks away", async () => {
  const { studio } = await openStudio(brochureSite(), { pack });
  const { notes } = studio.map;
  notes.toggleMark(page(studio, "/about"), "blue");
  notes.addRequest({ op: "add-page", parentId: "about", title: "Team" });
  elsewhere("zudo-composer:structure-marks:", (kept) => kept.replace('"about":["blue"]', '"about":["blue"],"home":["red"]'));
  elsewhere("zudo-composer:structure-changes:", (kept) => kept.replace('"Team"', '"Our team"'));
  expect(notes.marksOn(page(studio, "/"))).toEqual(["red"]);
  expect(notes.lines.value).toEqual(["Add “Our team” under About"]);
  notes.toggleMark(page(studio, "/about"), "green");
  expect(Object.values({ ...window.localStorage }).some((kept) => kept.includes('"home":["red"]') && kept.includes('"about":["green","blue"]'))).toBe(true);
});

it("keeps requests that found no room in the storage when another tab changes the marks", async () => {
  const { studio } = await openStudio(brochureSite(), { pack });
  const { notes } = studio.map;
  notes.toggleMark(page(studio, "/about"), "blue");
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
  notes.addRequest({ op: "add-page", parentId: "about", title: "Team" });
  full.mockRestore();
  elsewhere("zudo-composer:structure-marks:", (kept) => kept.replace('"about":["blue"]', '"about":["red"]'));
  expect(notes.marksOn(page(studio, "/about"))).toEqual(["red"]);
  expect(notes.lines.value).toEqual(["Add “Team” under About"]);
});
