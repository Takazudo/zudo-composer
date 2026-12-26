import { getScope, signal, type Child } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import { brochurePack, brochurePresentation, brochureSite } from "../../../../test/brochure-site";
import { openStudio } from "../../../../test/open-studio";
import { settle } from "../../../../test/render";
import { controlPreview } from "../preview-controller";
import type { PreviewPage } from "../preview-page";

const PAGE = `
  <header data-composer-target="host-source-brand"><img id="logo" src="/images/logo.svg"></header>
  <main>
    <h1 data-composer-target="host-local-about-heading">Who we are</h1>
    <div data-composer-target="host-local-about-copy" id="copy">
      <picture><source srcset="/images/our%20team.webp 1x, /images/team-large.webp 2x"><img id="team" src="/images/team.jpg"></picture>
      <a id="map" href="/files/map.pdf?download">Map</a>
    </div>
    <div data-composer-target="host-local-about-place" id="place"><p id="photo" style="background: url('/images/river.jpg') center">By the river.</p><img id="again" src="/images/team.jpg"></div>
  </main>`;

let scrolls: number[];
beforeEach(() => { scrolls = []; vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); document.querySelectorAll("iframe").forEach((frame) => frame.remove()); });

/** A frame whose elements have a box unless they, or what they are in, are hidden. */
function pageFrame() {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const page = frame.contentDocument!;
  const view = frame.contentWindow as unknown as { Element: typeof Element; scrollTo: unknown };
  view.scrollTo = (options: ScrollToOptions) => { scrolls.push(options.top!); };
  view.Element.prototype.getClientRects = function getClientRects() { return (this.isConnected && !this.closest("[hidden]") ? [this.getBoundingClientRect()] : []) as unknown as DOMRectList; };
  return { frame, page };
}

/** The brochure's About page in a frame, under the editor's control. */
async function aboutPage() {
  const { page } = pageFrame();
  page.body.innerHTML = PAGE;
  const shown = signal<PreviewPage | null>(null);
  const stage = document.createElement("div");
  const opened = await openStudio(brochureSite(), {
    at: "/sitemapper?page=about", pack: createComposerComponentProvider(brochurePack), components: brochurePresentation,
    children: (studio) => {
      function Controlled(): Child {
        controlPreview(getScope(), { studio, shown, fit: signal({ target: 1152, scale: 1, width: 1152, height: 700 }), stage: () => stage, sheet: () => stage, tag: () => null });
        return null;
      }
      return <Controlled />;
    },
  });
  const { studio } = opened;
  studio.openPage("/about"); await settle();
  shown.value = { document: page, pathname: "/about", version: studio.version.value, index: studio.site.index.value! };
  await settle();
  return { page, async point(nodeId: string | undefined, file?: string) { studio.pointOut(nodeId, "/about", file); await settle(); return [...page.querySelectorAll("[data-zc-spot]")].map(({ id }) => id); } };
}

/** The brochure's home page as `draw` makes it, with the id of the component each course is drawn as. */
async function homePage(draw: (courses: readonly { key: string; id: string }[]) => string, prepare: (page: Document) => void = () => {}) {
  const { frame, page } = pageFrame();
  const shown = signal<PreviewPage | null>(null);
  const stage = document.createElement("div");
  const { studio } = await openStudio(brochureSite(), {
    at: "/sitemapper", pack: createComposerComponentProvider(brochurePack), components: brochurePresentation,
    children: (studio) => {
      function Controlled(): Child {
        controlPreview(getScope(), { studio, shown, fit: signal({ target: 1152, scale: 1, width: 1152, height: 700 }), stage: () => stage, sheet: () => stage, tag: () => null });
        return null;
      }
      return <Controlled />;
    },
  });
  const index = studio.site.index.value!;
  const courses = index.placementsOn("/").filter(({ entry }) => entry.includes("/course/")).map(({ entry, placement }) => ({ key: entry, id: placement.areas[0].nodeId }));
  page.body.innerHTML = draw(courses);
  prepare(page);
  shown.value = { document: page, pathname: "/", version: studio.version.value, index };
  await settle();
  return { frame, page, studio, courses, async open(key: string) { studio.openEntry(key); await settle(); } };
}

/** Lets a button open and close what it names, and reports what happened. */
function menu(page: Document, toggleId: string, partId: string, log: string[]) {
  const toggle = page.getElementById(toggleId)!, part = page.getElementById(partId)!;
  toggle.addEventListener("click", () => {
    part.hidden = !part.hidden;
    toggle.setAttribute("aria-expanded", String(!part.hidden));
    log.push(`${partId} ${part.hidden ? "closed" : "open"}`);
  });
}

