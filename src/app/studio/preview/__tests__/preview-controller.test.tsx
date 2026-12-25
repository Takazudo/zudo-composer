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

/** The brochure's About page in a frame, under the editor's control. */
async function aboutPage() {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const page = frame.contentDocument!;
  page.body.innerHTML = PAGE;
  frame.contentWindow!.scrollTo = ((options: ScrollToOptions) => { scrolls.push(options.top!); }) as typeof window.scrollTo;
  Element.prototype.getBoundingClientRect.call(page.body);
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