describe("showing an Entry a visitor would have to look for", () => {
  it("picks an option in its list and marks the list", async () => {
    const { page, courses, open } = await homePage((all) => `<label>Course <select id="list"><option>Choose</option>${all.map(({ id }) => `<option data-composer-target="${id}">${id}</option>`).join("")}</select></label>`);
    const list = page.querySelector("select")!;
    await open(courses[1]!.key);
    expect(list.selectedIndex).toBe(2);
    expect(list.hasAttribute("data-zc-focus")).toBe(true);
    expect(page.querySelector("option[data-zc-edit]")).toBeNull();
    await open(courses[0]!.key);
    expect(list.selectedIndex).toBe(1);
  });

  it("opens the menu around an Entry with the page's own button, and closes it for one elsewhere", async () => {
    const log: string[] = [];
    const { page, studio, courses, open } = await homePage(([first, second]) => `
      <button id="toggle" aria-controls="menu" aria-expanded="false">Menu</button>
      <nav id="menu" hidden><a href="/courses" data-composer-target="${first!.id}">${first!.id}</a></nav>
      <p id="card" data-composer-target="${second!.id}">${second!.id}</p>`, (page) => menu(page, "toggle", "menu", log));
    await open(courses[0]!.key);
    expect(log).toEqual(["menu open"]);
    await open(courses[1]!.key);
    expect(log).toEqual(["menu open", "menu closed"]);
    await open(courses[1]!.key);
    expect(log).toHaveLength(2);
    // While editing, the visitor's button still works, and what it opens is there to be edited.
    page.getElementById("toggle")!.click();
    expect(log.at(-1)).toBe("menu open");
    page.querySelector("a")!.click();
    await settle();
    expect(studio.entryKey.value).toBe(courses[0]!.key);
    expect(log).toHaveLength(3);
  });

  it("goes through a menu inside a menu, and closes both again", async () => {
    const log: string[] = [];
    const { courses, open } = await homePage(([first, second]) => `
      <button id="outer-toggle" aria-controls="outer" aria-expanded="false">Menu</button>
      <nav id="outer" hidden><button id="inner-toggle" aria-controls="inner" aria-expanded="false">Courses</button>
        <div id="inner" hidden><a href="/courses" data-composer-target="${first!.id}">${first!.id}</a></div></nav>
      <p data-composer-target="${second!.id}">${second!.id}</p>`, (page) => { menu(page, "outer-toggle", "outer", log); menu(page, "inner-toggle", "inner", log); });
    await open(courses[0]!.key);
    expect(log).toEqual(["outer open", "inner open"]);
    await open(courses[1]!.key);
    expect(log.slice(2)).toEqual(["inner closed", "outer closed"]);
  });

  it("opens the menu that holds a second copy of what this width hides", async () => {
    const log: string[] = [];
    const { page, courses, open } = await homePage(([first]) => `
      <nav hidden><a href="/courses" data-composer-target="${first!.id}">${first!.id}</a></nav>
      <button id="toggle" aria-controls="menu" aria-expanded="false">Menu</button>
      <nav id="menu" hidden><a href="/courses" data-composer-target="${first!.id}">${first!.id}</a></nav>`, (page) => menu(page, "toggle", "menu", log));
    scrolls = [];
    await open(courses[0]!.key);
    expect(log).toEqual(["menu open"]);
    expect(page.querySelector("#menu a")!.hasAttribute("data-zc-focus")).toBe(true);
    expect(scrolls).toHaveLength(1);
  });

  it("follows a menu that the page draws only while it is open", async () => {
    const { page, studio, courses, open } = await homePage(([first, second]) => `
      <header data-composer-target="host-source-brand"><nav id="bar" hidden><a href="/courses" data-composer-target="${first!.id}">${first!.id}</a></nav>
        <button id="toggle" aria-controls="drawer" aria-expanded="false">Menu</button></header>
      <p data-composer-target="${second!.id}">${second!.id}</p>`, (page) => {
      const toggle = page.getElementById("toggle")!;
      const link = page.querySelector("a")!.outerHTML;
      toggle.addEventListener("click", () => queueMicrotask(() => {
        const drawer = page.getElementById("drawer");
        toggle.setAttribute("aria-expanded", String(!drawer));
        if (drawer) { drawer.remove(); toggle.insertAdjacentHTML("beforebegin", `<nav id="bar" hidden>${link}</nav>`); }
        else { page.getElementById("bar")!.remove(); toggle.insertAdjacentHTML("afterend", `<div id="drawer">${link}<button id="close">Close</button></div>`); page.getElementById("close")!.addEventListener("click", () => toggle.click()); }
      }));
    });
    await open(courses[0]!.key);
    await vi.waitFor(() => { expect(page.querySelector("#drawer a")!.hasAttribute("data-zc-focus")).toBe(true); });
    await open(courses[1]!.key);
    await vi.waitFor(() => { expect(page.getElementById("drawer")).toBeNull(); });
    page.getElementById("toggle")!.click();
    await vi.waitFor(() => { expect(page.querySelector("#drawer a")!.hasAttribute("data-zc-edit")).toBe(true); });
    page.querySelector<HTMLElement>("#drawer a")!.click();
    await settle();
    expect(studio.entryKey.value).toBe(courses[0]!.key);
    // Its close button is about the menu, not about what is written around it.
    page.getElementById("close")!.click();
    await settle();
    expect(page.getElementById("drawer")).toBeNull();
    expect(studio.entryKey.value).toBe(courses[0]!.key);
  });

  it("keeps the keyboard in the editor when a menu takes the focus", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    const { frame, courses, open } = await homePage(([first]) => `
      <button id="toggle" aria-controls="menu" aria-expanded="false">Menu</button>
      <nav id="menu" hidden><a href="/courses" data-composer-target="${first!.id}">${first!.id}</a></nav>`, (page) => {
      menu(page, "toggle", "menu", []);
      page.getElementById("toggle")!.addEventListener("click", () => (page.defaultView!.frameElement as HTMLElement).focus());
    });
    field.focus();
    await open(courses[0]!.key);
    expect(document.activeElement).toBe(field);
    frame.focus();
    expect(document.activeElement).toBe(frame);
    field.remove();
  });

  it("does not leave the page when the button of a menu is a link", async () => {
    const left: boolean[] = [];
    const { page, studio, courses, open } = await homePage(([first]) => `
      <a id="toggle" href="/menu" aria-controls="menu" aria-expanded="false">Menu</a>
      <nav id="menu" hidden><p data-composer-target="${first!.id}">${first!.id}</p></nav>`, (page) => {
      menu(page, "toggle", "menu", []);
      page.body.addEventListener("click", (event) => { left.push(!event.defaultPrevented); });
    });
    const notify = vi.spyOn(studio.frame, "notify");
    await open(courses[0]!.key);
    expect(page.getElementById("menu")!.hidden).toBe(false);
    page.getElementById("toggle")!.click();
    expect(page.getElementById("menu")!.hidden).toBe(true);
    expect(left).toEqual([false, false]);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("pressing a button of the page", () => {
  /** Lets go of the pointer over one of the two buttons of a course. */
  async function letGo(id: string) {
    const { page, studio, courses } = await homePage(([first]) => `<article id="card" data-composer-target="${first!.id}"><button id="full" disabled>Fully booked</button><button id="ask">Ask</button></article>`);
    page.elementsFromPoint = () => [id, "card"].map((one) => page.getElementById(one)!);
    page.getElementById(id)!.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true }));
    await settle();
    return { opened: studio.entryKey.value, course: courses[0]!.key };
  }

  it("opens the Entry of one that is switched off, though the browser sends no click for it", async () => {
    const { opened, course } = await letGo("full");
    expect(opened).toBe(course);
  });

  it("waits for the click of one that works", async () => {
    expect((await letGo("ask")).opened).toBeNull();
  });
});

describe("pointing out a place on the page", () => {
  it("marks what shows a file inside the component that uses it", async () => {
    const { point } = await aboutPage();
    expect(await point("host-local-about-copy", "/images/team.jpg")).toEqual(["team"]);
    expect(await point("host-local-about-copy", "/images/our team.webp")).toEqual(["team"]);
    expect(await point("host-local-about-copy", "/images/team-large.webp")).toEqual(["team"]);
    expect(await point("host-local-about-copy", "/files/map.pdf")).toEqual(["map"]);
    expect(await point("host-local-about-place", "/images/river.jpg")).toEqual(["photo"]);
    expect(scrolls.length).toBeGreaterThanOrEqual(5);
  });

  it("marks the component itself when nothing in it names the file", async () => {
    const { point } = await aboutPage();
    expect(await point("host-local-about-copy", "/images/gone.jpg")).toEqual(["copy"]);
    expect(await point("host-local-about-place")).toEqual(["place"]);
  });

  it("looks on the whole page for a file no component is known for, and else shows its top", async () => {
    const { point } = await aboutPage();
    expect(await point(undefined, "/images/team.jpg")).toEqual(["team", "again"]);
    scrolls = [];
    expect(await point(undefined, "/images/gone.jpg")).toEqual([]);
    expect(scrolls).toEqual([0]);
  });

  it("lets the mark go after a moment", async () => {
    const { page, point } = await aboutPage();
    expect(await point("host-local-about-place")).toEqual(["place"]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(page.querySelector("[data-zc-spot]")).toBeNull();
  });
});
